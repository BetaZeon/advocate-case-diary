import { useState } from 'react';
import { Text, View } from 'react-native';
import { useCaseAction } from '@cms/api';
import { ACTION_LABELS, CONFIRM_ACTIONS, type CaseAction } from '@cms/shared';
import { BottomSheet } from '@/components/BottomSheet';
import { showDialog } from '@/components/Dialog';
import { DateField, SelectField, TextField } from '@/components/fields';
import { Button, InlineError } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { colors, font, spacing } from '@/theme';
import { ActionFormError, actionFields, buildActionInput, localIsoDate, reasonOptions, type ActionFormValues } from './actionForm';

export interface ActionTarget {
  id: string;
  case_code: string;
  case_title: string;
}

const CONFIRM_TEXT: Partial<Record<CaseAction, string>> = {
  transfer_to_allocated: 'The case moves to My Allocated Cases and the Vakalatnama and Jawabdawa days start counting.',
  assign_to_other_advocate: 'The case is put away as "Assigned to another advocate". You can bring it back later.',
  archive_case: 'The case is removed from all work lists. You can bring it back later.',
  close_case: 'The case is marked closed and removed from all work lists. You can bring it back later.',
  restore_case: 'The case goes back to where it was before.',
};

/** Plain-language sheet titles (a short instruction, not a code word). */
const SHEET_TITLES: Record<CaseAction, string> = {
  mark_vakalatnama_received: 'Mark Vakalatnama as received',
  mark_jawabdawa_prepared: 'Mark Jawabdawa as prepared',
  mark_jawabdawa_sent: 'Mark Jawabdawa as sent to company',
  mark_jawabdawa_received: 'Mark Jawabdawa as received',
  send_for_registration: 'Send case for registration',
  mark_registration_received: 'Mark registered case as received',
  transfer_to_allocated: 'Move to My Allocated Cases',
  assign_to_other_advocate: 'Assign to another advocate',
  archive_case: 'Archive this case',
  close_case: 'Close this case',
  restore_case: 'Restore this case',
};

/** The submit button names the action. */
const SUBMIT_LABELS: Record<CaseAction, string> = {
  mark_vakalatnama_received: 'Mark as received',
  mark_jawabdawa_prepared: 'Mark as prepared',
  mark_jawabdawa_sent: 'Mark as sent',
  mark_jawabdawa_received: 'Mark as received',
  send_for_registration: 'Send for registration',
  mark_registration_received: 'Mark as received',
  transfer_to_allocated: 'Move case',
  assign_to_other_advocate: 'Assign case',
  archive_case: 'Archive case',
  close_case: 'Close case',
  restore_case: 'Restore case',
};

/** Confirmation questions for actions in CONFIRM_ACTIONS. */
const CONFIRM_TITLES: Partial<Record<CaseAction, string>> = {
  transfer_to_allocated: 'Move this case to My Allocated Cases?',
  assign_to_other_advocate: 'Assign this case to another advocate?',
  archive_case: 'Archive this case?',
  close_case: 'Close this case?',
  restore_case: 'Restore this case?',
};

interface SheetProps {
  target: ActionTarget | null;
  action: CaseAction | null;
  onClose: () => void;
  onDone?: (action: CaseAction) => void;
}

/** Bottom-sheet form for a workflow action. Remounts per (case, action) so state starts fresh. */
export function ActionFormSheet({ target, action, onClose, onDone }: SheetProps) {
  if (!target || !action) return null;
  return <ActionForm key={`${target.id}:${action}`} target={target} action={action} onClose={onClose} onDone={onDone} />;
}

function ActionForm({ target, action, onClose, onDone }: { target: ActionTarget; action: CaseAction; onClose: () => void; onDone?: (action: CaseAction) => void }) {
  const mutation = useCaseAction();
  const [values, setValues] = useState<ActionFormValues>(() => ({ date: localIsoDate() }));
  const [fieldError, setFieldError] = useState<{ field: string; message: string } | null>(null);
  const visible = true;

  const f = actionFields(action);
  const destructive = action === 'close_case' || action === 'archive_case';
  const set = (patch: Partial<ActionFormValues>) => setValues((v) => ({ ...v, ...patch }));

  const submit = () => {
    let input;
    try {
      input = buildActionInput(action, values);
    } catch (e) {
      if (e instanceof ActionFormError) {
        setFieldError({ field: e.field, message: e.message });
        return;
      }
      throw e;
    }
    setFieldError(null);
    const run = () =>
      mutation.mutate({ caseId: target.id, action, input } as Parameters<typeof mutation.mutate>[0], {
        onSuccess: () => {
          onDone?.(action);
          onClose();
        },
      });
    if (CONFIRM_ACTIONS.has(action)) {
      showDialog(CONFIRM_TITLES[action] ?? `${ACTION_LABELS[action]}?`, `${target.case_code}: ${CONFIRM_TEXT[action] ?? ''}`, [
        { text: 'Cancel', style: 'cancel' },
        { text: SUBMIT_LABELS[action], style: destructive ? 'destructive' : 'default', onPress: run },
      ]);
    } else {
      run();
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={SHEET_TITLES[action]}
      subtitle={`${target.case_code} · ${target.case_title}`}
      scroll
      footer={
        <View style={{ flex: 1, gap: spacing.md }}>
          <Button title={SUBMIT_LABELS[action]} icon="checkmark" onPress={submit} loading={mutation.isPending} variant={destructive ? 'danger' : 'primary'} fullWidth />
          <Button title="Cancel" variant="secondary" onPress={onClose} fullWidth />
        </View>
      }
    >
      <View>
        {f.reason ? (
          <SelectField
            label="Reason"
            required
            value={values.reason ?? null}
            options={reasonOptions(f.reason)}
            onChange={(v) => set({ reason: v })}
            error={fieldError?.field === 'reason' ? fieldError.message : undefined}
          />
        ) : null}
        {f.date ? (
          <DateField
            label={f.dateLabel}
            value={values.date}
            onChange={(v) => set({ date: v })}
            maximumDate={new Date()}
            placeholder="Today"
            error={fieldError?.field === 'date' ? fieldError.message : undefined}
          />
        ) : null}
        {f.courier ? (
          <>
            <TextField label="Courier company" value={values.courierName ?? ''} onChangeText={(t) => set({ courierName: t })} placeholder="e.g. DTDC" maxLength={100} />
            <TextField label="Courier receipt number" value={values.courierRef ?? ''} onChangeText={(t) => set({ courierRef: t })} autoCapitalize="characters" maxLength={100} />
          </>
        ) : null}
        <TextField
          label={f.remarksLabel}
          required={f.remarksRequired}
          error={fieldError?.field === 'remarks' ? fieldError.message : undefined}
          value={values.remarks ?? ''}
          onChangeText={(t) => set({ remarks: t })}
          multiline
          maxLength={1000}
          placeholder={f.remarksRequired ? 'e.g. Company reassigned the matter to its panel advocate' : 'Optional'}
        />
        {CONFIRM_ACTIONS.has(action) ? <Text style={{ color: colors.textSecondary, fontSize: font.body, lineHeight: 24, marginBottom: spacing.sm }}>{CONFIRM_TEXT[action]}</Text> : null}
        <InlineError message={mutation.error ? errorMessage(mutation.error) : null} />
      </View>
    </BottomSheet>
  );
}
