'use client';
import { useState, type FormEvent } from 'react';
import { AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import {
  ACTION_LABELS,
  ARCHIVE_REASON,
  CLOSE_REASON,
  CONFIRM_ACTIONS,
  LABELS,
  assignOtherSchema,
  type ArchiveReason,
  type CaseAction,
  type CloseReason,
} from '@cms/shared';
import { useCaseAction, type CaseActionVars } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { localInputToIso, nowLocalInput } from '@/lib/utils';

const COURIER_ACTIONS = new Set<CaseAction>(['mark_vakalatnama_received', 'mark_jawabdawa_sent', 'mark_jawabdawa_received']);
const DATED_ACTIONS = new Set<CaseAction>([...COURIER_ACTIONS, 'mark_jawabdawa_prepared', 'send_for_registration', 'mark_registration_received']);

export const ACTION_DESCRIPTIONS: Record<CaseAction, string> = {
  mark_vakalatnama_received: 'Record that the signed Vakalatnama has been received from the company.',
  mark_jawabdawa_prepared: 'Record that the Jawabdawa (written statement) has been prepared.',
  mark_jawabdawa_sent: 'Record that the Jawabdawa has been dispatched to the company for signature.',
  mark_jawabdawa_received: 'Record that the company-signed Jawabdawa has been received back.',
  send_for_registration: 'Send this case to the company for registration. It will move to Registration Pending.',
  mark_registration_received: 'Record that the registered case has been received back from the company. A decision is then pending.',
  transfer_to_allocated: 'Move this case to My Allocated Cases. Vakalatnama and Jawabdawa tracking will start for it.',
  assign_to_other_advocate: 'The company has assigned this case to another advocate. The case will be archived.',
  archive_case: 'Archive this case. It will be removed from all working queues (it can be restored later).',
  close_case: 'Close this case. It will be removed from all working queues (it can be restored later).',
  restore_case: 'Restore this case to the status it had before it was archived/closed.',
};

/** Plain-question title + a submit button named after the action (MASTER.md §1.4). */
export const ACTION_COPY: Record<CaseAction, { title: string; submit: string }> = {
  mark_vakalatnama_received: { title: 'Mark Vakalatnama as received?', submit: 'Mark as received' },
  mark_jawabdawa_prepared: { title: 'Mark Jawabdawa as prepared?', submit: 'Mark as prepared' },
  mark_jawabdawa_sent: { title: 'Mark Jawabdawa as sent to the company?', submit: 'Mark as sent' },
  mark_jawabdawa_received: { title: 'Mark signed Jawabdawa as received?', submit: 'Mark as received' },
  send_for_registration: { title: 'Send this case for registration?', submit: 'Send for registration' },
  mark_registration_received: { title: 'Mark registered case as received?', submit: 'Mark as received' },
  transfer_to_allocated: { title: 'Move this case to My Allocated Cases?', submit: 'Move to My Allocated Cases' },
  assign_to_other_advocate: { title: 'Was this case given to another advocate?', submit: 'Mark as given to another advocate' },
  archive_case: { title: 'Archive this case?', submit: 'Archive case' },
  close_case: { title: 'Close this case?', submit: 'Close case' },
  restore_case: { title: 'Restore this case?', submit: 'Restore case' },
};

interface ActionDialogProps {
  caseId: string;
  caseLabel?: string;
  action: CaseAction | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone?: () => void;
}

export function ActionDialog(props: ActionDialogProps) {
  const { action, open, onOpenChange } = props;
  if (!action) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {/* Form state lives in ActionForm, which remounts (fresh defaults, date = now) each time the dialog opens. */}
        <ActionForm key={action} {...props} action={action} />
      </DialogContent>
    </Dialog>
  );
}

function ActionForm({ caseId, caseLabel, action, onOpenChange, onDone }: ActionDialogProps & { action: CaseAction }) {
  const [at, setAt] = useState(nowLocalInput);
  const [courierName, setCourierName] = useState('');
  const [courierRef, setCourierRef] = useState('');
  const [remarks, setRemarks] = useState('');
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [remarksError, setRemarksError] = useState<string | null>(null);
  const mutation = useCaseAction();

  const label = ACTION_LABELS[action];
  // BRD §9 Option B: the reason is mandatory when the company assigns the case to another advocate
  const remarksRequired = action === 'assign_to_other_advocate';
  const needsConfirm = CONFIRM_ACTIONS.has(action);
  const isCourier = COURIER_ACTIONS.has(action);
  const isDated = DATED_ACTIONS.has(action);
  const reasonOptions =
    action === 'archive_case'
      ? ARCHIVE_REASON.map((r) => [r, LABELS.archiveReason[r]] as const)
      : action === 'close_case'
        ? CLOSE_REASON.map((r) => [r, LABELS.closeReason[r]] as const)
        : null;

  const buildVars = (): CaseActionVars | null => {
    const text = (s: string) => (s.trim() ? s.trim() : null);
    const iso = localInputToIso(at);
    switch (action) {
      case 'mark_vakalatnama_received':
      case 'mark_jawabdawa_sent':
      case 'mark_jawabdawa_received':
        return { caseId, action, input: { at: iso, courier_name: text(courierName), courier_ref: text(courierRef), remarks: text(remarks) } };
      case 'mark_jawabdawa_prepared':
      case 'send_for_registration':
      case 'mark_registration_received':
        return { caseId, action, input: { at: iso, remarks: text(remarks) } };
      case 'transfer_to_allocated':
        return { caseId, action, input: { remarks: text(remarks) } };
      case 'assign_to_other_advocate':
        return { caseId, action, input: { reason: remarks.trim() } };
      case 'archive_case':
        if (!reason) return null;
        return { caseId, action, input: { reason: reason as ArchiveReason, note: text(remarks) } };
      case 'close_case':
        if (!reason) return null;
        return { caseId, action, input: { reason: reason as CloseReason, note: text(remarks) } };
      case 'restore_case':
        return { caseId, action, input: { note: text(remarks) } };
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (reasonOptions && !reason) {
      setReasonError('Select a reason');
      return;
    }
    if (remarksRequired) {
      const r = assignOtherSchema.safeParse({ reason: remarks });
      if (!r.success) {
        setRemarksError(r.error.issues[0]?.message ?? 'Enter the reason');
        return;
      }
    }
    const vars = buildVars();
    if (!vars) return;
    mutation.mutate(vars, {
      onSuccess: () => {
        toast.success(`${label}: done`, { description: caseLabel });
        onOpenChange(false);
        onDone?.();
      },
      onError: (err) => toast.error(err.message),
    });
  };

  const remarksLabel =
    action === 'assign_to_other_advocate' ? 'Reason for reassignment' : action === 'archive_case' || action === 'close_case' || action === 'restore_case' ? 'Note' : 'Remarks';

  return (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{ACTION_COPY[action].title}</DialogTitle>
            <DialogDescription>
              {ACTION_DESCRIPTIONS[action]}
              {caseLabel ? <span className="mt-1 block font-medium text-text-secondary">{caseLabel}</span> : null}
            </DialogDescription>
          </DialogHeader>
          {needsConfirm ? (
            <div className="flex gap-2 rounded-lg border border-amber-300 bg-warning-soft p-4 text-base text-amber-900" role="note">
              <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
              <span>This changes where the case appears in your lists. Press “{ACTION_COPY[action].submit}” to go ahead.</span>
            </div>
          ) : null}
          {reasonOptions ? (
            <Field id="action-reason" label="Reason" error={reasonError ?? undefined} required>
              {(p) => (
                <NativeSelect
                  {...p}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setReasonError(null);
                  }}
                >
                  <option value="">Select a reason…</option>
                  {reasonOptions.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
          ) : null}
          {isDated ? (
            <Field id="action-at" label="Date & time" hint="Defaults to now">
              {(p) => <Input {...p} type="datetime-local" value={at} max={nowLocalInput()} onChange={(e) => setAt(e.target.value)} />}
            </Field>
          ) : null}
          {isCourier ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="action-courier-name" label="Courier name">
                {(p) => <Input {...p} value={courierName} onChange={(e) => setCourierName(e.target.value)} maxLength={100} />}
              </Field>
              <Field id="action-courier-ref" label="Courier / tracking ref.">
                {(p) => <Input {...p} value={courierRef} onChange={(e) => setCourierRef(e.target.value)} maxLength={100} />}
              </Field>
            </div>
          ) : null}
          <Field id="action-remarks" label={remarksLabel} required={remarksRequired} error={remarksError ?? undefined}>
            {(p) => (
              <Textarea
                {...p}
                value={remarks}
                onChange={(e) => {
                  setRemarks(e.target.value);
                  setRemarksError(null);
                }}
                maxLength={1000}
                rows={3}
              />
            )}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              data-testid="action-submit"
              disabled={mutation.isPending}
              variant={action === 'archive_case' || action === 'close_case' || action === 'assign_to_other_advocate' ? 'destructive' : 'default'}
            >
              {mutation.isPending ? 'Working…' : ACTION_COPY[action].submit}
            </Button>
          </DialogFooter>
        </form>
  );
}
