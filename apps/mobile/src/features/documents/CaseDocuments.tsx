import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { memo, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  useCategories,
  useCmsClient,
  useDeleteDocument,
  useDocuments,
  useRestoreDocument,
  useUpdateDocument,
  type CaseDocumentWithCategory,
} from '@cms/api';
import { TRASH_RETENTION_DAYS, fileExtension, formatBytes, formatDateTime } from '@cms/shared';
import { BottomSheet } from '@/components/BottomSheet';
import { showDialog } from '@/components/Dialog';
import { SelectField, TextField } from '@/components/fields';
import { Button, Card, Chip, EmptyState, ErrorState, InlineError, ListGroup, ListRow, LoadingView, type IconName } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { documentFile, shareFile } from '@/lib/files';
import { colors, font, radius, spacing } from '@/theme';
import { UploadSheet } from './UploadSheet';
import { pickDocuments, pickFromGallery, takePhoto, type PickResult, type PickedFile } from './pickers';

export function docIcon(mime: string): IconName {
  if (mime === 'application/pdf') return 'document-text';
  if (mime.startsWith('image/')) return 'image';
  if (mime.includes('sheet') || mime.includes('excel')) return 'grid';
  if (mime.includes('word')) return 'document';
  return 'document-attach';
}

const DocRow = memo(function DocRow({
  doc,
  trash,
  busy,
  onOpen,
  onOptions,
}: {
  doc: CaseDocumentWithCategory;
  trash: boolean;
  busy: boolean;
  onOpen: (d: CaseDocumentWithCategory) => void;
  onOptions: (d: CaseDocumentWithCategory) => void;
}) {
  const when = trash ? `Deleted ${formatDateTime(doc.deleted_at)}` : `Added ${formatDateTime(doc.uploaded_at)}`;
  return (
    <View style={styles.docRow}>
      <Pressable
        onPress={() => (trash ? onOptions(doc) : onOpen(doc))}
        onLongPress={() => onOptions(doc)}
        style={({ pressed }) => [styles.docMain, pressed && { backgroundColor: colors.neutralBg }]}
        accessibilityRole="button"
        accessibilityLabel={`${doc.file_name}. ${doc.category?.name ?? 'Uncategorised'}. ${when}`}
      >
        <View style={styles.docIcon}>
          <Ionicons name={docIcon(doc.mime_type)} size={26} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.docName} numberOfLines={2}>
            {doc.file_name}
          </Text>
          <Text style={styles.docMeta}>
            {doc.category?.name ?? 'Uncategorised'} · {when}
          </Text>
          <Text style={styles.docMeta}>
            {fileExtension(doc.file_name).toUpperCase()} · {formatBytes(doc.size_bytes)}
          </Text>
        </View>
        {busy ? <ActivityIndicator color={colors.primary} /> : null}
      </Pressable>
      <View style={styles.docButtons}>
        {trash ? (
          <Button title="Restore" icon="arrow-undo-outline" variant="secondary" compact onPress={() => onOptions(doc)} style={{ flex: 1 }} accessibilityLabel={`Restore ${doc.file_name}`} />
        ) : (
          <>
            <Button title="Open" icon="open-outline" variant="secondary" compact onPress={() => onOpen(doc)} style={{ flex: 1 }} accessibilityLabel={`Open ${doc.file_name}`} />
            <Button title="Options" icon="ellipsis-horizontal" variant="secondary" compact onPress={() => onOptions(doc)} style={{ flex: 1 }} accessibilityLabel={`Options for ${doc.file_name}`} />
          </>
        )}
      </View>
    </View>
  );
});

export function CaseDocuments({ caseId, caseLabel, readOnly }: { caseId: string; caseLabel: string; readOnly?: boolean }) {
  const client = useCmsClient();
  const [trash, setTrash] = useState(false);
  const docs = useDocuments(caseId, trash ? { onlyDeleted: true } : {});
  const categories = useCategories();
  const update = useUpdateDocument();
  const del = useDeleteDocument();
  const restore = useRestoreDocument();
  const [picked, setPicked] = useState<PickedFile[] | null>(null);
  const [rename, setRename] = useState<{ doc: CaseDocumentWithCategory; name: string } | null>(null);
  const [recat, setRecat] = useState<CaseDocumentWithCategory | null>(null);
  const [busyDoc, setBusyDoc] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [options, setOptions] = useState<CaseDocumentWithCategory | null>(null);

  const grouped = useMemo(() => {
    const map = new Map<string, { name: string; docs: CaseDocumentWithCategory[] }>();
    for (const d of docs.data ?? []) {
      const key = d.category?.id ?? 'none';
      if (!map.has(key)) map.set(key, { name: d.category?.name ?? 'Uncategorised', docs: [] });
      map.get(key)!.docs.push(d);
    }
    const order = new Map((categories.data ?? []).map((c, i) => [c.id, i]));
    return [...map.entries()].sort((a, b) => (order.get(a[0]) ?? 999) - (order.get(b[0]) ?? 999)).map(([, v]) => v);
  }, [docs.data, categories.data]);

  const handlePick = async (fn: () => Promise<PickResult | null>) => {
    try {
      const res = await fn();
      if (!res) return;
      if (res.rejected.length) showDialog('Some files were not added', res.rejected.join('\n'), [{ text: 'OK' }]);
      if (res.files.length) setPicked(res.files);
    } catch (e) {
      showDialog('Could not add the file', errorMessage(e), [{ text: 'OK' }]);
    }
  };

  /** Close the "Add document" sheet first so the picker / scanner opens over the case screen. */
  const addVia = (fn: () => void) => {
    setAdding(false);
    setTimeout(fn, 250);
  };

  const openDoc = (d: CaseDocumentWithCategory) =>
    router.push({
      pathname: '/document/[id]',
      params: { id: d.id, caseId, fileName: d.file_name, mimeType: d.mime_type, size: String(d.size_bytes), category: d.category?.name ?? '', readOnly: readOnly ? '1' : '' },
    });

  const share = async (d: CaseDocumentWithCategory) => {
    setBusyDoc(d.id);
    try {
      const f = await documentFile(client, { id: d.id, fileName: d.file_name });
      await shareFile(f, d.mime_type, d.file_name);
    } catch (e) {
      showDialog('Could not share the document', errorMessage(e), [{ text: 'OK' }]);
    } finally {
      setBusyDoc(null);
    }
  };

  const menu = (d: CaseDocumentWithCategory) => {
    if (trash) {
      showDialog('Restore this document?', `It goes back to the case documents. Deleted documents are removed for good after ${TRASH_RETENTION_DAYS} days.`, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore document',
          onPress: () => restore.mutate({ documentId: d.id, caseId }, { onError: (e) => showDialog('Could not restore the document', errorMessage(e), [{ text: 'OK' }]) }),
        },
      ]);
      return;
    }
    setOptions(d);
  };

  const startRename = (d: CaseDocumentWithCategory) => {
    const i = d.file_name.lastIndexOf('.');
    setRename({ doc: d, name: i > 0 ? d.file_name.slice(0, i) : d.file_name });
  };

  const confirmDelete = (d: CaseDocumentWithCategory) =>
    showDialog('Delete this document?', `It goes to Trash and can be brought back for ${TRASH_RETENTION_DAYS} days.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete document',
        style: 'destructive',
        onPress: () => del.mutate({ documentId: d.id, caseId }, { onError: (e) => showDialog('Could not delete the document', errorMessage(e), [{ text: 'OK' }]) }),
      },
    ]);

  /** Run an option after the Options sheet has closed. */
  const fromOptions = (fn: (d: CaseDocumentWithCategory) => void) => {
    const d = options;
    setOptions(null);
    if (d) setTimeout(() => fn(d), 250);
  };

  const saveRename = () => {
    if (!rename) return;
    const ext = fileExtension(rename.doc.file_name);
    const n = rename.name.trim();
    if (!n) return;
    update.mutate({ documentId: rename.doc.id, caseId, fileName: ext ? `${n}.${ext}` : n }, { onSuccess: () => setRename(null) });
  };

  return (
    <View>
      {!readOnly && !trash ? (
        <Button title="Add document" icon="add-circle-outline" onPress={() => setAdding(true)} fullWidth style={{ marginBottom: spacing.lg }} />
      ) : null}

      {trash ? <Text style={styles.trashTitle}>Trash</Text> : null}

      {docs.isPending ? (
        <LoadingView />
      ) : docs.isError ? (
        <ErrorState message={errorMessage(docs.error)} onRetry={() => void docs.refetch()} />
      ) : grouped.length === 0 ? (
        <EmptyState
          icon={trash ? 'trash-outline' : 'document-text-outline'}
          title={trash ? 'Trash is empty' : 'No documents yet'}
          message={trash ? 'Deleted documents appear here.' : 'Press “Add document” to scan pages or choose a file.'}
        />
      ) : (
        grouped.map((g) => (
          <View key={g.name} style={styles.group}>
            <View style={styles.groupHeader}>
              <Text style={styles.groupTitle}>{g.name}</Text>
              <Chip label={g.docs.length === 1 ? '1 document' : `${g.docs.length} documents`} icon={null} />
            </View>
            <Card style={styles.groupCard}>
              {g.docs.map((d, i) => (
                <View key={d.id} style={i > 0 ? styles.rowBorder : undefined}>
                  <DocRow doc={d} trash={trash} busy={busyDoc === d.id} onOpen={openDoc} onOptions={menu} />
                </View>
              ))}
            </Card>
          </View>
        ))
      )}

      <Button
        title={trash ? 'Back to documents' : 'Show deleted documents'}
        icon={trash ? 'arrow-back' : 'trash-outline'}
        variant="ghost"
        onPress={() => setTrash((t) => !t)}
        fullWidth
      />

      <BottomSheet visible={adding} onClose={() => setAdding(false)} title="Add document" subtitle="How do you want to add it?" scroll>
        <ListGroup>
          <ListRow
            icon="scan-outline"
            label="Scan pages"
            description="Use the camera to scan paper pages into one PDF."
            onPress={() => addVia(() => router.push({ pathname: '/case/[id]/scan', params: { id: caseId, label: caseLabel } }))}
          />
          <ListRow icon="document-attach-outline" label="Choose a file" description="Pick a PDF, Word file or photo saved on this phone." onPress={() => addVia(() => void handlePick(pickDocuments))} />
          <ListRow icon="camera-outline" label="Take a photo" description="Take one photo with the camera." onPress={() => addVia(() => void handlePick(takePhoto))} />
          <ListRow icon="images-outline" label="Choose from photos" description="Pick photos from the phone's gallery." onPress={() => addVia(() => void handlePick(pickFromGallery))} last />
        </ListGroup>
      </BottomSheet>

      <BottomSheet visible={!!options} onClose={() => setOptions(null)} title="Document options" subtitle={options?.file_name} scroll>
        <ListGroup>
          <ListRow icon="open-outline" label="Open" description="Read the document." onPress={() => fromOptions(openDoc)} />
          <ListRow icon="share-social-outline" label="Share or download" description="Send it on WhatsApp or email, or save a copy." onPress={() => fromOptions((d) => void share(d))} last={!!readOnly} />
          {!readOnly ? (
            <>
              <ListRow icon="create-outline" label="Rename" description="Change the document's name." onPress={() => fromOptions(startRename)} />
              <ListRow icon="folder-open-outline" label="Change category" description="Move it to another category." onPress={() => fromOptions(setRecat)} />
              <ListRow icon="trash-outline" tone="danger" label="Delete" description={`Moves it to Trash for ${TRASH_RETENTION_DAYS} days.`} onPress={() => fromOptions(confirmDelete)} last />
            </>
          ) : null}
        </ListGroup>
      </BottomSheet>

      <UploadSheet files={picked} caseId={caseId} onClose={() => setPicked(null)} />

      <BottomSheet
        visible={!!rename}
        onClose={() => setRename(null)}
        title="Rename document"
        footer={
          <View style={{ flex: 1, gap: spacing.md }}>
            <Button title="Save new name" icon="checkmark" onPress={saveRename} loading={update.isPending} fullWidth />
            <Button title="Cancel" variant="secondary" onPress={() => setRename(null)} fullWidth />
          </View>
        }
      >
        {rename ? (
          <TextField
            label="Document name"
            value={rename.name}
            onChangeText={(t) => setRename({ ...rename, name: t })}
            right={<Text style={{ color: colors.textMuted }}>.{fileExtension(rename.doc.file_name)}</Text>}
            autoFocus
          />
        ) : null}
        <InlineError message={update.error ? errorMessage(update.error) : null} />
      </BottomSheet>

      <BottomSheet visible={!!recat} onClose={() => setRecat(null)} title="Choose a new category" subtitle={recat?.file_name}>
        {recat ? (
          <SelectField
            label="Category"
            value={recat.category_id}
            options={(categories.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
            onChange={(v) => {
              if (v && v !== recat.category_id)
                update.mutate({ documentId: recat.id, caseId, categoryId: v }, { onSuccess: () => setRecat(null), onError: (e) => showDialog('Could not change the category', errorMessage(e), [{ text: 'OK' }]) });
            }}
          />
        ) : null}
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { marginBottom: spacing.lg },
  groupHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginBottom: spacing.sm },
  groupTitle: { flex: 1, fontSize: font.bodyLarge, fontWeight: '700', color: colors.text },
  groupCard: { padding: 0, overflow: 'hidden' },
  rowBorder: { borderTopWidth: 1, borderTopColor: colors.border },
  docRow: { paddingBottom: spacing.md },
  docMain: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, minHeight: 72 },
  docIcon: { width: 48, height: 48, borderRadius: radius.md, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  docName: { fontSize: font.bodyLarge, lineHeight: 26, fontWeight: '600', color: colors.text },
  docMeta: { fontSize: font.caption, lineHeight: 21, color: colors.textMuted, marginTop: 2 },
  docButtons: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg },
  trashTitle: { fontSize: font.title, fontWeight: '700', color: colors.text, marginBottom: spacing.md },
});
