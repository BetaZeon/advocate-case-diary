import { Ionicons } from '@expo/vector-icons';
import type { File } from 'expo-file-system';
import { Image } from 'expo-image';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useCmsClient, useSignedUrl } from '@cms/api';
import { formatBytes } from '@cms/shared';
import { Screen } from '@/components/Screen';
import { Button, Card, InlineError, InfoRow } from '@/components/ui';
import { docIcon } from '@/features/documents/CaseDocuments';
import { errorMessage } from '@/lib/errors';
import { downloadToCache, isImageMime, openFile, shareFile } from '@/lib/files';
import { colors, font, spacing } from '@/theme';

/** Images render in-app (signed URL); PDFs / Office files are downloaded and opened in the system viewer. */
export default function DocumentViewerScreen() {
  const p = useLocalSearchParams<{ id: string; storagePath: string; fileName: string; mimeType: string; size?: string; category?: string }>();
  const client = useCmsClient();
  const image = isImageMime(p.mimeType);
  const signed = useSignedUrl(image ? p.storagePath : null, 600);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<'open' | 'share' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ensureFile = useCallback(async () => {
    if (file) return file;
    const f = await downloadToCache(client, { id: p.id, storagePath: p.storagePath, fileName: p.fileName });
    setFile(f);
    return f;
  }, [client, file, p.id, p.storagePath, p.fileName]);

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
            <Text style={styles.muted}>{busy === 'open' ? 'Opening in viewer…' : 'Opens in your PDF / document viewer app.'}</Text>
          </Card>
        )}
        <Card>
          <InfoRow label="File name" value={p.fileName} />
          <InfoRow label="Category" value={p.category} />
          <InfoRow label="Type" value={p.mimeType} />
          <InfoRow label="Size" value={p.size ? formatBytes(Number(p.size)) : null} />
        </Card>
        <InlineError message={error} />
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button title="Open" icon="open-outline" onPress={() => void run('open')} loading={busy === 'open'} style={{ flex: 1 }} />
          <Button title="Share / save" icon="share-social-outline" variant="secondary" onPress={() => void run('share')} loading={busy === 'share'} style={{ flex: 1 }} />
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  imageWrap: { backgroundColor: '#0F1724', borderRadius: 12, minHeight: 360, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  image: { width: '100%', height: 480 },
  fileCard: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  fileName: { fontSize: font.lg, fontWeight: '700', color: colors.text, textAlign: 'center' },
  muted: { color: colors.textMuted, fontSize: font.sm, textAlign: 'center' },
});
