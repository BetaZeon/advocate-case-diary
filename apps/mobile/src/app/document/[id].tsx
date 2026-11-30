import { Ionicons } from '@expo/vector-icons';
import type { File } from 'expo-file-system';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useCmsClient, useDeleteDocument, useDocumentUrl } from '@cms/api';
import { TRASH_RETENTION_DAYS, formatBytes } from '@cms/shared';
import { showDialog } from '@/components/Dialog';
import { Screen } from '@/components/Screen';
import { Button, Card, InlineError, InfoRow } from '@/components/ui';
import { docIcon } from '@/features/documents/CaseDocuments';
import { errorMessage } from '@/lib/errors';
import { documentFile, isImageMime, openFile, shareFile } from '@/lib/files';
import { colors, font, spacing } from '@/theme';

/** Images render in-app (local file); PDFs / Office files open in the system viewer. */
export default function DocumentViewerScreen() {
  const p = useLocalSearchParams<{ id: string; caseId?: string; fileName: string; mimeType: string; size?: string; category?: string; readOnly?: string }>();
  const del = useDeleteDocument();
  const client = useCmsClient();
  const image = isImageMime(p.mimeType);
  const signed = useDocumentUrl(image ? p.id : null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<'open' | 'share' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ensureFile = useCallback(async () => {
    if (file) return file;
    const f = await documentFile(client, { id: p.id, fileName: p.fileName });
    setFile(f);
    return f;
  }, [client, file, p.id, p.fileName]);

  const run = async (kind: 'open' | 'share') => {
    setBusy(kind);
    setError(null);
    try {
      const f = await ensureFile();
      if (kind === 'open') await openFile(f, p.mimeType, p.fileName);
      else await shareFile(f, p.mimeType, p.fileName);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const confirmDelete = () => {
    if (!p.caseId) return;
    const caseId = p.caseId;
    showDialog('Delete this document?', `It goes to Trash and can be brought back for ${TRASH_RETENTION_DAYS} days.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete document',
        style: 'destructive',
        onPress: () =>
          del.mutate(
            { documentId: p.id, caseId },
            { onSuccess: () => router.back(), onError: (e) => showDialog('Could not delete the document', errorMessage(e), [{ text: 'OK' }]) },
          ),
      },
    ]);
  };

  // Non-images: open the system viewer straight away.
  useEffect(() => {
    if (image) return;
    const t = setTimeout(() => void run('open'), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}>
        {image ? (
          <View style={styles.imageWrap}>
            {signed.data ? (
              <Image source={{ uri: signed.data }} style={styles.image} contentFit="contain" accessibilityLabel={p.fileName} transition={150} />
            ) : signed.isError ? (
              <InlineError message={errorMessage(signed.error)} />
            ) : (
              <ActivityIndicator color={colors.primary} />
            )}
          </View>
        ) : (
          <Card style={styles.fileCard}>
            <Ionicons name={docIcon(p.mimeType)} size={56} color={colors.primary} />
            <Text style={styles.fileName}>{p.fileName}</Text>
            <Text style={styles.muted}>{busy === 'open' ? 'Opening the document…' : 'Press “Open document” to read it in your PDF or document app.'}</Text>
          </Card>
        )}
        <Card>
          <InfoRow label="Name" value={p.fileName} />
          <InfoRow label="Category" value={p.category || 'Uncategorised'} />
          <InfoRow label="Size" value={p.size ? formatBytes(Number(p.size)) : null} />
        </Card>
        <InlineError message={error} />
        <View style={{ gap: spacing.md }}>
          <Button title="Open document" icon="open-outline" onPress={() => void run('open')} loading={busy === 'open'} fullWidth />
          <Button title="Share or download" icon="share-social-outline" variant="secondary" onPress={() => void run('share')} loading={busy === 'share'} fullWidth />
          {p.caseId && p.readOnly !== '1' ? (
            <Button title="Delete document" icon="trash-outline" variant="secondary" destructive onPress={confirmDelete} loading={del.isPending} fullWidth />
          ) : null}
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  imageWrap: { backgroundColor: '#0F1724', borderRadius: 12, minHeight: 360, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  image: { width: '100%', height: 480 },
  fileCard: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  fileName: { fontSize: font.title, fontWeight: '700', color: colors.text, textAlign: 'center' },
  muted: { color: colors.textSecondary, fontSize: font.body, lineHeight: 24, textAlign: 'center' },
});
