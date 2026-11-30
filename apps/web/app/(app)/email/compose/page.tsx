'use client';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, CheckCircle2, Download, ExternalLink, FileText, Loader2, Mail, Paperclip, Search, WifiOff } from 'lucide-react';
import { toast } from 'sonner';
import { formatBytes, formatDate, type EmailDraft, type EmailDraftCase } from '@cms/shared';
import {
  buildGmailComposeUrl,
  buildMailtoUrl,
  getDocumentUrl,
  gmailSearchUrl,
  useCmsClient,
  useEmailContacts,
  useEmailTemplates,
  useLogEmailPrepared,
  usePrepareJawabdawaReminder,
} from '@cms/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/app/states';
import { RecipientFieldRow } from '@/components/app/recipient-field';
import { EMPTY_RECIPIENTS, RECIPIENT_FIELDS, groupContacts, normalizeRecipients, type Recipients } from '@/lib/email-recipients';
import { caseHref } from '@/lib/routes';

function subscribeOnline(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}
function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

const MY_CONTACTS = { companyId: null };

function reminderHistory(c: EmailDraftCase): string {
  if (c.reminder_count === 0) return 'No reminder sent yet';
  const times = c.reminder_count === 1 ? 'once' : `${c.reminder_count} times`;
  return `Reminder sent ${times}, last ${formatDate(c.last_reminder_at)}${c.last_reference ? ` · Ref ${c.last_reference}` : ''}`;
}

interface Sent {
  reference: string;
  composeUrl: string;
  to: string[];
}

function Composer({ companyId, initialCaseIds }: { companyId: string; initialCaseIds: string[] }) {
  const client = useCmsClient();
  const online = useOnline();
  const companyIdParams = useMemo(() => ({ companyId }), [companyId]);
  const prepare = usePrepareJawabdawaReminder();
  const log = useLogEmailPrepared();
  const templates = useEmailTemplates('jawabdawa_pending');
  const companyContacts = useEmailContacts(companyIdParams);
  const myContacts = useEmailContacts(MY_CONTACTS);

  const [draft, setDraft] = useState<EmailDraft | null>(null);
  const [allCases, setAllCases] = useState<EmailDraftCase[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  /** Per-document tick overrides; untouched documents follow `suggested` (WS documents ticked). */
  const [docTicks, setDocTicks] = useState<Record<string, boolean>>({});
  const [templateId, setTemplateId] = useState<string>('');
  const [recipients, setRecipients] = useState<Recipients>(EMPTY_RECIPIENTS);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [loadError, setLoadError] = useState<unknown>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const [attempt, setAttempt] = useState(0);
  const seq = useRef(0);
  const prepareAsync = prepare.mutateAsync;

  const apply = useCallback((d: EmailDraft) => {
    setDraft(d);
    setTemplateId(d.template.id);
    setSubject(d.subject);
    setBody(d.body);
  }, []);

  // First load: every Jawabdawa Pending case of the company (the checklist), then narrow to ?cases= if given.
  useEffect(() => {
    const my = ++seq.current;
    (async () => {
      try {
        const full = await prepareAsync({ companyId });
        if (my !== seq.current) return;
        setAllCases(full.cases);
        setRecipients(normalizeRecipients(full.recipients));
        const wanted = full.cases.filter((c) => initialCaseIds.includes(c.id)).map((c) => c.id);
        if (wanted.length > 0 && wanted.length < full.cases.length) {
          const narrowed = await prepareAsync({
            companyId,
            caseIds: wanted,
            templateId: full.template.id,
          });
          if (my !== seq.current) return;
          setSelected(wanted);
          apply(narrowed);
        } else {
          setSelected(full.cases.map((c) => c.id));
          apply(full);
        }
      } catch (e) {
        if (my === seq.current) setLoadError(e);
      }
    })();
  }, [companyId, initialCaseIds, prepareAsync, apply, attempt]);

  /** Re-prepares after a template / case change. Subject and message are written again; recipients stay. */
  const reprepare = async (next: { template_id?: string; case_ids?: string[] }) => {
    const my = ++seq.current;
    setRefreshing(true);
    try {
      const d = await prepareAsync({
        companyId,
        templateId: next.template_id ?? templateId,
        caseIds: next.case_ids ?? selected,
      });
      if (my === seq.current) apply(d);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not prepare the email');
    } finally {
      if (my === seq.current) setRefreshing(false);
    }
  };

  const toggleCase = (id: string) => {
    const next = selected.includes(id) ? selected.filter((x) => x !== id) : allCases.filter((c) => c.id === id || selected.includes(c.id)).map((c) => c.id);
    if (next.length === 0) {
      toast.error('Keep at least one case in the email.');
      return;
    }
    setSelected(next);
    void reprepare({ case_ids: next });
  };

  const contactsAll = useMemo(() => [...(companyContacts.data ?? []), ...(myContacts.data ?? [])], [companyContacts.data, myContacts.data]);
  const groups = useMemo(
    () => groupContacts(draft?.company.name ?? 'This company', companyContacts.data ?? [], myContacts.data ?? []),
    [draft?.company.name, companyContacts.data, myContacts.data],
  );

  const download = async (documentId: string) => {
    try {
      const url = await getDocumentUrl(client, documentId, { download: true });
      const a = document.createElement('a');
      a.href = url;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Download failed');
    }
  };

  const message = {
    to: recipients.to,
    cc: recipients.cc,
    bcc: recipients.bcc,
    subject,
    body,
  };

  const record = async () => {
    if (!draft) return false;
    try {
      await log.mutateAsync({
        caseIds: draft.cases.map((c) => c.id),
        reference: draft.reference,
        subject,
        templateName: draft.template.name,
        to: recipients.to,
        cc: recipients.cc,
        bcc: recipients.bcc,
        attachmentCount: draft.attachments.filter((a) => docTicks[a.document_id] ?? a.suggested).length,
      });
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not record the email in the case history');
      return false;
    }
  };

  const openGmail = async () => {
    if (!draft || recipients.to.length === 0) return;
    setOpening(true);
    const composeUrl = buildGmailComposeUrl(message);
    const ok = await record();
    setOpening(false);
    if (!ok) return;
    window.open(composeUrl, '_blank', 'noopener');
    setSent({ reference: draft.reference, composeUrl, to: recipients.to });
    window.scrollTo({ top: 0 });
  };

  const openMailApp = async () => {
    if (!draft || recipients.to.length === 0) return;
    const ok = await record();
    if (!ok) return;
    const url = buildMailtoUrl(message);
    window.location.href = url;
    setSent({ reference: draft.reference, composeUrl: url, to: recipients.to });
  };

  if (loadError)
    return (
      <ErrorState
        error={loadError}
        onRetry={() => {
          setLoadError(null);
          setAttempt((a) => a + 1);
        }}
      />
    );
  if (!draft) return <LoadingBlock rows={10} />;

  if (sent) {
    return (
      <Card data-testid="email-success">
        <CardContent className="flex flex-col items-center gap-4 px-5 py-10 text-center">
          <CheckCircle2 className="size-14 text-success" aria-hidden />
          <h1 className="text-2xl font-bold text-foreground">Your email is ready in Gmail</h1>
          <p className="max-w-xl text-lg text-text-secondary">
            Check it, attach the downloaded Jawabdawa files with 📎, and press Send in Gmail. The reminder is noted in the history of{' '}
            {draft.cases.length === 1 ? 'the case' : `all ${draft.cases.length} cases`} with reference{' '}
            <span className="font-mono font-semibold text-foreground" data-testid="email-reference">
              {sent.reference}
            </span>
            .
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Button asChild size="lg">
              <a href={gmailSearchUrl(sent.reference)} target="_blank" rel="noopener noreferrer">
                <Search /> Find replies in Gmail
              </a>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/email/">
                <ArrowLeft /> Back to reminders
              </Link>
            </Button>
          </div>
          <p className="text-base text-muted-foreground">
            Gmail did not open?{' '}
            <a href={sent.composeUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary underline underline-offset-4">
              Open the email again <ExternalLink className="inline size-4" aria-hidden />
            </a>
          </p>
        </CardContent>
      </Card>
    );
  }

  const canOpen = recipients.to.length > 0 && !refreshing && !opening && subject.trim() !== '';

  return (
    <div className="flex flex-col gap-5">
      <Link href="/email/" className="inline-flex min-h-11 items-center gap-2 self-start text-base font-semibold text-primary hover:underline">
        <ArrowLeft className="size-5" aria-hidden /> Back to reminders
      </Link>
      <PageHeader
        title={`Reminder to ${draft.company.name}`}
        description="Check who it goes to and what it says, then open it in Gmail to send. Nothing is sent from here."
      />

      {!online ? (
        <div role="status" className="flex items-start gap-3 rounded-xl border border-amber-300 bg-warning-soft p-4 text-base text-amber-900">
          <WifiOff className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>
            This computer seems to be offline. You can prepare the email now; Gmail needs the internet to open, so connect this computer to Wi-Fi or mobile data
            before you click “Open in Gmail”.
          </p>
        </div>
      ) : null}

      <Card>
        <CardContent className="flex flex-col gap-1 p-5">
          <Field id="email-template" label="Template">
            {(p) => (
              <NativeSelect
                {...p}
                value={templateId}
                disabled={refreshing}
                onChange={(e) => {
                  setTemplateId(e.target.value);
                  void reprepare({ template_id: e.target.value });
                }}
              >
                {(
                  templates.data ?? [
                    {
                      id: draft.template.id,
                      name: draft.template.name,
                      is_default: true,
                    },
                  ]
                ).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.is_default ? ' (default)' : ''}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Link href="/email/templates/" className="self-start text-sm font-semibold text-primary underline-offset-4 hover:underline">
            Change the wording of templates
          </Link>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recipients</CardTitle>
          <CardDescription>Each address can be in one place only. Save the company’s people on its page so they are filled in next time.</CardDescription>
        </CardHeader>
        <CardContent>
          {RECIPIENT_FIELDS.map((f) => (
            <RecipientFieldRow
              key={f}
              field={f}
              recipients={recipients}
              onChange={setRecipients}
              groups={groups}
              contacts={contactsAll}
              companyId={companyId}
              companyName={draft.company.name}
            />
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Cases in this email</CardTitle>
          <CardDescription>Untick a case to leave it out. The message is written again for the cases you keep.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y rounded-xl border" aria-label="Cases in this email">
            {allCases.map((c) => {
              const checked = selected.includes(c.id);
              return (
                <li key={c.id} data-case-id={c.id}>
                  <label className="flex min-h-[4.5rem] cursor-pointer items-start gap-3 px-4 py-3 hover:bg-primary-soft">
                    <input
                      type="checkbox"
                      className="mt-1 size-5 shrink-0 accent-[var(--color-primary)]"
                      checked={checked}
                      disabled={refreshing}
                      onChange={() => toggleCase(c.id)}
                      aria-label={`Include ${c.case_code}`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-lg font-semibold leading-snug text-foreground">{c.case_title}</span>
                      <span className="block text-base text-text-secondary">
                        <span className="font-mono">{c.case_code}</span>
                        {c.case_number ? ` · Case No. ${c.case_number}` : ''}
                        {c.claim_number ? ` · Claim ${c.claim_number}` : ''}
                      </span>
                      <span className="block text-sm tabular-nums text-muted-foreground">
                        Sent {formatDate(c.sent_at)}
                        {c.days_pending !== null ? ` · waiting ${c.days_pending} ${c.days_pending === 1 ? 'day' : 'days'}` : ''}
                      </span>
                      <span className="block text-sm text-muted-foreground" data-testid="reminder-history">
                        {reminderHistory(c)}
                      </span>
                    </span>
                    <Link href={caseHref(c.id)} className="shrink-0 self-center text-sm font-semibold text-primary hover:underline">
                      Open case
                    </Link>
                  </label>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Message {refreshing ? <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="Writing the message again" /> : null}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <Field id="email-subject" label="Subject" hint={`Keep the reference ${draft.reference} in the subject so replies can be found.`}>
            {(p) => <Input {...p} value={subject} onChange={(e) => setSubject(e.target.value)} />}
          </Field>
          <Field id="email-body" label="Message">
            {(p) => <Textarea {...p} rows={18} className="min-h-[24rem] font-mono leading-relaxed" value={body} onChange={(e) => setBody(e.target.value)} />}
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Paperclip className="size-5" aria-hidden /> Attachments
          </CardTitle>
          <CardDescription>
            WS documents are ticked; tick any other document you want to send. Gmail cannot pick files up by itself: download the
            ticked files, then in Gmail click 📎 (or drag the files into the Gmail window).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {draft.attachments.length === 0 ? (
            <EmptyState
              title="No documents in these cases"
              description="Upload the WS on the case’s Documents tab if you want to attach it."
              className="py-6"
            />
          ) : (
            <>
              <ul className="divide-y rounded-xl border" aria-label="Attachments">
                {draft.attachments.map((a, i) => {
                  const on = docTicks[a.document_id] ?? a.suggested;
                  const newCase = i === 0 || draft.attachments[i - 1]!.case_id !== a.case_id;
                  return (
                    <li key={a.document_id} data-attachment={a.file_name} className="px-4 py-2">
                      {newCase ? <p className="pb-1 pt-2 text-sm font-bold text-text-secondary">{a.case_code}</p> : null}
                      <div className="flex min-h-14 flex-wrap items-center gap-3">
                        <input
                          type="checkbox"
                          className="size-6 shrink-0 cursor-pointer accent-[var(--color-primary)]"
                          checked={on}
                          onChange={(e) => setDocTicks((t) => ({ ...t, [a.document_id]: e.target.checked }))}
                          aria-label={`Attach ${a.file_name}`}
                        />
                        <FileText className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="block break-all text-base font-semibold">{a.file_name}</span>
                          <span className="block text-sm text-muted-foreground">
                            {a.category_name} · {formatBytes(a.size_bytes)}
                          </span>
                        </span>
                        <Button variant="outline" onClick={() => void download(a.document_id)} aria-label={`Download ${a.file_name}`}>
                          <Download /> Download
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {(() => {
                const ticked = draft.attachments.filter((a) => docTicks[a.document_id] ?? a.suggested);
                const bytes = ticked.reduce((n, a) => n + a.size_bytes, 0);
                return (
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="flex-1 text-base text-text-secondary">
                      {ticked.length} of {draft.attachments.length} ticked · {formatBytes(bytes)}
                      {bytes > 25 * 1024 * 1024 ? ' — more than Gmail’s 25 MB limit; untick some files.' : ''}
                    </span>
                    <Button
                      variant="outline"
                      disabled={ticked.length === 0}
                      onClick={() => {
                        void (async () => {
                          for (const a of ticked) await download(a.document_id);
                        })();
                      }}
                    >
                      <Download /> Download ticked files
                    </Button>
                  </div>
                );
              })()}
            </>
          )}
        </CardContent>
      </Card>

      <div className="sticky bottom-0 -mx-1 flex flex-col gap-2 rounded-xl border bg-white/95 p-4 shadow-sm backdrop-blur sm:flex-row sm:items-center">
        <div className="flex-1 text-base text-text-secondary">
          {recipients.to.length === 0
            ? 'Add at least one address in To to continue.'
            : `Reference ${draft.reference}. Gmail opens in a new tab; you send it from there.`}
        </div>
        <Button variant="ghost" onClick={() => void openMailApp()} disabled={!canOpen}>
          Use my email app instead
        </Button>
        <Button size="lg" onClick={() => void openGmail()} disabled={!canOpen} data-testid="open-gmail">
          {opening ? <Loader2 className="animate-spin" /> : <Mail />} Open in Gmail
        </Button>
      </div>
    </div>
  );
}

function ComposeFromQuery() {
  const sp = useSearchParams();
  const company = sp.get('company');
  const casesParam = sp.get('cases') ?? '';
  const caseIds = useMemo(
    () =>
      casesParam
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    [casesParam],
  );
  if (!company) return <EmptyState title="No company selected" description="Choose a company on the Signed WS reminders page." />;
  return <Composer key={`${company}|${casesParam}`} companyId={company} initialCaseIds={caseIds} />;
}

/** /email/compose/?company=…[&cases=id,id] */
export default function ComposeReminderPage() {
  return (
    <Suspense fallback={<LoadingBlock rows={10} />}>
      <ComposeFromQuery />
    </Suspense>
  );
}
