import { File } from 'expo-file-system';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import DocumentScanner, { ResponseType, ScanDocumentResponseStatus } from 'react-native-document-scanner-plugin';
import { MAX_UPLOAD_BYTES, formatBytes } from '@cms/shared';
import { showDialog } from '@/components/Dialog';
import { Screen } from '@/components/Screen';
import { Button, Card, EmptyState, InlineError } from '@/components/ui';
import { UploadSheet } from '@/features/documents/UploadSheet';
import type { PickedFile } from '@/features/documents/pickers';
import { errorMessage } from '@/lib/errors';
import { writeTempBytes } from '@/lib/files';
import { mergeImagesToPdf } from '@/pdf/mergeImagesToPdf';
import { colors, font, radius, spacing } from '@/theme';

const toFileUri = (p: string) => (p.startsWith('/') ? `file://${p}` : p);

function defaultName(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `Scan ${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}${p(d.getMinutes())}.pdf`;
}

function deleteQuietly(uri: string) {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    /* ignore */
  }
}

/**
 * BRD §8.2 scanning: ML Kit document scanner (edge detection, crop, rotate, filters, multi-page)
 * → preview / reorder / remove pages → pdf-lib merges into one A4 PDF → choose category → saved into the case (the engine moves the PDF into document storage).
 */
export default function ScanScreen() {
  const { id: caseId, label } = useLocalSearchParams<{ id: string; label?: string }>();
  const [pages, setPages] = useState<string[]>([]);
  const [scanning, setScanning] = useState(false);
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdf, setPdf] = useState<PickedFile[] | null>(null);
  const insets = useSafeAreaInsets();
  const launched = useRef(false);
  const pagesRef = useRef<string[]>([]);
  useEffect(() => {
    pagesRef.current = pages;
  }, [pages]);

  const scan = useCallback(async () => {
    setError(null);
    setScanning(true);
    try {
      const res = await DocumentScanner.scanDocument({ croppedImageQuality: 70, responseType: ResponseType.ImageFilePath });
      if (res.status === ScanDocumentResponseStatus.Cancel) return;
      const imgs = (res.scannedImages ?? []).map(toFileUri);
      if (imgs.length) setPages((p) => [...p, ...imgs]);
    } catch (e) {
      setError(
        `${errorMessage(e)}\n\nThe document scanner needs the Case Diary development/preview build (it is not available in Expo Go) and Google Play services.`,
      );
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    if (!launched.current) {
      launched.current = true;
      void scan();
    }
  }, [scan]);

  // Clean up page images if the user leaves without saving.
  useEffect(() => () => pagesRef.current.forEach(deleteQuietly), []);

  const move = (i: number, dir: -1 | 1) =>
    setPages((p) => {
      const j = i + dir;
      if (j < 0 || j >= p.length) return p;
      const next = [...p];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });

  const removePage = (i: number) =>
    setPages((p) => {
      const uri = p[i];
      if (uri) deleteQuietly(uri);
      return p.filter((_, k) => k !== i);
    });

  const buildPdf = async () => {
    setBuilding(true);
    setError(null);
    try {
      const bytes = await Promise.all(pages.map((u) => new File(u).bytes()));
      const out = await mergeImagesToPdf(bytes, { title: label ? `${label} scan` : 'Scan' });
      if (out.byteLength > MAX_UPLOAD_BYTES) {
        throw new Error(`The PDF is ${formatBytes(out.byteLength)} (max ${formatBytes(MAX_UPLOAD_BYTES)}). Remove some pages or split the scan.`);
      }
      const name = defaultName();
      const file = await writeTempBytes(name, out);
      setPdf([{ uri: file.uri, name, mimeType: 'application/pdf', size: out.byteLength, temporary: true }]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBuilding(false);
    }
  };

  const step = pdf ? 3 : pages.length === 0 ? 1 : 2;

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: 200 }}>
        <Text style={styles.stepOf}>Step {step} of 3</Text>
        {pages.length === 0 ? (
          <>
            <Text style={styles.stepTitle} accessibilityRole="header">
              1. Scan pages
            </Text>
            <Text style={styles.hint}>Hold the phone above each page. The scanner finds the edges and straightens the page for you.</Text>
            <EmptyState
              icon="scan-outline"
              title={scanning ? 'The scanner is open' : 'No pages scanned yet'}
              message="You can scan many pages one after another. They are joined into one PDF."
              action={<Button title="Scan pages" icon="scan-outline" onPress={() => void scan()} loading={scanning} fullWidth />}
            />
          </>
        ) : (
          <>
            <Text style={styles.stepTitle} accessibilityRole="header">
              2. Check pages
            </Text>
            <Text style={styles.hint}>
              {pages.length} page{pages.length > 1 ? 's' : ''} scanned. Check each page, change the order if needed, then press “Next: save”.
            </Text>
            <View style={styles.list}>
              {pages.map((uri, i) => (
                <Card key={uri} style={styles.page}>
                  <Image source={{ uri }} style={styles.thumb} contentFit="contain" accessibilityLabel={`Page ${i + 1} of ${pages.length}`} />
                  <View style={styles.pageSide}>
                    <Text style={styles.pageNo}>Page {i + 1}</Text>
                    <Button title="Move up" icon="arrow-up" variant="secondary" compact disabled={i === 0} onPress={() => move(i, -1)} accessibilityLabel={`Move page ${i + 1} up`} />
                    <Button
                      title="Move down"
                      icon="arrow-down"
                      variant="secondary"
                      compact
                      disabled={i === pages.length - 1}
                      onPress={() => move(i, 1)}
                      accessibilityLabel={`Move page ${i + 1} down`}
                    />
                    <Button
                      title="Remove"
                      icon="trash-outline"
                      variant="secondary"
                      destructive
                      compact
                      accessibilityLabel={`Remove page ${i + 1}`}
                      onPress={() =>
                        showDialog(`Remove page ${i + 1}?`, 'The page is taken out of this scan.', [
                          { text: 'Cancel', style: 'cancel' },
                          { text: 'Remove page', style: 'destructive', onPress: () => removePage(i) },
                        ])
                      }
                    />
                  </View>
                </Card>
              ))}
            </View>
          </>
        )}
        <InlineError message={error} />
      </ScrollView>
      {pages.length > 0 ? (
        <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, spacing.lg) }]}>
          <Button title="Next: save" icon="arrow-forward" onPress={() => void buildPdf()} loading={building} fullWidth />
          <Button title="Scan more pages" icon="add" variant="secondary" onPress={() => void scan()} loading={scanning} fullWidth />
        </View>
      ) : null}
      <UploadSheet
        files={pdf}
        caseId={caseId}
        title="3. Choose category and save"
        defaultCategoryCode="other_documents"
        onClose={() => setPdf(null)}
        onSaved={() => {
          pages.forEach(deleteQuietly);
          setPages([]);
          router.back();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  stepOf: { fontSize: font.caption, fontWeight: '600', color: colors.textMuted, marginBottom: spacing.xs },
  stepTitle: { fontSize: font.headline, lineHeight: 32, fontWeight: '700', color: colors.text, marginBottom: spacing.sm },
  hint: { color: colors.textSecondary, fontSize: font.body, lineHeight: 24, marginBottom: spacing.lg },
  list: { gap: spacing.md },
  page: { flexDirection: 'row', gap: spacing.md, padding: spacing.md, alignItems: 'flex-start' },
  thumb: { width: '50%', aspectRatio: 0.72, borderRadius: radius.sm, backgroundColor: colors.neutralBg, borderWidth: 1, borderColor: colors.border },
  pageSide: { flex: 1, gap: spacing.sm },
  pageNo: { fontSize: font.bodyLarge, fontWeight: '700', color: colors.text, marginBottom: spacing.xs },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: spacing.sm,
    padding: spacing.lg,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
});
