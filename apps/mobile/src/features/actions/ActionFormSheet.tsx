import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { useCaseAction } from '@cms/api';
import { ACTION_LABELS, CONFIRM_ACTIONS, type CaseAction } from '@cms/shared';
import { BottomSheet } from '@/components/BottomSheet';
import { DateField, SelectField, TextField } from '@/components/fields';
import { Button, InlineError } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { useIsOnline } from '@/providers/NetworkProvider';
import { colors, font, spacing } from '@/theme';
import { ActionFormError, actionFields, buildActionInput, localIsoDate, reasonOptions, type ActionFormValues } from './actionForm';

export interface ActionTarget {
  id: string;
  case_code: string;
  case_title: string;
}

const CONFIRM_TEXT: Partial<Record<CaseAction, string>> = {
  transfer_to_allocated: 'The case moves to My Allocated Cases and its Vakalatnama / Jawabdawa tracking starts counting.',
  assign_to_other_advocate: 'The case is archived as "Assigned to another advocate". You can restore it later.',
  archive_case: 'The case is removed from all active queues. You can restore it later.',
  close_case: 'The case is marked closed and removed from active queues. You can restore it later.',
  restore_case: 'The case returns to its previous status.',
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
  const online = useIsOnline();
  const mutation = useCaseAction();
  const [values, setValues] = useState<ActionFormValues>(() => ({ date: localIsoDate() }));
  const [fieldError, setFieldError] = useState<{ field: string; message: string } | null>(null);
  const visible = true;

  const f = actionFields(action);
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
      Alert.alert(`${ACTION_LABELS[action]}?`, `${target.case_code} — ${target.case_title}\n\n${CONFIRM_TEXT[action] ?? ''}`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Confirm', style: action === 'close_case' || action === 'archive_case' ? 'destructive' : 'default', onPress: run },
      ]);
    } else {
      run();
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={ACTION_LABELS[action]}
      subtitle={`${target.case_code} · ${target.case_title}`}
      scroll
      footer={
        <>
          <Button title="Cancel" variant="secondary" onPress={onClose} style={{ flex: 1 }} />
          <Button
            title={online ? 'Save' : 'Offline'}
            icon="checkmark"
            onPress={submit}
            loading={mutation.isPending}
            disabled={!online}
            variant={action === 'close_case' || action === 'archive_case' ? 'danger' : 'primary'}
            style={{ flex: 1.4 }}
          />
        </>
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
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <View style={{ flex: 1 }}>
              <TextField label="Courier name" value={values.courierName ?? ''} onChangeText={(t) => set({ courierName: t })} placeholder="e.g. DTDC" maxLength={100} />
            </View>
            <View style={{ flex: 1 }}>
              <TextField label="Courier / ref no." value={values.courierRef ?? ''} onChangeText={(t) => set({ courierRef: t })} autoCapitalize="characters" maxLength={100} />
            </View>
          </View>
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
        {CONFIRM_ACTIONS.has(action) ? <Text style={{ color: colors.textMuted, fontSize: font.sm, marginBottom: spacing.sm }}>{CONFIRM_TEXT[action]}</Text> : null}
        {!online ? <InlineError message="You're offline — this action needs a connection." /> : null}
        <InlineError message={mutation.error ? errorMessage(mutation.error) : null} />
      </View>
    </BottomSheet>
  );
}
