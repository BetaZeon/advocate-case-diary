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
  /** Sheet title; defaults to "Choose category and save". */
  title?: string;
  onClose: () => void;
  onSaved?: (count: number) => void;
}

export function UploadSheet(props: UploadSheetProps) {
  if (!props.files || props.files.length === 0) return null;
  return <UploadForm key={props.files.map((f) => f.uri).join('|')} {...props} files={props.files} />;
}

function UploadForm({ files, caseId, defaultCategoryCode = 'other_documents', title, onClose, onSaved }: UploadSheetProps & { files: PickedFile[] }) {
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
    if (!categoryId) return setError('Please choose a category.');
    if (single && !name.trim()) return setError('Please type a name for the document.');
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
      title={title ?? 'Choose category and save'}
      subtitle={`${single ? '1 document' : `${files.length} documents`}${totalSize > 0 ? ` · ${formatBytes(totalSize)}` : ''}${busy && !single ? ` · saving ${done + 1} of ${files.length}` : ''}`}
      scroll
      footer={
        <View style={{ flex: 1, gap: spacing.md }}>
          <Button title={single ? 'Save document' : `Save ${files.length} documents`} icon="checkmark" onPress={submit} loading={busy} fullWidth />
          <Button title="Cancel" variant="secondary" onPress={onClose} disabled={busy} fullWidth />
        </View>
      }
    >
      {single ? (
        <TextField label="Document name" value={name} onChangeText={setName} right={<Text style={{ color: colors.textMuted }}>.{fileExtension(single.name)}</Text>} />
      ) : (
        <View style={{ marginBottom: spacing.md }}>
          {files.map((f, i) => (
            <Text key={f.uri} style={{ fontSize: font.body, color: i < done ? colors.success : colors.text, paddingVertical: spacing.xs }} numberOfLines={2}>
              {i < done ? '✓ Saved:' : '•'} {f.name}
            </Text>
          ))}
        </View>
      )}
      <SelectField label="Category" required value={categoryId} options={options} loading={categories.isPending} onChange={setCategoryId} searchable />
      <TextField label="Category not in the list? Type a new one" value={newCat} onChangeText={setNewCat} placeholder="e.g. Postmortem Report" maxLength={100} />
      <Button
        title="Add this category"
        icon="add"
        compact
        variant="secondary"
        onPress={addCategory}
        loading={createCategory.isPending}
        disabled={newCat.trim().length < 2}
        style={{ marginBottom: spacing.md }}
      />
      <InlineError message={error ?? (createCategory.error ? errorMessage(createCategory.error) : null)} />
    </BottomSheet>
  );
}
