import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { EmailContact, RecipientField } from '@cms/shared';
import { BottomSheet } from '@/components/BottomSheet';
import { confirmDialog, showDialog } from '@/components/Dialog';
import { TextField } from '@/components/fields';
import { Button, Card, InlineError } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { colors, font, lineHeight, radius, spacing, touch } from '@/theme';
import { useCreateEmailContact, useDeleteEmailContact, useUpdateEmailContact } from './api';
import { contactName, defaultFieldLabel, emailError, normalizeEmail } from './recipients';

// ---------------------------------------------------------------- radio choice

export interface Choice<K extends string> {
  key: K;
  label: string;
  description?: string;
}

/** Big radio list (one choice). Each option is at least 56 tall with a visible label. */
export function RadioChoices<K extends string>({ label, choices, value, onChange }: { label?: string; choices: Choice<K>[]; value: K; onChange: (k: K) => void }) {
  return (
    <View style={{ gap: spacing.xs }} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      {choices.map((c) => {
        const on = c.key === value;
        return (
          <Pressable
            key={c.key}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={[c.label, c.description].filter(Boolean).join('. ')}
            onPress={() => onChange(c.key)}
            style={({ pressed }) => [styles.radio, on && styles.radioOn, pressed && { backgroundColor: colors.neutralBg }]}
          >
            <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={24} color={on ? colors.primary : colors.textMuted} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.radioText, on && { color: colors.primary }]}>{c.label}</Text>
              {c.description ? <Text style={styles.radioDesc}>{c.description}</Text> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export type DefaultChoice = RecipientField | 'none';

export const DEFAULT_FIELD_CHOICES: Choice<DefaultChoice>[] = [
  { key: 'to', label: 'To', description: 'They should reply.' },
  { key: 'cc', label: 'CC', description: 'Copied on the email.' },
  { key: 'bcc', label: 'BCC', description: 'Hidden copy.' },
  { key: 'none', label: "Don't pre-select", description: 'Add them yourself when needed.' },
];

// ---------------------------------------------------------------- add / edit contact

/**
 * Sheet form for a saved email address. `companyId` null = "My contacts".
 * Pass `contact` to edit; leave it out to add.
 */
export function ContactFormSheet(props: {
  visible: boolean;
  onClose: () => void;
  companyId: string | null;
  companyName?: string;
  contact?: EmailContact | null;
}) {
  // Mounted only while open, so every opening starts from the contact's saved values.
  if (!props.visible) return null;
  return <ContactForm key={props.contact?.id ?? 'new'} {...props} />;
}

function ContactForm({
  onClose,
  companyId,
  companyName,
  contact,
}: {
  onClose: () => void;
  companyId: string | null;
  companyName?: string;
  contact?: EmailContact | null;
}) {
  const create = useCreateEmailContact();
  const update = useUpdateEmailContact();
  const [name, setName] = useState(contact?.name ?? '');
  const [email, setEmail] = useState(contact?.email ?? '');
  const [designation, setDesignation] = useState(contact?.designation ?? '');
  const [field, setField] = useState<DefaultChoice>(contact ? (contact.default_field ?? 'none') : companyId ? 'to' : 'cc');
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const err = touched ? emailError(email) : null;
  const busy = create.isPending || update.isPending;

  const save = () => {
    setTouched(true);
    if (emailError(email)) return;
    const input = {
      name: name.trim() || null,
      email: normalizeEmail(email),
      designation: designation.trim() || null,
      default_field: field === 'none' ? null : field,
    };
    const opts = { onSuccess: onClose, onError: (e: unknown) => setServerError(errorMessage(e)) };
    if (contact) update.mutate({ id: contact.id, patch: input }, opts);
    else create.mutate({ ...input, company_id: companyId }, opts);
  };

  const whose = companyId ? (companyName ? `for ${companyName}` : 'for this company') : 'to My contacts';
  return (
    <BottomSheet
      visible
      onClose={onClose}
      title={contact ? 'Change email contact' : 'Add email contact'}
      subtitle={contact ? contactName(contact) : `Saved ${whose}.`}
      scroll
      footer={<Button title={contact ? 'Save changes' : 'Save contact'} icon="checkmark" fullWidth onPress={save} loading={busy} style={{ flex: 1 }} />}
    >
      <TextField
        label="Email address"
        required
        value={email}
        onChangeText={(t) => {
          setEmail(t);
          setServerError(null);
        }}
        onBlur={() => setTouched(true)}
        error={err ?? undefined}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="name@example.com"
      />
      <TextField label="Name (optional)" value={name} onChangeText={setName} placeholder="e.g. Mr. R. K. Verma" />
      <TextField label="Designation (optional)" value={designation} onChangeText={setDesignation} placeholder="e.g. Claims Manager" />
      <RadioChoices label="Put in by default" choices={DEFAULT_FIELD_CHOICES} value={field} onChange={setField} />
      <View style={{ marginTop: spacing.md }}>
        <InlineError message={serverError} />
      </View>
    </BottomSheet>
  );
}

// ---------------------------------------------------------------- contact list card

/** Card listing saved contacts with Change / Delete buttons, and an "Add email contact" button. */
export function ContactsCard({
  contacts,
  companyId,
  companyName,
  emptyText,
}: {
  contacts: EmailContact[];
  companyId: string | null;
  companyName?: string;
  emptyText: string;
}) {
  const del = useDeleteEmailContact();
  const [editing, setEditing] = useState<EmailContact | null>(null);
  const [adding, setAdding] = useState(false);

  const remove = async (c: EmailContact) => {
    const ok = await confirmDialog({
      title: `Delete ${contactName(c)}?`,
      message: `${c.email} will no longer be offered when you write a reminder. Emails already sent are not affected.`,
      confirmText: 'Delete contact',
      destructive: true,
    });
    if (ok) del.mutate(c.id, { onError: (e) => showDialog('Could not delete the contact', errorMessage(e)) });
  };

  return (
    <>
      <Card style={{ gap: spacing.md }}>
        {contacts.length === 0 ? <Text style={styles.empty}>{emptyText}</Text> : null}
        {contacts.map((c, i) => (
          <View key={c.id} style={[styles.contact, i < contacts.length - 1 && styles.contactBorder]}>
            <View style={styles.contactHead}>
              <View style={styles.avatar}>
                <Ionicons name="person-outline" size={22} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.contactName}>{contactName(c)}</Text>
                {c.name ? (
                  <Text style={styles.contactEmail} selectable>
                    {c.email}
                  </Text>
                ) : null}
                {c.designation ? <Text style={styles.contactMeta}>{c.designation}</Text> : null}
                <Text style={styles.contactMeta}>{defaultFieldLabel(c.default_field)}</Text>
              </View>
            </View>
            <View style={styles.contactActions}>
              <Button title="Change" icon="create-outline" variant="secondary" compact onPress={() => setEditing(c)} style={{ flexGrow: 1 }} accessibilityLabel={`Change ${contactName(c)}`} />
              <Button
                title="Delete"
                icon="trash-outline"
                variant="secondary"
                destructive
                compact
                onPress={() => void remove(c)}
                style={{ flexGrow: 1 }}
                accessibilityLabel={`Delete ${contactName(c)}`}
              />
            </View>
          </View>
        ))}
        <Button title="Add email contact" icon="person-add-outline" variant="secondary" fullWidth onPress={() => setAdding(true)} />
      </Card>
      <ContactFormSheet
        visible={adding || !!editing}
        onClose={() => {
          setAdding(false);
          setEditing(null);
        }}
        companyId={companyId}
        companyName={companyName}
        contact={editing}
      />
    </>
  );
}


const styles = StyleSheet.create({
  label: { fontSize: font.caption, fontWeight: '600', color: colors.textSecondary, marginBottom: 2 },
  radio: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.button,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  radioOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  radioText: { fontSize: font.body, fontWeight: '600', color: colors.text },
  radioDesc: { fontSize: font.caption, lineHeight: lineHeight.caption, color: colors.textMuted },
  empty: { fontSize: font.body, lineHeight: lineHeight.body, color: colors.textMuted },
  contact: { gap: spacing.sm, paddingBottom: spacing.md },
  contactBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  contactHead: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start', minHeight: touch.min },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  contactName: { fontSize: font.bodyLarge, lineHeight: lineHeight.bodyLarge, fontWeight: '600', color: colors.text },
  contactEmail: { fontSize: font.body, color: colors.textSecondary },
  contactMeta: { fontSize: font.caption, lineHeight: lineHeight.caption, color: colors.textMuted },
  contactActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
