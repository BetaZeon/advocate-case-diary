'use client';
import { useMemo, useState } from 'react';
import { Mail, Pencil, Plus, Trash2, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import type { EmailContact, RecipientField } from '@cms/shared';
import { isCmsError, useCreateEmailContact, useDeleteEmailContact, useEmailContacts, useUpdateEmailContact } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input, NativeSelect } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyState, ErrorState, LoadingBlock } from './states';
import { FIELD_LABELS, isValidEmail } from '@/lib/email-recipients';

type DefaultChoice = RecipientField | 'none';
const DEFAULT_OPTIONS: { value: DefaultChoice; label: string }[] = [
  { value: 'to', label: 'To' },
  { value: 'cc', label: 'CC' },
  { value: 'bcc', label: 'BCC' },
  { value: 'none', label: 'Don’t pre-select' },
];

interface ContactDialogProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  companyId: string | null;
  contact?: EmailContact | null;
  initialEmail?: string;
  onSaved?: (c: EmailContact) => void;
}

/** Add / edit one saved address. `companyId` null = "My contacts" (used for every company). */
export function EmailContactDialog(props: ContactDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? <ContactForm key={props.contact?.id ?? 'new'} {...props} /> : null}
    </Dialog>
  );
}

function ContactForm({ onOpenChange, companyId, contact, initialEmail, onSaved }: ContactDialogProps) {
  const create = useCreateEmailContact();
  const update = useUpdateEmailContact();
  const [name, setName] = useState(contact?.name ?? '');
  const [email, setEmail] = useState(contact?.email ?? initialEmail ?? '');
  const [designation, setDesignation] = useState(contact?.designation ?? '');
  const [field, setField] = useState<DefaultChoice>(contact ? (contact.default_field ?? 'none') : companyId ? 'to' : 'none');
  const [error, setError] = useState<string | undefined>();

  const busy = create.isPending || update.isPending;
  const onSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!isValidEmail(email)) {
      setError('Enter a valid email address, like claims@company.com.');
      return;
    }
    const input = {
      name: name.trim() || null,
      email: email.trim(),
      designation: designation.trim() || null,
      default_field: field === 'none' ? null : field,
    };
    const onError = (e: unknown) => {
      if (isCmsError(e) && (e.code === 'DUPLICATE' || e.code === 'VALIDATION')) setError(e.message);
      toast.error(e instanceof Error ? e.message : 'Could not save the contact');
    };
    const onSuccess = (c: EmailContact) => {
      toast.success(contact ? 'Contact saved' : `${c.email} added`);
      onSaved?.(c);
      onOpenChange(false);
    };
    if (contact) update.mutate({ id: contact.id, patch: input }, { onSuccess, onError });
    else create.mutate({ ...input, company_id: companyId }, { onSuccess, onError });
  };

  return (
    <DialogContent>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <DialogHeader>
          <DialogTitle>{contact ? 'Edit email contact' : 'Add email contact'}</DialogTitle>
          <DialogDescription>
            {companyId ? 'Someone at this company you send reminders to.' : 'An address you use for every company, for example your own office copy.'}
          </DialogDescription>
        </DialogHeader>
        <Field id="contact-email" label="Email" required error={error}>
          {(p) => <Input {...p} type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="claims@company.com" />}
        </Field>
        <Field id="contact-name" label="Name">
          {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field id="contact-designation" label="Designation" hint="For example Claims Manager or Legal desk.">
          {(p) => <Input {...p} value={designation} onChange={(e) => setDesignation(e.target.value)} />}
        </Field>
        <Field id="contact-default" label="Put in by default" hint="Where this address goes when you write a new reminder.">
          {(p) => (
            <NativeSelect {...p} value={field} onChange={(e) => setField(e.target.value as DefaultChoice)}>
              {DEFAULT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" size="lg" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" size="lg" disabled={busy}>
            {busy ? 'Saving…' : contact ? 'Save contact' : 'Add contact'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

export function DefaultFieldBadge({ field }: { field: RecipientField | null }) {
  if (!field) return <Badge variant="muted">Not pre-selected</Badge>;
  return <Badge variant="info">Put in {FIELD_LABELS[field]}</Badge>;
}

/** List + add / edit / delete of saved addresses: one company's (companyId) or "My contacts" (null). */
export function EmailContactsSection({
  companyId,
  title,
  description,
  bare,
}: {
  companyId: string | null;
  title: string;
  description: string;
  /** Without the card frame (the page provides its own header). */
  bare?: boolean;
}) {
  const params = useMemo(() => ({ companyId }), [companyId]);
  const q = useEmailContacts(params);
  const del = useDeleteEmailContact();
  const [editing, setEditing] = useState<EmailContact | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<EmailContact | null>(null);
  const rows = q.data ?? [];

  const addButton = (
    <Button variant={bare ? 'default' : 'outline'} size={bare ? 'lg' : 'default'} onClick={() => setAdding(true)}>
      <Plus /> Add email contact
    </Button>
  );

  const list = q.isLoading ? (
    <LoadingBlock rows={3} />
  ) : q.isError ? (
    <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  ) : rows.length === 0 ? (
    <EmptyState
      title="No email addresses saved yet"
      description={
        companyId ? 'Add the people you send Jawabdawa reminders to at this company.' : 'Add addresses you want in every reminder, such as your office.'
      }
      className="py-8"
    />
  ) : (
    <ul className="divide-y rounded-xl border bg-white" aria-label={title}>
      {rows.map((c) => (
        <li key={c.id} data-contact-email={c.email} className="flex min-h-[4.5rem] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary" aria-hidden>
            {c.name ? <UserRound className="size-5" /> : <Mail className="size-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="break-words text-lg font-semibold leading-snug text-foreground">{c.name || c.email}</p>
            <p className="break-all text-base text-muted-foreground">
              {c.name ? c.email : null}
              {c.name && c.designation ? ' · ' : null}
              {c.designation}
            </p>
          </div>
          <DefaultFieldBadge field={c.default_field} />
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setEditing(c)} aria-label={`Edit ${c.email}`}>
              <Pencil /> Edit
            </Button>
            <Button variant="ghost" className="text-danger hover:bg-danger-soft" onClick={() => setDeleting(c)} aria-label={`Delete ${c.email}`}>
              <Trash2 /> Delete
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );

  const dialogs = (
    <>
      <EmailContactDialog
        open={adding || editing !== null}
        onOpenChange={(o) => {
          if (o) return;
          setAdding(false);
          setEditing(null);
        }}
        companyId={companyId}
        contact={editing}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.email ?? 'this address'}?`}
        description="It will no longer be offered when you write reminders. Emails already prepared are not changed."
        confirmLabel="Delete contact"
        destructive
        busy={del.isPending}
        onConfirm={() =>
          deleting &&
          del.mutate(deleting.id, {
            onSuccess: () => {
              toast.success('Contact deleted');
              setDeleting(null);
            },
            onError: (e) => toast.error(e.message),
          })
        }
      />
    </>
  );

  if (bare) {
    return (
      <div className="flex flex-col gap-4">
        <div>{addButton}</div>
        {list}
        {dialogs}
      </div>
    );
  }
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </div>
        {addButton}
      </CardHeader>
      <CardContent>{list}</CardContent>
      {dialogs}
    </Card>
  );
}
