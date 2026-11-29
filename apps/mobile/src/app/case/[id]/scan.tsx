import { Ionicons } from '@expo/vector-icons';
import { File } from 'expo-file-system';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import DocumentScanner, { ResponseType, ScanDocumentResponseStatus } from 'react-native-document-scanner-plugin';
import { MAX_UPLOAD_BYTES, formatBytes } from '@cms/shared';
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

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: 120 }}>
        {pages.length === 0 ? (
          <EmptyState
            icon="scan-outline"
            title={scanning ? 'Scanner open…' : 'No pages yet'}
            message="Pages are auto-cropped. You can rotate, re-crop and add more pages in the scanner."
            action={<Button title="Scan pages" icon="scan-outline" onPress={() => void scan()} loading={scanning} />}
          />
        ) : (
          <>
            <Text style={styles.hint}>
              {pages.length} page{pages.length > 1 ? 's' : ''} · use the arrows to reorder. They will be combined into one A4 PDF.
            </Text>
            <View style={styles.grid}>
              {pages.map((uri, i) => (
                <Card key={uri} style={styles.page}>
                  <Image source={{ uri }} style={styles.thumb} contentFit="contain" accessibilityLabel={`Page ${i + 1}`} />
                  <Text style={styles.pageNo}>Page {i + 1}</Text>
                  <View style={styles.pageActions}>
                    <Pressable onPress={() => move(i, -1)} disabled={i === 0} hitSlop={6} accessibilityLabel={`Move page ${i + 1} up`} style={[styles.pageBtn, i === 0 && styles.dim]}>
                      <Ionicons name="arrow-back" size={18} color={colors.primary} />
                    </Pressable>
                    <Pressable onPress={() => move(i, 1)} disabled={i === pages.length - 1} hitSlop={6} accessibilityLabel={`Move page ${i + 1} down`} style={[styles.pageBtn, i === pages.length - 1 && styles.dim]}>
                      <Ionicons name="arrow-forward" size={18} color={colors.primary} />
                    </Pressable>
                    <Pressable
                      onPress={() =>
                        Alert.alert(`Remove page ${i + 1}?`, undefined, [
                          { text: 'Cancel', style: 'cancel' },
                          { text: 'Remove', style: 'destructive', onPress: () => removePage(i) },
                        ])
                      }
                      hitSlop={6}
                      accessibilityLabel={`Remove page ${i + 1}`}
                      style={styles.pageBtn}
                    >
                      <Ionicons name="trash-outline" size={18} color={colors.danger} />
                    </Pressable>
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
          <Button title="Add pages" icon="add" variant="secondary" onPress={() => void scan()} loading={scanning} style={{ flex: 1 }} />
          <Button title="Create PDF" icon="document-text-outline" onPress={() => void buildPdf()} loading={building} style={{ flex: 1.4 }} />
        </View>
      ) : null}
      <UploadSheet
        files={pdf}
        caseId={caseId}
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
  hint: { color: colors.textMuted, fontSize: font.sm, marginBottom: spacing.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  page: { width: '48.5%', padding: spacing.sm, alignItems: 'center' },
  thumb: { width: '100%', aspectRatio: 0.72, borderRadius: radius.sm, backgroundColor: colors.neutralBg },
  pageNo: { fontSize: font.xs, color: colors.textMuted, marginTop: 4 },
  pageActions: { flexDirection: 'row', gap: spacing.sm, marginTop: 4 },
  pageBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.neutralBg },
  dim: { opacity: 0.35 },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.lg,
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
});
