import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useCmsClient } from '@cms/api';
import { formatBytes, type EmailContact, type EmailDraft, type EmailDraftCase, type RecipientField } from '@cms/shared';
import { confirmDialog, showDialog } from '@/components/Dialog';
import { SelectField, TextField } from '@/components/fields';
import { Screen } from '@/components/Screen';
import { Button, Card, ErrorState, LoadingView, Notice, SectionTitle } from '@/components/ui';
import { gmailSearchUrl, useEmailContacts, useEmailTemplates, useLogEmailPrepared, usePrepareJawabdawaReminder } from '@/features/email/api';
import { canAttachAutomatically, openEmail } from '@/features/email/openEmail';
import {
  addRecipient,
  canOpenEmail,
  caseWaitingLine,
  contactName,
  EMPTY_RECIPIENTS,
  FIELD_HELP,
  FIELD_LABELS,
  normalizeRecipients,
  RECIPIENT_FIELDS,
  reminderHistoryLine,
  removeRecipient,
  toggleCase,
  toggleRecipient,
  type Recipients,
} from '@/features/email/recipients';
import { RecipientPickerSheet } from '@/features/email/RecipientPickerSheet';
import { saveWsFilesToFolder } from '@/features/email/wsFiles';
import { errorMessage } from '@/lib/errors';
import { colors, font, lineHeight, radius, spacing, touch } from '@/theme';

const ATTACH_HOW = 'In Gmail, tap 📎 Attach → Downloads to add them.';

function parseIds(v: string | string[] | undefined): string[] {
  const s = Array.isArray(v) ? v.join(',') : (v ?? '');
  return s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}

function RecipientChip({ email, label, onRemove, field }: { email: string; label: string; onRemove: () => void; field: RecipientField }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}${label !== email ? `, ${email}` : ''}. Remove from ${FIELD_LABELS[field]}`}
      onPress={onRemove}
      style={({ pressed }) => [styles.chip, pressed && { backgroundColor: colors.pressed }]}
    >
      <View style={{ flexShrink: 1 }}>
        <Text style={styles.chipText}>{label}</Text>
        {label !== email ? <Text style={styles.chipSub}>{email}</Text> : null}
      </View>
      <Ionicons name="close-circle" size={22} color={colors.textSecondary} />
    </Pressable>
  );
}

function CaseCheck({ c, checked, onPress }: { c: EmailDraftCase; checked: boolean; onPress: () => void }) {
  const waiting = caseWaitingLine(c);
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={`${c.case_title}, ${c.case_code}. ${waiting}. ${reminderHistoryLine(c)}`}
      onPress={onPress}
      style={({ pressed }) => [styles.caseRow, checked && styles.caseRowOn, pressed && { backgroundColor: colors.neutralBg }]}
    >
      <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={28} color={checked ? colors.primary : colors.textMuted} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.caseTitle}>{c.case_title}</Text>
        <Text style={styles.caseMeta}>
          {[c.case_code, c.case_number, c.claim_number ? `Claim ${c.claim_number}` : null].filter(Boolean).join(' · ')}
        </Text>
        {waiting ? <Text style={styles.caseMeta}>{waiting}</Text> : null}
        <View style={styles.historyLine}>
          <Ionicons name="mail-outline" size={16} color={c.reminder_count ? colors.primary : colors.textMuted} />
          <Text style={[styles.caseMeta, { flex: 1 }]}>{reminderHistoryLine(c)}</Text>
        </View>
      </View>
    </Pressable>
  );
}

export default function ComposeReminderScreen() {
  const params = useLocalSearchParams<{ company_id: string; case_ids?: string }>();
  const companyId = params.company_id;
  const client = useCmsClient();
  const prepare = usePrepareJawabdawaReminder();
  const log = useLogEmailPrepared();
  const templates = useEmailTemplates();
  const companyContacts = useEmailContacts(companyId);
  const myContacts = useEmailContacts(null);

  const [loadError, setLoadError] = useState<unknown>(null);
  const [draft, setDraft] = useState<EmailDraft | null>(null);
  const [allCases, setAllCases] = useState<EmailDraftCase[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [reference, setReference] = useState('');
  const [textEdited, setTextEdited] = useState(false);
  const [recipients, setRecipients] = useState<Recipients>(EMPTY_RECIPIENTS);
  const [picking, setPicking] = useState<RecipientField | null>(null);
  const [savingFiles, setSavingFiles] = useState(false);
  const [filesSavedFor, setFilesSavedFor] = useState<string | null>(null);
  /** Documents ticked for attaching; starts with the suggested (WS) ones, kept across re-prepares when still present. */
  const [chosenDocs, setChosenDocs] = useState<Set<string> | null>(null);
  const seenDocs = useRef(new Set<string>());
  const chosenRef = useRef(new Set<string>());
  const [opening, setOpening] = useState(false);
  const [opened, setOpened] = useState<{ reference: string; attached: boolean; attachments: number } | null>(null);

  const prepareAsync = prepare.mutateAsync;
  const apply = useCallback((d: EmailDraft, replaceText: boolean) => {
    setDraft(d);
    // Newly seen documents start ticked when suggested (WS); documents seen before keep the user's choice.
    const next = new Set<string>();
    for (const a of d.attachments) {
      const seen = seenDocs.current.has(a.document_id);
      if (seen ? chosenRef.current.has(a.document_id) : a.suggested) next.add(a.document_id);
      seenDocs.current.add(a.document_id);
    }
    chosenRef.current = next;
    setChosenDocs(next);
    setSelected(d.cases.map((c) => c.id));
    if (replaceText) {
      setSubject(d.subject);
      setBody(d.body);
      setReference(d.reference);
      setTextEdited(false);
    }
  }, []);

  const paramIdsKey = parseIds(params.case_ids).join(',');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    const run = async () => {
      const all = await prepareAsync({ companyId });
      const wanted = paramIdsKey ? paramIdsKey.split(',').filter((id) => all.cases.some((c) => c.id === id)) : [];
      const d = wanted.length && wanted.length < all.cases.length ? await prepareAsync({ companyId, caseIds: wanted }) : all;
      return { all, d };
    };
    run().then(
      ({ all, d }) => {
        if (!alive) return;
        setAllCases(all.cases);
        apply(d, true);
        setRecipients(normalizeRecipients(d.recipients));
      },
      (e: unknown) => alive && setLoadError(e),
    );
    return () => {
      alive = false;
    };
  }, [prepareAsync, companyId, paramIdsKey, apply, attempt]);

  const contactsByEmail = useMemo(() => {
    const m = new Map<string, EmailContact>();
    for (const c of [...(myContacts.data ?? []), ...(companyContacts.data ?? [])]) m.set(c.email, c);
    return m;
  }, [myContacts.data, companyContacts.data]);

  /** Re-prepares for other cases / another template. Asks first when the user has changed the wording. */
  const rebuild = async (next: { caseIds?: string[]; templateId?: string }) => {
    if (!draft) return;
    const caseIds = next.caseIds ?? selected;
    const templateId = next.templateId ?? draft.template.id;
    let replace = true;
    if (textEdited) {
      replace = await confirmDialog({
        title: 'Write the message again?',
        message: 'You changed the subject or message. Writing it again puts in the new list of cases, but your own changes are lost.',
        confirmText: 'Write it again',
        cancelText: 'Keep my wording',
      });
    }
    try {
      apply(await prepareAsync({ companyId, templateId, caseIds }), replace);
      setFilesSavedFor(null);
    } catch (e) {
      showDialog('Could not update the email', errorMessage(e));
    }
  };

  const onToggleCase = (id: string) => {
    const next = toggleCase(selected, id);
    if (!next) {
      showDialog('Keep at least one case', 'An email needs at least one case. To stop, go back without opening Gmail.');
      return;
    }
    setSelected(next);
    void rebuild({ caseIds: next });
  };

  const chosen = draft ? draft.attachments.filter((a) => chosenDocs?.has(a.document_id)) : [];
  const chosenBytes = chosen.reduce((n, a) => n + a.size_bytes, 0);
  const tooBig = chosenBytes > 25 * 1024 * 1024;
  const toggleDoc = (id: string) => {
    const next = new Set(chosenRef.current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    chosenRef.current = next;
    setChosenDocs(next);
  };

  const saveFiles = async () => {
    if (!chosen.length) return false;
    setSavingFiles(true);
    try {
      const r = await saveWsFilesToFolder(client, chosen);
      setFilesSavedFor(chosen.map((a) => a.document_id).join(','));
      showDialog('WS files saved', `${r.saved} file${r.saved === 1 ? '' : 's'} saved in “${r.folderName}”. ${ATTACH_HOW}`, [{ text: 'OK' }], { icon: 'checkmark-circle-outline' });
      return true;
    } catch (e) {
      showDialog('Could not save the files', errorMessage(e));
      return false;
    } finally {
      setSavingFiles(false);
    }
  };

  const openInGmail = async () => {
    if (!draft || !canOpenEmail(recipients) || !subject.trim()) return;
    const attachmentKey = chosen.map((a) => a.document_id).join(',');
    if (tooBig) {
      const go = await confirmDialog({
        title: 'Files are too large for Gmail',
        message: `The ticked files add up to ${formatBytes(chosenBytes)}. Gmail accepts about 25 MB per email. Untick some files, or send them in two emails.`,
        confirmText: 'Open Gmail anyway',
        cancelText: 'Change files',
      });
      if (!go) return;
    }
    if (chosen.length > 0 && filesSavedFor !== attachmentKey && !(await canAttachAutomatically())) {
      const saveFirst = await confirmDialog({
        title: 'Save the WS files first?',
        message: `Gmail cannot pick up the ${chosen.length} file${chosen.length === 1 ? '' : 's'} by itself. Save them to Downloads now, then attach them in Gmail with 📎 Attach → Downloads.`,
        confirmText: 'Save files first',
        cancelText: 'Open Gmail without files',
      });
      if (saveFirst) {
        await saveFiles();
        return;
      }
    }
    setOpening(true);
    try {
      await log.mutateAsync({
        caseIds: selected,
        reference,
        subject: subject.trim(),
        templateName: draft.template.name,
        to: recipients.to,
        cc: recipients.cc,
        bcc: recipients.bcc,
        attachmentCount: chosen.length,
      });
    } catch (e) {
      setOpening(false);
      showDialog('Could not prepare the email', errorMessage(e));
      return;
    }
    try {
      const r = await openEmail({ ...recipients, subject: subject.trim(), body, attachmentIds: chosen.map((a) => a.document_id) });
      setOpened({ reference, attached: r.attached, attachments: chosen.length });
    } catch (e) {
      showDialog('Could not open Gmail', errorMessage(e));
    } finally {
      setOpening(false);
    }
  };

  const findReplies = (ref: string) =>
    Linking.openURL(gmailSearchUrl(ref)).catch(() => showDialog('Could not open Gmail', `Search Gmail for ${ref} to find the replies.`));

  if (loadError) return <ErrorState title="Could not write the reminder" message={errorMessage(loadError)} onRetry={() => {
          setLoadError(null);
          setAttempt((n) => n + 1);
        }} />;
  if (!draft) return <LoadingView label="Writing the reminder…" />;

  const company = draft.company;
  const busy = prepare.isPending;
  const ready = canOpenEmail(recipients) && !!subject.trim();
  const templateOptions = (templates.data ?? []).map((t) => ({ value: t.id, label: t.name, description: t.is_default ? 'Used first' : undefined }));
  const refMissing = !!reference && !subject.includes(reference);

  if (opened) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Reminder email' }} />
        <ScrollView contentContainerStyle={styles.scroll}>
          <Notice
            tone="success"
            icon="mail-open-outline"
            title="Your email is open in Gmail"
            message={`Check it and tap Send in Gmail. The reminder is noted in the history of ${selected.length === 1 ? 'the case' : `all ${selected.length} cases`} (Ref ${opened.reference}).`}
          />
          {opened.attachments > 0 && !opened.attached ? (
            <Notice
              tone="warning"
              icon="attach-outline"
              title="Attach the WS files in Gmail"
              message={ATTACH_HOW}
              style={{ marginTop: spacing.md }}
              action={<Button title="Save WS files to Downloads" icon="download-outline" variant="secondary" fullWidth onPress={() => void saveFiles()} loading={savingFiles} />}
            />
          ) : null}
          <Text style={styles.para}>Replies from {company.name} will have {opened.reference} in the subject. Use “Find replies in Gmail” to see them later.</Text>
          <View style={{ gap: spacing.md, marginTop: spacing.xl }}>
            <Button title="Done" icon="checkmark" fullWidth onPress={() => router.back()} />
            <Button title="Find replies in Gmail" icon="search-outline" variant="secondary" fullWidth onPress={() => void findReplies(opened.reference)} />
            <Button title="Open the email again" icon="open-outline" variant="ghost" fullWidth onPress={() => void openEmail({ ...recipients, subject: subject.trim(), body, attachmentIds: chosen.map((a) => a.document_id) }).catch((e) => showDialog('Could not open Gmail', errorMessage(e)))} />
          </View>
        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Reminder email' }} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <Text style={styles.title} accessibilityRole="header">
            {company.name}
          </Text>
          <Text style={styles.lead}>Check the email below, then tap “Open in Gmail”. You send it from Gmail.</Text>

          {templateOptions.length > 1 ? (
            <View style={{ marginTop: spacing.lg }}>
              <SelectField label="Template" value={draft.template.id} options={templateOptions} onChange={(v) => v && v !== draft.template.id && void rebuild({ templateId: v })} />
            </View>
          ) : null}

          {/* ------------------------------------------------ recipients */}
          <SectionTitle title="Who gets it" />
          <Card style={{ gap: spacing.lg }}>
            {RECIPIENT_FIELDS.map((f, i) => (
              <View key={f} style={[{ gap: spacing.sm }, i > 0 && styles.fieldDivider]}>
                <View style={styles.fieldHead}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLabel}>{FIELD_LABELS[f]}</Text>
                    <Text style={styles.fieldHelp}>{FIELD_HELP[f]}</Text>
                  </View>
                  <Button title={`Add to ${FIELD_LABELS[f]}`} icon="add" variant="secondary" compact onPress={() => setPicking(f)} />
                </View>
                {recipients[f].length ? (
                  <View style={styles.chips}>
                    {recipients[f].map((e) => {
                      const c = contactsByEmail.get(e);
                      return <RecipientChip key={e} email={e} field={f} label={c ? contactName(c) : e} onRemove={() => setRecipients((r) => removeRecipient(r, e))} />;
                    })}
                  </View>
                ) : (
                  <Text style={styles.fieldEmpty}>{f === 'to' ? 'Nobody yet. Add at least one address here.' : 'Nobody.'}</Text>
                )}
              </View>
            ))}
          </Card>
          {companyContacts.data && companyContacts.data.length === 0 ? (
            <Notice
              tone="warning"
              title={`No email address saved for ${company.name}`}
              message="Tap “Add to To” and type their address. You can save it for next time."
              style={{ marginTop: spacing.md }}
            />
          ) : null}

          {/* ------------------------------------------------ cases */}
          <SectionTitle title="Cases in this email" subtitle={`${selected.length} of ${allCases.length} ticked. Untick a case to leave it out.`} />
          <View style={{ gap: spacing.sm }}>
            {allCases.map((c) => {
              const fresh = draft.cases.find((d) => d.id === c.id) ?? c;
              return <CaseCheck key={c.id} c={fresh} checked={selected.includes(c.id)} onPress={() => onToggleCase(c.id)} />;
            })}
          </View>
          {busy ? <Text style={styles.updating}>Updating the email…</Text> : null}

          {/* ------------------------------------------------ text */}
          <SectionTitle title="Subject and message" subtitle="You can change the wording. Gmail will show it again before sending." />
          <Card>
            <TextField
              label="Subject"
              value={subject}
              onChangeText={(t) => {
                setSubject(t);
                setTextEdited(true);
              }}
              error={!subject.trim() ? 'Type a subject.' : undefined}
              hint={refMissing ? `Tip: keep ${reference} in the subject so the replies can be found.` : `Reference ${reference} helps you find the replies.`}
            />
            <TextField
              label="Message"
              value={body}
              onChangeText={(t) => {
                setBody(t);
                setTextEdited(true);
              }}
              multiline
              style={styles.body}
            />
          </Card>

          {/* ------------------------------------------------ attachments */}
          <SectionTitle
            title="Files to attach"
            subtitle={draft.attachments.length ? `${chosen.length} of ${draft.attachments.length} ticked · ${formatBytes(chosenBytes)}` : undefined}
          />
          <Card>
            {draft.attachments.length === 0 ? (
              <Text style={styles.para}>These cases have no documents yet. To attach the WS, add it in the case’s Documents first.</Text>
            ) : (
              <>
                <Text style={styles.para}>WS documents are ticked. Tick any other document you want to send.</Text>
                {draft.attachments.map((a, i) => {
                  const on = chosenDocs?.has(a.document_id) ?? false;
                  const newCase = i === 0 || draft.attachments[i - 1]!.case_id !== a.case_id;
                  return (
                    <View key={a.document_id}>
                      {newCase ? <Text style={styles.fileCase}>{a.case_code}</Text> : null}
                      <Pressable
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on }}
                        accessibilityLabel={`${a.file_name}, ${a.category_name}, ${formatBytes(a.size_bytes)}`}
                        onPress={() => toggleDoc(a.document_id)}
                        style={({ pressed }) => [styles.fileRow, pressed && { backgroundColor: colors.neutralBg }]}
                      >
                        <Ionicons name={on ? 'checkbox' : 'square-outline'} size={28} color={on ? colors.primary : colors.textMuted} />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.fileName}>{a.file_name}</Text>
                          <Text style={styles.caseMeta}>
                            {a.category_name} · {formatBytes(a.size_bytes)}
                          </Text>
                        </View>
                      </Pressable>
                    </View>
                  );
                })}
                {tooBig ? (
                  <Notice tone="warning" icon="alert-circle-outline" title="Too large for one email" message={`${formatBytes(chosenBytes)} ticked. Gmail accepts about 25 MB per email.`} />
                ) : null}
                <Text style={styles.para}>Ticked files are attached automatically when Gmail opens.</Text>
                {chosen.length ? (
                  <Button title="Save ticked files to Downloads" icon="download-outline" variant="secondary" fullWidth onPress={() => void saveFiles()} loading={savingFiles} />
                ) : null}
              </>
            )}
          </Card>
        </ScrollView>

        <View style={styles.footer}>
          {!canOpenEmail(recipients) ? <Text style={styles.footerHint}>Add at least one address in “To” first.</Text> : null}
          <Button title="Open in Gmail" icon="mail-outline" fullWidth onPress={() => void openInGmail()} disabled={!ready || busy} loading={opening} />
        </View>
      </KeyboardAvoidingView>

      <RecipientPickerSheet
        field={picking}
        onClose={() => setPicking(null)}
        recipients={recipients}
        onToggle={(e, f) => setRecipients((r) => toggleRecipient(r, e, f))}
        onAddNew={(e, f) => setRecipients((r) => addRecipient(r, e, f))}
        companyId={company.id}
        companyName={company.name}
        companyContacts={companyContacts.data ?? []}
        myContacts={myContacts.data ?? []}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxxl },
  title: { fontSize: font.headline, lineHeight: lineHeight.headline, fontWeight: '700', color: colors.text },
  lead: { fontSize: font.body, lineHeight: lineHeight.body, color: colors.textSecondary, marginTop: spacing.xs },
  para: { fontSize: font.body, lineHeight: lineHeight.body, color: colors.textSecondary, marginTop: spacing.md },
  fieldDivider: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.lg },
  fieldHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flexWrap: 'wrap' },
  fieldLabel: { fontSize: font.bodyLarge, fontWeight: '700', color: colors.text },
  fieldHelp: { fontSize: font.caption, lineHeight: lineHeight.caption, color: colors.textMuted },
  fieldEmpty: { fontSize: font.body, color: colors.textMuted },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    minHeight: touch.min,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipText: { fontSize: font.body, fontWeight: '600', color: colors.text },
  chipSub: { fontSize: font.caption, color: colors.textSecondary },
  caseRow: {
    minHeight: touch.row,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    padding: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  caseRowOn: { borderColor: colors.primary },
  caseTitle: { fontSize: font.body, lineHeight: lineHeight.body, fontWeight: '600', color: colors.text },
  caseMeta: { fontSize: font.caption, lineHeight: lineHeight.caption, color: colors.textMuted, fontVariant: ['tabular-nums'] },
  historyLine: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  updating: { fontSize: font.caption, color: colors.textMuted, marginTop: spacing.sm },
  body: { minHeight: 260 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  fileCase: { fontSize: font.caption, fontWeight: '700', color: colors.textSecondary, marginTop: spacing.sm },
  fileName: { fontSize: font.body, fontWeight: '600', color: colors.text },
  footer: { padding: spacing.lg, paddingTop: spacing.md, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border, gap: spacing.xs },
  footerHint: { fontSize: font.caption, color: colors.textSecondary, textAlign: 'center' },
});
