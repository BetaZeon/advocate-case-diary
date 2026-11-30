import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { EMAIL_PLACEHOLDERS } from '@cms/shared';
import { confirmDialog, showDialog } from '@/components/Dialog';
import { SwitchRow, TextField } from '@/components/fields';
import { Screen } from '@/components/Screen';
import { Button, Card, ErrorState, InlineError, LoadingView, SectionTitle } from '@/components/ui';
import { useCreateEmailTemplate, useDeleteEmailTemplate, useEmailTemplates, useUpdateEmailTemplate } from '@/features/email/api';
import { insertAtSelection, type Selection } from '@/features/email/recipients';
import { errorMessage } from '@/lib/errors';
import { colors, font, lineHeight, radius, spacing, touch } from '@/theme';

type Target = 'subject' | 'body';
const PLACEHOLDERS = Object.entries(EMAIL_PLACEHOLDERS) as [string, string][];

/** Add (no id) or change (id) an email template. */
export default function EmailTemplateScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const list = useEmailTemplates();
  const create = useCreateEmailTemplate();
  const update = useUpdateEmailTemplate();
  const del = useDeleteEmailTemplate();
  const existing = id ? list.data?.find((t) => t.id === id) : undefined;

  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<Target>('body');
  const sel = useRef<Record<Target, Selection | null>>({ subject: null, body: null });
  const loadedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!existing || loadedFor.current === existing.id) return;
    loadedFor.current = existing.id;
    setName(existing.name);
    setSubject(existing.subject);
    setBody(existing.body);
    setIsDefault(existing.is_default);
  }, [existing]);

  if (id && list.isPending) return <LoadingView label="Loading template…" />;
  if (list.isError) return <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />;
  if (id && !existing) return <ErrorState title="Template not found" message="It may have been deleted." />;

  const insert = (token: string) => {
    const current = target === 'subject' ? subject : body;
    const r = insertAtSelection(current, token, sel.current[target]);
    sel.current[target] = { start: r.cursor, end: r.cursor };
    if (target === 'subject') setSubject(r.text);
    else setBody(r.text);
  };

  const problems = {
    name: !name.trim() ? 'Give the template a name.' : undefined,
    subject: !subject.trim() ? 'Type a subject.' : undefined,
    body: !body.trim() ? 'Type the message.' : undefined,
  };

  const save = () => {
    setTouched(true);
    setError(null);
    if (problems.name || problems.subject || problems.body) return;
    const input = { name: name.trim(), purpose: 'jawabdawa_pending' as const, subject: subject.trim(), body, is_default: isDefault };
    const opts = { onSuccess: () => router.back(), onError: (e: unknown) => setError(errorMessage(e)) };
    if (existing) update.mutate({ id: existing.id, patch: input }, opts);
    else create.mutate(input, opts);
  };

  const remove = async () => {
    if (!existing) return;
    const ok = await confirmDialog({
      title: `Delete “${existing.name}”?`,
      message: 'The template is removed for good. Emails already sent are not affected.',
      confirmText: 'Delete template',
      destructive: true,
    });
    if (ok) del.mutate(existing.id, { onSuccess: () => router.back(), onError: (e) => showDialog('Could not delete the template', errorMessage(e)) });
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: existing ? 'Change template' : 'Add template' }} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <Card>
            <TextField label="Template name" required value={name} onChangeText={setName} error={touched ? problems.name : undefined} placeholder="e.g. Polite reminder" />
            <TextField
              label="Subject"
              required
              value={subject}
              onChangeText={setSubject}
              onFocus={() => setTarget('subject')}
              onSelectionChange={(e) => (sel.current.subject = e.nativeEvent.selection)}
              error={touched ? problems.subject : undefined}
              hint="Keep {reference} in the subject so replies can be found."
            />
            <TextField
              label="Message"
              required
              value={body}
              onChangeText={setBody}
              onFocus={() => setTarget('body')}
              onSelectionChange={(e) => (sel.current.body = e.nativeEvent.selection)}
              error={touched ? problems.body : undefined}
              multiline
              style={styles.body}
            />
          </Card>

          <SectionTitle title="Fill-in words" subtitle={`Tap one to put it in the ${target === 'subject' ? 'Subject' : 'Message'} where the cursor is.`} />
          <View style={styles.tokens}>
            {PLACEHOLDERS.map(([token, desc]) => (
              <Pressable
                key={token}
                accessibilityRole="button"
                accessibilityLabel={`Insert ${desc}`}
                onPress={() => insert(token)}
                style={({ pressed }) => [styles.token, pressed && { backgroundColor: colors.pressed }]}
              >
                <Text style={styles.tokenCode}>{token}</Text>
                <Text style={styles.tokenDesc}>{desc}</Text>
              </Pressable>
            ))}
          </View>

          <Card style={{ marginTop: spacing.xl }}>
            <SwitchRow label="Use as default" description="Picked first when you write a reminder." value={isDefault} onChange={setIsDefault} disabled={existing?.is_default} />
          </Card>

          {error ? (
            <View style={{ marginTop: spacing.lg }}>
              <InlineError message={error} />
            </View>
          ) : null}
          <View style={{ gap: spacing.md, marginTop: spacing.xl }}>
            <Button title={existing ? 'Save changes' : 'Add template'} icon="checkmark" fullWidth onPress={save} loading={create.isPending || update.isPending} />
            {existing ? <Button title="Delete template" icon="trash-outline" variant="secondary" destructive fullWidth onPress={() => void remove()} loading={del.isPending} /> : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxxl },
  body: { minHeight: 320 },
  tokens: { gap: spacing.sm },
  token: {
    minHeight: touch.min + 8,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.button,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  tokenCode: { fontSize: font.body, fontWeight: '700', color: colors.primary },
  tokenDesc: { fontSize: font.caption, lineHeight: lineHeight.caption, color: colors.textSecondary },
});
