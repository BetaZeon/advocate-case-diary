import { Ionicons } from '@expo/vector-icons';
import { useState, type ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { EmailContact, RecipientField } from '@cms/shared';
import { BottomSheet } from '@/components/BottomSheet';
import { TextField } from '@/components/fields';
import { Button, InlineError } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { colors, font, lineHeight, radius, spacing } from '@/theme';
import { useCreateEmailContact } from './api';
import { RadioChoices, DEFAULT_FIELD_CHOICES, type DefaultChoice } from './ContactSheets';
import { contactName, emailError, FIELD_LABELS, fieldOf, normalizeEmail, type Recipients } from './recipients';

type SaveChoice = 'company' | 'mine' | 'no';

function ContactOption({ c, field, recipients, onPress }: { c: EmailContact; field: RecipientField; recipients: Recipients; onPress: () => void }) {
  const inField = fieldOf(recipients, c.email);
  const here = inField === field;
  const elsewhere = inField && !here ? `Now in ${FIELD_LABELS[inField]} — tap to move to ${FIELD_LABELS[field]}` : null;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: here }}
      accessibilityLabel={`${contactName(c)}, ${c.email}${elsewhere ? `. ${elsewhere}` : ''}`}
      onPress={onPress}
      style={({ pressed }) => [styles.option, here && styles.optionOn, pressed && { backgroundColor: colors.neutralBg }]}
    >
      <Ionicons name={here ? 'checkbox' : 'square-outline'} size={26} color={here ? colors.primary : colors.textMuted} />
      <View style={{ flex: 1 }}>
        <Text style={styles.optionName}>{contactName(c)}</Text>
        {c.name ? <Text style={styles.optionEmail}>{c.email}</Text> : null}
        {c.designation ? <Text style={styles.optionMeta}>{c.designation}</Text> : null}
        {elsewhere ? <Text style={styles.optionMove}>{elsewhere}</Text> : null}
      </View>
    </Pressable>
  );
}

/**
 * "Add" sheet for one of To / CC / BCC: the company's saved contacts and "My contacts" with checkboxes, plus
 * "Type a new email address" (optionally saved for the company or to My contacts).
 */
function RecipientPicker({
  field,
  onClose,
  recipients,
  onToggle,
  onAddNew,
  companyId,
  companyName,
  companyContacts,
  myContacts,
}: {
  field: RecipientField;
  onClose: () => void;
  recipients: Recipients;
  onToggle: (email: string, field: RecipientField) => void;
  onAddNew: (email: string, field: RecipientField) => void;
  companyId: string;
  companyName: string;
  companyContacts: EmailContact[];
  myContacts: EmailContact[];
}) {
  const create = useCreateEmailContact();
  const [email, setEmail] = useState('');
  const [save, setSave] = useState<SaveChoice>('company');
  const [usual, setUsual] = useState<DefaultChoice>(field);
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const label = FIELD_LABELS[field];
  const err = touched && email ? emailError(email) : null;

  const addTyped = () => {
    setTouched(true);
    if (emailError(email)) return;
    const e = normalizeEmail(email);
    const done = () => {
      onAddNew(e, field);
      setEmail('');
      setTouched(false);
    };
    if (save === 'no') return done();
    const known = [...companyContacts, ...myContacts].some((c) => c.email === e);
    if (known) return done();
    create.mutate(
      { email: e, company_id: save === 'company' ? companyId : null, default_field: usual === 'none' ? null : usual },
      { onSuccess: done, onError: (x) => setServerError(errorMessage(x)) },
    );
  };

  return (
    <BottomSheet visible onClose={onClose} title={`Add to ${label}`} subtitle="Tick the people to add. Tap again to take them off." scroll footer={<Button title="Done" icon="checkmark" fullWidth onPress={onClose} style={{ flex: 1 }} />}>
      <Text style={styles.group} accessibilityRole="header">
        {companyName}
      </Text>
      {companyContacts.length === 0 ? <Text style={styles.none}>No email addresses saved for this company yet. Type one below.</Text> : null}
      <View style={{ gap: spacing.sm }}>
        {companyContacts.map((c) => (
          <ContactOption key={c.id} c={c} field={field} recipients={recipients} onPress={() => onToggle(c.email, field)} />
        ))}
      </View>

      <Text style={styles.group} accessibilityRole="header">
        My contacts
      </Text>
      {myContacts.length === 0 ? <Text style={styles.none}>None yet. Your own regular addresses (your office, a colleague) can be saved here.</Text> : null}
      <View style={{ gap: spacing.sm }}>
        {myContacts.map((c) => (
          <ContactOption key={c.id} c={c} field={field} recipients={recipients} onPress={() => onToggle(c.email, field)} />
        ))}
      </View>

      <Text style={styles.group} accessibilityRole="header">
        Type a new email address
      </Text>
      <TextField
        label="Email address"
        value={email}
        onChangeText={(t) => {
          setEmail(t);
          setServerError(null);
        }}
        error={err ?? undefined}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="name@example.com"
        onSubmitEditing={addTyped}
      />
      {email.trim() ? (
        <View style={{ gap: spacing.md }}>
          <RadioChoices<SaveChoice>
            label="Keep this address for next time?"
            value={save}
            onChange={setSave}
            choices={[
              { key: 'company', label: `Save this address for ${companyName}` },
              { key: 'mine', label: 'Save to My contacts', description: 'Offered for every company.' },
              { key: 'no', label: 'Only for this email' },
            ]}
          />
          {save !== 'no' ? <RadioChoices label="Put in by default next time" choices={DEFAULT_FIELD_CHOICES} value={usual} onChange={setUsual} /> : null}
          <InlineError message={serverError} />
          <Button title={`Add to ${label}`} icon="add-circle-outline" variant="secondary" fullWidth onPress={addTyped} loading={create.isPending} />
        </View>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  group: { fontSize: font.bodyLarge, fontWeight: '700', color: colors.text, marginTop: spacing.lg, marginBottom: spacing.sm },
  none: { fontSize: font.body, lineHeight: lineHeight.body, color: colors.textMuted },
  option: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.button,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  optionOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  optionName: { fontSize: font.body, fontWeight: '600', color: colors.text },
  optionEmail: { fontSize: font.caption, color: colors.textSecondary },
  optionMeta: { fontSize: font.caption, color: colors.textMuted },
  optionMove: { fontSize: font.caption, fontWeight: '600', color: colors.warning, marginTop: 2 },
});

/** Mounted only while open (keyed by field), so each opening starts empty. */
export function RecipientPickerSheet(props: Omit<ComponentProps<typeof RecipientPicker>, 'field'> & { field: RecipientField | null }) {
  if (!props.field) return null;
  return <RecipientPicker key={props.field} {...props} field={props.field} />;
}
