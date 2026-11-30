'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { EMAIL_PLACEHOLDERS, type EmailTemplate } from '@cms/shared';
import { useCreateEmailTemplate, useDeleteEmailTemplate, useEmailTemplates, useUpdateEmailTemplate } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/app/states';

type PlaceholderKey = keyof typeof EMAIL_PLACEHOLDERS;
const PLACEHOLDERS = Object.entries(EMAIL_PLACEHOLDERS) as [PlaceholderKey, string][];

/** Inserts `text` at the caret of an input/textarea and returns the new value + caret. */
function insertAt(el: HTMLInputElement | HTMLTextAreaElement, value: string, text: string): { value: string; caret: number } {
  const start = el.selectionStart ?? value.length;
  const end = el.selectionEnd ?? value.length;
  return {
    value: value.slice(0, start) + text + value.slice(end),
    caret: start + text.length,
  };
}

interface TemplateDialogProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  template: EmailTemplate | null;
}

function TemplateDialog(props: TemplateDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? <TemplateForm key={props.template?.id ?? 'new'} {...props} /> : null}
    </Dialog>
  );
}

function TemplateForm({ onOpenChange, template }: TemplateDialogProps) {
  const create = useCreateEmailTemplate();
  const update = useUpdateEmailTemplate();
  const [name, setName] = useState(template?.name ?? '');
  const [subject, setSubject] = useState(template?.subject ?? 'Signed Jawabdawa awaited from {company_name} — Ref {reference}');
  const [body, setBody] = useState(template?.body ?? '');
  const [isDefault, setIsDefault] = useState(template?.is_default ?? false);
  const [errors, setErrors] = useState<{
    name?: string;
    subject?: string;
    body?: string;
  }>({});
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const lastFocused = useRef<'subject' | 'body'>('body');

  const insert = (ph: string) => {
    const target = lastFocused.current;
    const el = target === 'subject' ? subjectRef.current : bodyRef.current;
    if (!el) return;
    const current = target === 'subject' ? subject : body;
    const { value, caret } = insertAt(el, current, ph);
    if (target === 'subject') setSubject(value);
    else setBody(value);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  };

  const busy = create.isPending || update.isPending;
  const onSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const e: typeof errors = {};
    if (!name.trim()) e.name = 'Give the template a name, for example “Polite reminder”.';
    if (!subject.trim()) e.subject = 'Write a subject.';
    if (!body.trim()) e.body = 'Write the message.';
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    const input = {
      name: name.trim(),
      purpose: 'jawabdawa_pending' as const,
      subject: subject.trim(),
      body,
      is_default: isDefault,
    };
    const opts = {
      onSuccess: () => {
        toast.success(template ? 'Template saved' : 'Template added');
        onOpenChange(false);
      },
      onError: (err: Error) => toast.error(err.message),
    };
    if (template) update.mutate({ id: template.id, patch: input }, opts);
    else create.mutate(input, opts);
  };

  return (
    <DialogContent wide>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <DialogHeader>
          <DialogTitle>{template ? 'Edit email template' : 'Add email template'}</DialogTitle>
          <DialogDescription>Words in curly brackets are filled in for each email. Click one below to put it where your cursor is.</DialogDescription>
        </DialogHeader>
        <Field id="tpl-name" label="Template name" required error={errors.name}>
          {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field id="tpl-subject" label="Subject" required error={errors.subject}>
          {(p) => (
            <Input {...p} ref={subjectRef} value={subject} onFocus={() => (lastFocused.current = 'subject')} onChange={(e) => setSubject(e.target.value)} />
          )}
        </Field>
        <Field id="tpl-body" label="Message" required error={errors.body}>
          {(p) => (
            <Textarea
              {...p}
              ref={bodyRef}
              rows={14}
              className="font-mono text-base"
              value={body}
              onFocus={() => (lastFocused.current = 'body')}
              onChange={(e) => setBody(e.target.value)}
            />
          )}
        </Field>
        <div role="group" aria-label="Insert a placeholder" className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-text-secondary">Insert</p>
          <div className="flex flex-wrap gap-2">
            {PLACEHOLDERS.map(([ph, help]) => (
              <button
                key={ph}
                type="button"
                title={help}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert(ph)}
                className="min-h-10 cursor-pointer rounded-full border border-blue-300 bg-info-soft px-3 py-1 font-mono text-sm font-semibold text-blue-800 hover:bg-blue-100"
              >
                {ph}
              </button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">Put {'{reference}'} in the subject so you can find the company’s replies later.</p>
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-base font-semibold">
          <input type="checkbox" className="size-5 accent-[var(--color-primary)]" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
          Use as default
        </label>
        <DialogFooter>
          <Button type="button" variant="outline" size="lg" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" size="lg" disabled={busy}>
            {busy ? 'Saving…' : template ? 'Save template' : 'Add template'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/** /email/templates/ — reminder email templates. */
export default function EmailTemplatesPage() {
  const q = useEmailTemplates('jawabdawa_pending');
  const del = useDeleteEmailTemplate();
  const [editing, setEditing] = useState<EmailTemplate | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<EmailTemplate | null>(null);
  const rows = q.data ?? [];

  return (
    <div className="flex flex-col gap-2">
      <Link href="/email/" className="inline-flex min-h-11 items-center gap-2 self-start text-base font-semibold text-primary hover:underline">
        <ArrowLeft className="size-5" aria-hidden /> Back to reminders
      </Link>
      <PageHeader
        title="Email templates"
        description="The wording of your reminder emails. The default one is chosen when you start writing; you can switch while writing."
        actions={
          <Button size="lg" onClick={() => setAdding(true)}>
            <Plus /> Add template
          </Button>
        }
      />
      <Card>
        {q.isLoading ? (
          <LoadingBlock rows={3} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title="No templates yet" description="Add one to start writing reminders." />
        ) : (
          <ul className="divide-y" aria-label="Email templates">
            {rows.map((t) => (
              <li key={t.id} data-template-name={t.name} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-lg font-semibold text-foreground">
                    {t.name}
                    {t.is_default ? (
                      <Badge variant="success">
                        <Star /> Default
                      </Badge>
                    ) : null}
                  </p>
                  <p className="break-words text-base text-text-secondary">Subject: {t.subject}</p>
                  <p className="line-clamp-2 whitespace-pre-line text-sm text-muted-foreground">{t.body}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button variant="outline" onClick={() => setEditing(t)} aria-label={`Edit ${t.name}`}>
                    <Pencil /> Edit
                  </Button>
                  <Button variant="ghost" className="text-danger hover:bg-danger-soft" onClick={() => setDeleting(t)} aria-label={`Delete ${t.name}`}>
                    <Trash2 /> Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <TemplateDialog
        open={adding || editing !== null}
        onOpenChange={(o) => {
          if (o) return;
          setAdding(false);
          setEditing(null);
        }}
        template={editing}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete the template “${deleting?.name ?? ''}”?`}
        description="Emails already prepared are not changed."
        confirmLabel="Delete template"
        destructive
        busy={del.isPending}
        onConfirm={() =>
          deleting &&
          del.mutate(deleting.id, {
            onSuccess: () => {
              toast.success('Template deleted');
              setDeleting(null);
            },
            onError: (e) => toast.error(e.message),
          })
        }
      />
    </div>
  );
}
