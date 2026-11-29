import { describe, expect, it } from 'vitest';
import { prepareBatch, runUploads, type UploadItem } from '../upload-queue';

const f = (name: string, size = 10, type = 'application/pdf') => ({ name, size, type });

describe('upload queue', () => {
  it('validates every file up front', () => {
    const items = prepareBatch([f('a.pdf'), f('notes.txt', 5, 'text/plain')], (file) => {
      if (file.name.endsWith('.txt')) throw new Error('File type not allowed');
    }, 'k');
    expect(items.map((i) => [i.key, i.state, i.error])).toEqual([
      ['k-0-a.pdf', 'queued', undefined],
      ['k-1-notes.txt', 'error', 'File type not allowed'],
    ]);
  });

  it('uploads queued items one at a time with progress, continuing after a failure', async () => {
    const items: UploadItem<ReturnType<typeof f>>[] = prepareBatch([f('a.pdf'), f('b.pdf'), f('c.pdf')], () => undefined, 'k');
    const log: string[] = [];
    let active = 0;
    const ok = await runUploads(
      items,
      async (file, onProgress) => {
        active++;
        expect(active).toBe(1);
        onProgress(0.5);
        onProgress(2);
        await Promise.resolve();
        active--;
        if (file.name === 'b.pdf') throw new Error('Cannot reach your phone.');
      },
      (key, p) => log.push(`${key.split('-')[2]}:${p.state ?? ''}:${p.progress ?? ''}${p.error ? `:${p.error}` : ''}`),
    );
    expect(ok).toBe(2);
    expect(log).toEqual([
      'a.pdf:uploading:0', 'a.pdf::0.5', 'a.pdf::1', 'a.pdf:done:1',
      'b.pdf:uploading:0', 'b.pdf::0.5', 'b.pdf::1', 'b.pdf:error::Cannot reach your phone.',
      'c.pdf:uploading:0', 'c.pdf::0.5', 'c.pdf::1', 'c.pdf:done:1',
    ]);
  });

  it('skips items that failed validation', async () => {
    const items = prepareBatch([f('x.exe')], () => {
      throw new Error('nope');
    });
    let calls = 0;
    expect(await runUploads(items, async () => void calls++, () => undefined)).toBe(0);
    expect(calls).toBe(0);
  });
});
