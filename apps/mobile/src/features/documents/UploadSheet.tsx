import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useCategories, useCreateCategory, useUploadDocument } from '@cms/api';
import { fileExtension, formatBytes } from '@cms/shared';
import { BottomSheet } from '@/components/BottomSheet';
import { SelectField, TextField } from '@/components/fields';
import { Button, InlineError } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { colors, font, spacing } from '@/theme';
import type { PickedFile } from './pickers';
import { baseName, toUploadParams } from './upload';

/** Choose a category (and the name, for a single file) → saved straight into the case's documents on the phone. */
interface UploadSheetProps {
  files: PickedFile[] | null;
  caseId: string;
  defaultCategoryCode?: string;
  onClose: () => void;
  onSaved?: (count: number) => void;
}

export function UploadSheet(props: UploadSheetProps) {
  if (!props.files || props.files.length === 0) return null;
  return <UploadForm key={props.files.map((f) => f.uri).join('|')} {...props} files={props.files} />;
}

function UploadForm({ files, caseId, defaultCategoryCode = 'other_documents', onClose, onSaved }: UploadSheetProps & { files: PickedFile[] }) {
  const categories = useCategories();
  const createCategory = useCreateCategory();
  const upload = useUploadDocument();
  const single = files.length === 1 ? files[0] : undefined;
  const [chosenCategory, setCategoryId] = useState<string | null>(null);
  const [name, setName] = useState(() => (single ? baseName(single.name) : ''));
  const [newCat, setNewCat] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const options = useMemo(() => (categories.data ?? []).map((c) => ({ value: c.id, label: c.name })), [categories.data]);
  const defaultCategory = categories.data?.find((c) => c.code === defaultCategoryCode) ?? categories.data?.[0];
  const categoryId = chosenCategory ?? defaultCategory?.id ?? null;

  const submit = async () => {
    if (!categoryId) return setError('Select a category');
    if (single && !name.trim()) return setError('Enter a file name');
    setBusy(true);
    setError(null);
    const failed: string[] = [];
    let saved = 0;
    for (const f of files.slice(done)) {
      try {
        await upload.mutateAsync(toUploadParams(f, { caseId, categoryId, renamed: single ? name : undefined }));
        saved++;
        setDone((d) => d + 1);
      } catch (e) {
        failed.push(`${f.name}: ${errorMessage(e)}`);
        break;
      }
    }
    setBusy(false);
    if (failed.length) {
      setError(failed.join('\n'));
      return;
    }
    onSaved?.(done + saved);
    onClose();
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
      visible
      onClose={onClose}
      title={single ? 'Add document' : `Add ${files.length} documents`}
      subtitle={totalSize > 0 ? `${formatBytes(totalSize)}${busy && !single ? ` · saving ${done + 1} of ${files.length}` : ''}` : undefined}
      scroll
      footer={
        <>
          <Button title="Cancel" variant="secondary" onPress={onClose} style={{ flex: 1 }} disabled={busy} />
          <Button title="Save" icon="checkmark" onPress={submit} loading={busy} style={{ flex: 1.6 }} />
        </>
      }
    >
      {single ? (
        <TextField label="File name" value={name} onChangeText={setName} right={<Text style={{ color: colors.textMuted }}>.{fileExtension(single.name)}</Text>} />
      ) : (
        <View style={{ marginBottom: spacing.md }}>
          {files.map((f, i) => (
            <Text key={f.uri} style={{ fontSize: font.sm, color: i < done ? colors.success : colors.text, paddingVertical: 2 }} numberOfLines={1}>
              {i < done ? '✓' : '•'} {f.name}
            </Text>
          ))}
        </View>
      )}
      <SelectField label="Category" required value={categoryId} options={options} loading={categories.isPending} onChange={setCategoryId} searchable />
      <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}>
          <TextField label="Or create a category" value={newCat} onChangeText={setNewCat} placeholder="e.g. Postmortem Report" maxLength={100} />
        </View>
        <Button title="Add" compact variant="secondary" onPress={addCategory} loading={createCategory.isPending} disabled={newCat.trim().length < 2} style={{ marginBottom: spacing.md }} />
      </View>
      <InlineError message={error ?? (createCategory.error ? errorMessage(createCategory.error) : null)} />
    </BottomSheet>
  );
}
