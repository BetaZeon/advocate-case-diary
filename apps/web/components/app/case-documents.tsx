'use client';
import { useCallback, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  FilePlus2,
  FileText,
  Image as ImageIcon,
  Loader2,
  Pencil,
  RotateCcw,
  Trash2,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { ALLOWED_UPLOAD_MIME, MAX_UPLOAD_BYTES, STORAGE_BUCKET, TRASH_RETENTION_DAYS, formatBytes, formatDateTime } from '@cms/shared';
import {
  CmsError,
  buildStoragePath,
  finalizeUploadedDocument,
  getSignedUrl,
  invalidateDocumentRelated,
  isCmsError,
  toCmsError,
  type CmsClient,
  useCategories,
  useCmsClient,
  useCreateCategory,
  useDeleteDocument,
  useDocuments,
  useRestoreDocument,
  useSignedUrl,
  useUpdateDocument,
  validateUpload,
  type CaseDocumentWithCategory,
} from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Field } from '@/components/ui/field';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, ErrorState, LoadingBlock } from './states';
import { cn } from '@/lib/utils';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/env';
import { uploadWithProgress } from '@/lib/upload-xhr';

const ACCEPT = Object.keys(ALLOWED_UPLOAD_MIME)
  .map((e) => `.${e}`)
  .join(',');

type UploadState = 'queued' | 'uploading' | 'done' | 'error';
interface UploadItem {
  key: string;
  file: File;
  state: UploadState;
  /** 0..1 bytes sent (real XHR upload progress). */
  progress?: number;
  error?: string;
}

/**
 * Validate → XHR upload straight to Storage (real progress) → register_document with safe cleanup
 * (finalizeUploadedDocument). Same storage path scheme as @cms/api uploadDocument.
 */
async function uploadFileWithProgress(
  client: CmsClient,
  p: { caseId: string; categoryId: string; file: File; onProgress: (fraction: number) => void },
): Promise<string> {
  const fileName = p.file.name.trim();
  const mimeType = validateUpload(fileName, p.file.size, p.file.type || undefined);
  const { data, error } = await client.auth.getSession();
  if (error) throw toCmsError(error);
  const session = data.session;
  if (!session) throw new CmsError('AUTH', 'You are not signed in.');
  const storagePath = buildStoragePath(session.user.id, p.caseId, fileName);
  p.onProgress(0);
  await uploadWithProgress({
    supabaseUrl: SUPABASE_URL,
    anonKey: SUPABASE_ANON_KEY,
    accessToken: session.access_token,
    bucket: STORAGE_BUCKET,
    path: storagePath,
    body: p.file,
    contentType: mimeType,
    onProgress: p.onProgress,
  });
  return finalizeUploadedDocument(client, {
    caseId: p.caseId,
    categoryId: p.categoryId,
    fileName,
    storagePath,
    mimeType,
    sizeBytes: p.file.size,
  });
}

function isPreviewable(mime: string) {
  return mime === 'application/pdf' || mime.startsWith('image/');
}

function CategoryDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated?: (id: string) => void }) {
  const [name, setName] = useState('');
  const create = useCreateCategory();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate(name, {
              onSuccess: (cat) => {
                toast.success(`Category “${cat.name}” created`);
                setName('');
                onOpenChange(false);
                onCreated?.(cat.id);
              },
              onError: (err) => toast.error(err.message),
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>New document category</DialogTitle>
            <DialogDescription>Custom categories are available for all your cases.</DialogDescription>
          </DialogHeader>
          <Field id="new-category" label="Category name" required error={create.error?.message}>
            {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending || name.trim().length < 2}>
              Create category
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function UploadPanel({ caseId }: { caseId: string }) {
  const categories = useCategories();
  const client = useCmsClient();
  const qc = useQueryClient();
  const [categoryId, setCategoryId] = useState('');
  const [items, setItems] = useState<UploadItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [catDialog, setCatDialog] = useState(false);
  const [catError, setCatError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = items.some((i) => i.state === 'uploading');

  const patch = (key: string, p: Partial<UploadItem>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...p } : i)));

  const addFiles = useCallback(
    async (files: FileList | File[]) => {
      if (!categoryId) {
        setCatError('Select a category before adding files');
        return;
      }
      setCatError(null);
      const batch: UploadItem[] = Array.from(files).map((file, i) => {
        const key = `${Date.now()}-${i}-${file.name}`;
        try {
          validateUpload(file.name, file.size, file.type || undefined);
          return { key, file, state: 'queued' as const };
        } catch (e) {
          return { key, file, state: 'error' as const, error: e instanceof Error ? e.message : 'Invalid file' };
        }
      });
      setItems((list) => [...batch, ...list.filter((i) => i.state !== 'done')]);
      let ok = 0;
      for (const item of batch.filter((b) => b.state === 'queued')) {
        patch(item.key, { state: 'uploading', progress: 0 });
        try {
          await uploadFileWithProgress(client, {
            caseId,
            categoryId,
            file: item.file,
            onProgress: (f) => patch(item.key, { progress: f }),
          });
          patch(item.key, { state: 'done', progress: 1 });
          ok++;
        } catch (e) {
          patch(item.key, { state: 'error', error: isCmsError(e) || e instanceof Error ? e.message : 'Upload failed' });
        }
      }
      if (batch.some((b) => b.state === 'queued')) await invalidateDocumentRelated(qc, caseId);
      if (ok > 0) toast.success(`${ok} file${ok > 1 ? 's' : ''} uploaded`);
    },
    [caseId, categoryId, client, qc],
  );

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Upload documents</CardTitle>
        <CardDescription>
          PDF, JPG, PNG, DOC, DOCX, XLS, XLSX · up to {formatBytes(MAX_UPLOAD_BYTES)} each · multiple files allowed
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex flex-1 flex-col gap-1.5">
            <Label htmlFor="upload-category">Category</Label>
            <NativeSelect
              id="upload-category"
              value={categoryId}
              aria-invalid={!!catError}
              onChange={(e) => {
                setCategoryId(e.target.value);
                setCatError(null);
              }}
            >
              <option value="">Select category…</option>
              {categories.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
            {catError ? (
              <p role="alert" className="text-xs font-medium text-destructive">
                {catError}
              </p>
            ) : null}
          </div>
          <Button type="button" variant="outline" onClick={() => setCatDialog(true)}>
            <FilePlus2 /> New category
          </Button>
        </div>
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            'flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-8 text-center transition-colors',
            dragging ? 'border-primary bg-primary-50' : 'border-slate-300 bg-slate-50/50',
          )}
        >
          <UploadCloud className="size-8 text-slate-400" aria-hidden />
          <p className="text-sm text-slate-700">Drag &amp; drop files here, or</p>
          <Button type="button" size="sm" onClick={() => inputRef.current?.click()} disabled={busy}>
            Choose files
          </Button>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ACCEPT}
            className="sr-only"
            aria-label="Choose files to upload"
            data-testid="file-input"
            onChange={(e) => {
              if (e.target.files?.length) void addFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
        {items.length > 0 ? (
          <ul className="flex flex-col divide-y rounded-md border text-sm" aria-label="Upload progress" aria-live="polite">
            {items.map((i) => (
              <li key={i.key} className="flex items-center gap-3 px-3 py-2">
                {i.state === 'uploading' || i.state === 'queued' ? (
                  <Loader2 className={cn('size-4 shrink-0 text-primary', i.state === 'uploading' && 'animate-spin')} aria-hidden />
                ) : i.state === 'done' ? (
                  <CheckCircle2 className="size-4 shrink-0 text-green-600" aria-hidden />
                ) : (
                  <XCircle className="size-4 shrink-0 text-red-600" aria-hidden />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{i.file.name}</p>
                  {i.state === 'uploading' ? (
                    <div
                      className="mt-1 h-1.5 w-full overflow-hidden rounded bg-slate-200"
                      role="progressbar"
                      aria-label={`Uploading ${i.file.name}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round((i.progress ?? 0) * 100)}
                    >
                      <div className="h-full bg-primary transition-[width] duration-150" style={{ width: `${Math.round((i.progress ?? 0) * 100)}%` }} />
                    </div>
                  ) : null}
                  {i.error ? <p className="text-xs text-red-700">{i.error}</p> : null}
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(i.file.size)}</span>
                <span className="w-20 shrink-0 text-right text-xs">
                  {i.state === 'uploading'
                    ? (i.progress ?? 0) >= 1
                      ? 'Saving…'
                      : `${Math.round((i.progress ?? 0) * 100)}%`
                    : { queued: 'Queued', done: 'Uploaded', error: 'Failed' }[i.state]}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
      <CategoryDialog open={catDialog} onOpenChange={setCatDialog} onCreated={setCategoryId} />
    </Card>
  );
}

function PreviewDialog({ doc, onOpenChange }: { doc: CaseDocumentWithCategory | null; onOpenChange: (o: boolean) => void }) {
  const url = useSignedUrl(doc && isPreviewable(doc.mime_type) ? doc.storage_path : null, 300);
  return (
    <Dialog open={!!doc} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle className="truncate">{doc?.file_name}</DialogTitle>
          <DialogDescription>
            {doc?.category?.name} · {doc ? formatBytes(doc.size_bytes) : ''}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-64">
          {url.isLoading ? <LoadingBlock rows={4} /> : null}
          {url.isError ? <ErrorState error={url.error} onRetry={() => void url.refetch()} /> : null}
          {url.data && doc?.mime_type === 'application/pdf' ? (
            <iframe src={url.data} title={`Preview of ${doc.file_name}`} className="h-[70vh] w-full rounded border" />
          ) : null}
          {url.data && doc?.mime_type.startsWith('image/') ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url.data} alt={doc.file_name} className="mx-auto max-h-[70vh] rounded border object-contain" />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditDialog({ doc, caseId, onOpenChange }: { doc: CaseDocumentWithCategory | null; caseId: string; onOpenChange: (o: boolean) => void }) {
  const categories = useCategories();
  const update = useUpdateDocument();
  const [name, setName] = useState('');
  const [cat, setCat] = useState('');
  const [lastId, setLastId] = useState<string | null>(null);
  if (doc && doc.id !== lastId) {
    setLastId(doc.id);
    setName(doc.file_name);
    setCat(doc.category_id);
  }
  return (
    <Dialog open={!!doc} onOpenChange={(o) => { if (!o) setLastId(null); onOpenChange(o); }}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!doc) return;
            update.mutate(
              {
                documentId: doc.id,
                caseId,
                fileName: name.trim() !== doc.file_name ? name.trim() : undefined,
                categoryId: cat !== doc.category_id ? cat : undefined,
              },
              {
                onSuccess: () => {
                  toast.success('Document updated');
                  setLastId(null);
                  onOpenChange(false);
                },
                onError: (err) => toast.error(err.message),
              },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>Edit document</DialogTitle>
            <DialogDescription>Rename the file or move it to another category.</DialogDescription>
          </DialogHeader>
          <Field id="doc-name" label="File name" required>
            {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={255} />}
          </Field>
          <Field id="doc-category" label="Category" required>
            {(p) => (
              <NativeSelect {...p} value={cat} onChange={(e) => setCat(e.target.value)}>
                {categories.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={update.isPending || !name.trim()}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CaseDocuments({ caseId }: { caseId: string }) {
  const client = useCmsClient();
  const docs = useDocuments(caseId);
  const trash = useDocuments(caseId, { onlyDeleted: true });
  const categories = useCategories();
  const del = useDeleteDocument();
  const restore = useRestoreDocument();
  const [filter, setFilter] = useState('');
  const [preview, setPreview] = useState<CaseDocumentWithCategory | null>(null);
  const [editing, setEditing] = useState<CaseDocumentWithCategory | null>(null);

  const rows = useMemo(() => (docs.data ?? []).filter((d) => !filter || d.category_id === filter), [docs.data, filter]);

  const download = async (d: CaseDocumentWithCategory) => {
    try {
      const url = await getSignedUrl(client, d.storage_path, 60, { download: d.file_name });
      const a = document.createElement('a');
      a.href = url;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Download failed');
    }
  };

  const doRestore = (d: CaseDocumentWithCategory) =>
    restore.mutate({ documentId: d.id, caseId }, { onSuccess: () => toast.success(`Restored “${d.file_name}”`), onError: (e) => toast.error(e.message) });

  const doDelete = (d: CaseDocumentWithCategory) =>
    del.mutate(
      { documentId: d.id, caseId },
      {
        onSuccess: () =>
          toast.success(`Moved “${d.file_name}” to Trash`, {
            action: { label: 'Undo', onClick: () => doRestore(d) },
          }),
        onError: (e) => toast.error(e.message),
      },
    );

  return (
    <div className="flex flex-col gap-4">
      <UploadPanel caseId={caseId} />
      <Card>
        <CardHeader className="flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle>Documents {docs.data ? <span className="text-muted-foreground">({docs.data.length})</span> : null}</CardTitle>
          <div className="flex items-center gap-2">
            <Label htmlFor="doc-filter" className="whitespace-nowrap">
              Category
            </Label>
            <NativeSelect id="doc-filter" value={filter} onChange={(e) => setFilter(e.target.value)} className="w-56">
              <option value="">All categories</option>
              {categories.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {docs.isLoading ? (
            <LoadingBlock rows={3} />
          ) : docs.isError ? (
            <ErrorState error={docs.error} onRetry={() => void docs.refetch()} />
          ) : rows.length === 0 ? (
            <EmptyState title={filter ? 'No documents in this category' : 'No documents uploaded yet'} />
          ) : (
            <Table aria-label="Documents">
              <TableHeader>
                <TableRow>
                  <TableHead>File</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Size</TableHead>
                  <TableHead>Uploaded</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((d) => (
                  <TableRow key={d.id} data-doc-name={d.file_name}>
                    <TableCell>
                      <span className="flex items-center gap-2">
                        {d.mime_type.startsWith('image/') ? <ImageIcon className="size-4 text-slate-400" aria-hidden /> : <FileText className="size-4 text-slate-400" aria-hidden />}
                        <span className="max-w-72 truncate font-medium">{d.file_name}</span>
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary">{d.category?.name ?? '—'}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatBytes(d.size_bytes)}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{formatDateTime(d.uploaded_at)}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        {isPreviewable(d.mime_type) ? (
                          <Button size="icon" variant="ghost" className="size-8" onClick={() => setPreview(d)} aria-label={`Preview ${d.file_name}`}>
                            <Eye />
                          </Button>
                        ) : null}
                        <Button size="icon" variant="ghost" className="size-8" onClick={() => void download(d)} aria-label={`Download ${d.file_name}`}>
                          <Download />
                        </Button>
                        <Button size="icon" variant="ghost" className="size-8" onClick={() => setEditing(d)} aria-label={`Edit ${d.file_name}`}>
                          <Pencil />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-8 text-red-700 hover:bg-red-50"
                          onClick={() => doDelete(d)}
                          disabled={del.isPending}
                          aria-label={`Delete ${d.file_name}`}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Trash2 className="size-4" aria-hidden /> Trash
          </CardTitle>
          <CardDescription>Deleted documents are kept for {TRASH_RETENTION_DAYS} days and can be restored.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {trash.isLoading ? (
            <LoadingBlock rows={2} />
          ) : trash.isError ? (
            <ErrorState error={trash.error} onRetry={() => void trash.refetch()} />
          ) : (trash.data ?? []).length === 0 ? (
            <p className="px-4 pb-4 text-sm text-muted-foreground">Trash is empty.</p>
          ) : (
            <ul className="divide-y border-t" aria-label="Deleted documents">
              {trash.data?.map((d) => (
                <li key={d.id} className="flex items-center gap-3 px-4 py-2 text-sm" data-trash-name={d.file_name}>
                  <span className="min-w-0 flex-1 truncate">{d.file_name}</span>
                  <span className="hidden text-xs text-muted-foreground sm:inline">Deleted {formatDateTime(d.deleted_at)}</span>
                  <Button size="sm" variant="outline" onClick={() => doRestore(d)} disabled={restore.isPending} aria-label={`Restore ${d.file_name}`}>
                    <RotateCcw /> Restore
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <PreviewDialog doc={preview} onOpenChange={(o) => !o && setPreview(null)} />
      <EditDialog doc={editing} caseId={caseId} onOpenChange={(o) => !o && setEditing(null)} />
    </div>
  );
}
