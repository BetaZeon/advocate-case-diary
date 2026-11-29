import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useCategories, useCreateCategory } from '@cms/api';
import { fileExtension, formatBytes } from '@cms/shared';
import { BottomSheet } from '@/components/BottomSheet';
import { SelectField, TextField } from '@/components/fields';
import { Button, InlineError } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { useIsOnline } from '@/providers/NetworkProvider';
import { useUploadQueue } from '@/providers/UploadQueueProvider';
import { colors, font, spacing } from '@/theme';
import type { PickedFile } from './pickers';

function baseName(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}

/**
 * Choose a category (and the name, for a single file) → copy into the persistent upload queue.
 * Works offline: the queue uploads when the connection returns.
 */
interface EnqueueSheetProps {
  files: PickedFile[] | null;
  caseId: string;
  caseLabel?: string;
  defaultCategoryCode?: string;
  onClose: () => void;
  onQueued?: (count: number) => void;
}

export function EnqueueSheet(props: EnqueueSheetProps) {
  if (!props.files || props.files.length === 0) return null;
  return <EnqueueForm key={props.files.map((f) => f.uri).join('|')} {...props} files={props.files} />;
}

function EnqueueForm({ files, caseId, caseLabel, defaultCategoryCode = 'other_documents', onClose, onQueued }: EnqueueSheetProps & { files: PickedFile[] }) {
  const online = useIsOnline();
  const categories = useCategories();
  const createCategory = useCreateCategory();
  const { enqueue } = useUploadQueue();
  const single = files.length === 1 ? files[0] : undefined;
  const [chosenCategory, setCategoryId] = useState<string | null>(null);
  const [name, setName] = useState(() => (single ? baseName(single.name) : ''));
  const [newCat, setNewCat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const visible = true;

  const options = useMemo(() => (categories.data ?? []).map((c) => ({ value: c.id, label: c.name })), [categories.data]);
  const defaultCategory = categories.data?.find((c) => c.code === defaultCategoryCode) ?? categories.data?.[0];
  const categoryId = chosenCategory ?? defaultCategory?.id ?? null;
  const category = categories.data?.find((c) => c.id === categoryId);

  const submit = async () => {
    if (!categoryId) return setError('Select a category');
    if (single && !name.trim()) return setError('Enter a file name');
    setBusy(true);
    setError(null);
    try {
      for (const f of files) {
        const ext = fileExtension(f.name);
        const fileName = single ? `${name.trim().replace(/[\\/]/g, '-')}${ext ? `.${ext}` : ''}` : f.name;
        await enqueue({
          caseId,
          caseLabel,
          categoryId,
          categoryName: category?.name ?? null,
          fileName,
          mimeType: f.mimeType,
          sourceUri: f.uri,
          deleteSource: f.temporary,
        });
      }
      onQueued?.(files.length);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const addCategory = () => {
    const n = newCat.trim();
    if (!n) return;
    createCategory.mutate(n, {
      onSuccess: (c) => {
        setCategoryId(c.id);
        setNewCat('');
      },
    });
  };

  const totalSize = files.reduce((s, f) => s + (f.size ?? 0), 0);

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={single ? 'Add document' : `Add ${files.length} documents`}
      subtitle={totalSize > 0 ? `${formatBytes(totalSize)} · uploads ${online ? 'start right away' : 'when you are back online'}` : undefined}
      scroll
      footer={
        <>
          <Button title="Cancel" variant="secondary" onPress={onClose} style={{ flex: 1 }} />
          <Button title="Add to uploads" icon="cloud-upload-outline" onPress={submit} loading={busy} style={{ flex: 1.6 }} />
        </>
      }
    >
      {single ? (
        <TextField label="File name" value={name} onChangeText={setName} right={<Text style={{ color: colors.textMuted }}>.{fileExtension(single.name)}</Text>} />
      ) : (
        <View style={{ marginBottom: spacing.md }}>
          {files.map((f) => (
            <Text key={f.uri} style={{ fontSize: font.sm, color: colors.text, paddingVertical: 2 }} numberOfLines={1}>
              • {f.name}
            </Text>
          ))}
        </View>
      )}
      <SelectField label="Category" required value={categoryId} options={options} loading={categories.isPending} onChange={setCategoryId} searchable />
      <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}>
          <TextField label="Or create a category" value={newCat} onChangeText={setNewCat} placeholder="e.g. Postmortem Report" maxLength={100} />
        </View>
        <Button title="Add" compact variant="secondary" onPress={addCategory} loading={createCategory.isPending} disabled={!online || newCat.trim().length < 2} style={{ marginBottom: spacing.md }} />
      </View>
      <InlineError message={error ?? (createCategory.error ? errorMessage(createCategory.error) : null)} />
    </BottomSheet>
  );
}
