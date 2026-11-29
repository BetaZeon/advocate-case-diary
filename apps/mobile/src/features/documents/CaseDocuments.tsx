import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { memo, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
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
import { SelectField, TextField } from '@/components/fields';
import { Button, Card, Chip, ErrorState, IconButton, InlineError, LoadingView, type IconName } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { downloadToCache, shareFile } from '@/lib/files';
import { useIsOnline } from '@/providers/NetworkProvider';
import { useCaseUploads, useUploadQueue } from '@/providers/UploadQueueProvider';
import type { UploadJob } from '@/uploadQueue/types';
import { colors, font, radius, spacing } from '@/theme';
import { EnqueueSheet } from './EnqueueSheet';
import { pickDocuments, pickFromGallery, takePhoto, type PickResult, type PickedFile } from './pickers';

export function docIcon(mime: string): IconName {
  if (mime === 'application/pdf') return 'document-text';
  if (mime.startsWith('image/')) return 'image';
  if (mime.includes('sheet') || mime.includes('excel')) return 'grid';
  if (mime.includes('word')) return 'document';
  return 'document-attach';
}

const PendingRow = memo(function PendingRow({ job }: { job: UploadJob }) {
  const { retry, remove } = useUploadQueue();
  const failed = job.status === 'failed';
  return (
    <View style={styles.docRow}>
      <Ionicons name={failed ? 'alert-circle' : 'cloud-upload-outline'} size={24} color={failed ? colors.danger : colors.info} />
      <View style={{ flex: 1 }}>
        <Text style={styles.docName} numberOfLines={1}>
          {job.fileName}
        </Text>
        <Text style={[styles.docMeta, failed && { color: colors.danger }]} numberOfLines={2}>
          {job.status === 'uploading'
            ? `Uploading… ${Math.round(job.progress * 100)}%`
            : failed
              ? `Failed: ${job.error ?? 'unknown error'}`
              : job.error
                ? `Waiting to retry (attempt ${job.attempts + 1}) · ${job.error}`
                : 'Queued'}
        </Text>
        {job.status === 'uploading' ? (
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${Math.round(job.progress * 100)}%` }]} />
          </View>
        ) : null}
      </View>
      {failed ? <IconButton icon="refresh" label="Retry upload" onPress={() => void retry(job.id)} /> : null}
      {job.status !== 'uploading' ? (
        <IconButton
          icon="trash-outline"
          label="Remove from queue"
          color={colors.danger}
          onPress={() =>
            Alert.alert('Remove upload?', `${job.fileName} will not be uploaded.`, [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Remove', style: 'destructive', onPress: () => void remove(job.id) },
            ])
          }
        />
      ) : null}
    </View>
  );
});

const DocRow = memo(function DocRow({ doc, onPress, onMenu }: { doc: CaseDocumentWithCategory; onPress: (d: CaseDocumentWithCategory) => void; onMenu: (d: CaseDocumentWithCategory) => void }) {
  return (
    <Pressable onPress={() => onPress(doc)} onLongPress={() => onMenu(doc)} style={({ pressed }) => [styles.docRow, pressed && { backgroundColor: colors.neutralBg }]} accessibilityRole="button">
      <View style={styles.docIcon}>
        <Ionicons name={docIcon(doc.mime_type)} size={22} color={colors.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.docName} numberOfLines={1}>
          {doc.file_name}
        </Text>
        <Text style={styles.docMeta} numberOfLines={1}>
          {fileExtension(doc.file_name).toUpperCase()} · {formatBytes(doc.size_bytes)} · {formatDateTime(doc.uploaded_at)}
        </Text>
      </View>
      <IconButton icon="ellipsis-vertical" label={`Options for ${doc.file_name}`} onPress={() => onMenu(doc)} />
    </Pressable>
  );
});

export function CaseDocuments({ caseId, caseLabel, readOnly }: { caseId: string; caseLabel: string; readOnly?: boolean }) {
  const client = useCmsClient();
  const online = useIsOnline();
  const [trash, setTrash] = useState(false);
  const docs = useDocuments(caseId, trash ? { onlyDeleted: true } : {});
  const categories = useCategories();
  const pending = useCaseUploads(caseId);
  const update = useUpdateDocument();
  const del = useDeleteDocument();
  const restore = useRestoreDocument();
  const [picked, setPicked] = useState<PickedFile[] | null>(null);
  const [rename, setRename] = useState<{ doc: CaseDocumentWithCategory; name: string } | null>(null);
  const [recat, setRecat] = useState<CaseDocumentWithCategory | null>(null);
  const [busyDoc, setBusyDoc] = useState<string | null>(null);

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
      if (res.rejected.length) Alert.alert('Some files were skipped', res.rejected.join('\n'));
      if (res.files.length) setPicked(res.files);
    } catch (e) {
      Alert.alert('Could not add file', errorMessage(e));
    }
  };

  const choosePhoto = () =>
    Alert.alert('Add photo', undefined, [
      { text: 'Take photo', onPress: () => void handlePick(takePhoto) },
      { text: 'From gallery', onPress: () => void handlePick(pickFromGallery) },
      { text: 'Cancel', style: 'cancel' },
    ]);

  const openDoc = (d: CaseDocumentWithCategory) =>
    router.push({
      pathname: '/document/[id]',
      params: { id: d.id, caseId, storagePath: d.storage_path, fileName: d.file_name, mimeType: d.mime_type, size: String(d.size_bytes), category: d.category?.name ?? '' },
    });

  const share = async (d: CaseDocumentWithCategory) => {
    setBusyDoc(d.id);
    try {
      const f = await downloadToCache(client, { id: d.id, storagePath: d.storage_path, fileName: d.file_name });
      await shareFile(f, d.mime_type, d.file_name);
    } catch (e) {
      Alert.alert('Could not share', errorMessage(e));
    } finally {
      setBusyDoc(null);
    }
  };

  const menu = (d: CaseDocumentWithCategory) => {
    if (trash) {
      Alert.alert(d.file_name, `In trash since ${formatDateTime(d.deleted_at)}. Deleted files are purged after ${TRASH_RETENTION_DAYS} days.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Restore', onPress: () => restore.mutate({ documentId: d.id, caseId }, { onError: (e) => Alert.alert('Restore failed', errorMessage(e)) }) },
      ]);
      return;
    }
    Alert.alert(d.file_name, d.category?.name ?? undefined, [
      { text: 'Share / download', onPress: () => void share(d) },
      ...(readOnly
        ? []
        : [
            {
              text: 'Rename',
              onPress: () => {
                const i = d.file_name.lastIndexOf('.');
                setRename({ doc: d, name: i > 0 ? d.file_name.slice(0, i) : d.file_name });
              },
            },
            { text: 'Change category', onPress: () => setRecat(d) },
            {
              text: 'Move to trash',
              style: 'destructive' as const,
              onPress: () =>
                Alert.alert('Move to trash?', `${d.file_name} can be restored for ${TRASH_RETENTION_DAYS} days.`, [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Move to trash', style: 'destructive', onPress: () => del.mutate({ documentId: d.id, caseId }, { onError: (e) => Alert.alert('Delete failed', errorMessage(e)) }) },
                ]),
            },
          ]),
      { text: 'Cancel', style: 'cancel' },
    ]);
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
        <View style={styles.actions}>
          <Button title="Scan" icon="scan-outline" onPress={() => router.push({ pathname: '/case/[id]/scan', params: { id: caseId, label: caseLabel } })} style={{ flex: 1 }} />
          <Button title="File" icon="attach-outline" variant="secondary" onPress={() => void handlePick(pickDocuments)} style={{ flex: 1 }} />
          <Button title="Photo" icon="camera-outline" variant="secondary" onPress={choosePhoto} style={{ flex: 1 }} />
        </View>
      ) : null}

      {pending.length > 0 && !trash ? (
        <Card style={styles.group}>
          <Text style={styles.groupTitle}>Uploads ({pending.length})</Text>
          {pending.map((j) => (
            <PendingRow key={j.id} job={j} />
          ))}
        </Card>
      ) : null}

      {docs.isPending ? (
        <LoadingView />
      ) : docs.isError ? (
        <ErrorState message={errorMessage(docs.error)} onRetry={() => void docs.refetch()} />
      ) : grouped.length === 0 ? (
        <Text style={styles.empty}>{trash ? 'Trash is empty.' : 'No documents yet. Scan, attach a file or take a photo.'}</Text>
      ) : (
        grouped.map((g) => (
          <Card key={g.name} style={styles.group}>
            <View style={styles.groupHeader}>
              <Text style={styles.groupTitle}>{g.name}</Text>
              <Chip label={String(g.docs.length)} />
            </View>
            {g.docs.map((d) => (
              <View key={d.id}>
                <DocRow doc={d} onPress={trash ? menu : openDoc} onMenu={menu} />
                {busyDoc === d.id ? <ActivityIndicator style={styles.busy} color={colors.primary} /> : null}
              </View>
            ))}
          </Card>
        ))
      )}

      <Pressable onPress={() => setTrash((t) => !t)} style={styles.trashLink} accessibilityRole="button">
        <Ionicons name={trash ? 'arrow-back' : 'trash-outline'} size={16} color={colors.textMuted} />
        <Text style={styles.trashText}>{trash ? 'Back to documents' : 'Show trash'}</Text>
      </Pressable>

      <EnqueueSheet files={picked} caseId={caseId} caseLabel={caseLabel} onClose={() => setPicked(null)} />

      <BottomSheet
        visible={!!rename}
        onClose={() => setRename(null)}
        title="Rename document"
        footer={
          <>
            <Button title="Cancel" variant="secondary" onPress={() => setRename(null)} style={{ flex: 1 }} />
            <Button title="Save" onPress={saveRename} loading={update.isPending} disabled={!online} style={{ flex: 1.4 }} />
          </>
        }
      >
        {rename ? (
          <TextField
            label="File name"
            value={rename.name}
            onChangeText={(t) => setRename({ ...rename, name: t })}
            right={<Text style={{ color: colors.textMuted }}>.{fileExtension(rename.doc.file_name)}</Text>}
            autoFocus
          />
        ) : null}
        <InlineError message={update.error ? errorMessage(update.error) : null} />
      </BottomSheet>

      <BottomSheet visible={!!recat} onClose={() => setRecat(null)} title="Change category" subtitle={recat?.file_name}>
        {recat ? (
          <SelectField
            label="Category"
            value={recat.category_id}
            options={(categories.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
            onChange={(v) => {
              if (v && v !== recat.category_id)
                update.mutate({ documentId: recat.id, caseId, categoryId: v }, { onSuccess: () => setRecat(null), onError: (e) => Alert.alert('Update failed', errorMessage(e)) });
            }}
          />
        ) : null}
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md },
  group: { padding: 0, marginBottom: spacing.md, overflow: 'hidden' },
  groupHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: spacing.md },
  groupTitle: { fontSize: font.sm, fontWeight: '700', color: colors.textMuted, paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xs },
  docRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingLeft: spacing.lg, paddingRight: spacing.xs, minHeight: 60, paddingVertical: spacing.sm },
  docIcon: { width: 40, height: 40, borderRadius: radius.md, backgroundColor: colors.primaryLight, alignItems: 'center', justifyContent: 'center' },
  docName: { fontSize: font.md, fontWeight: '600', color: colors.text },
  docMeta: { fontSize: font.xs, color: colors.textMuted, marginTop: 2 },
  track: { height: 4, borderRadius: 2, backgroundColor: colors.border, marginTop: 6, overflow: 'hidden' },
  fill: { height: 4, backgroundColor: colors.info },
  empty: { color: colors.textMuted, textAlign: 'center', padding: spacing.xl },
  trashLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44 },
  trashText: { color: colors.textMuted, fontWeight: '600' },
  busy: { position: 'absolute', right: 56, top: 20 },
});
