import { describe, expect, it } from 'vitest';
import { storageObjectUrl, uploadWithProgress, type XhrLike } from '../upload-xhr';

class FakeXhr implements XhrLike {
  method = '';
  url = '';
  headers: Record<string, string> = {};
  sent: unknown = null;
  upload: XhrLike['upload'] = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  status = 0;
  responseText = '';
  constructor(private readonly script: (x: FakeXhr) => void) {}
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name.toLowerCase()] = value;
  }
  send(body: unknown) {
    this.sent = body;
    queueMicrotask(() => this.script(this));
  }
  abort() {
    this.onabort?.();
  }
}

const base = {
  supabaseUrl: 'http://127.0.0.1:54321/',
  anonKey: 'anon',
  accessToken: 'jwt',
  bucket: 'case-documents',
  path: 'u1/c1/abc-FIR_copy.pdf',
  body: new Blob([new Uint8Array(100)]),
  contentType: 'application/pdf',
};

describe('uploadWithProgress', () => {
  it('POSTs to the storage object endpoint with auth headers and reports real progress', async () => {
    let xhr!: FakeXhr;
    const progress: number[] = [];
    await uploadWithProgress({
      ...base,
      onProgress: (f) => progress.push(f),
      createXhr: () =>
        (xhr = new FakeXhr((x) => {
          x.upload.onprogress?.({ lengthComputable: true, loaded: 25, total: 100 });
          x.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 });
          x.status = 200;
          x.onload?.();
        })),
    });
    expect(xhr.method).toBe('POST');
    expect(xhr.url).toBe('http://127.0.0.1:54321/storage/v1/object/case-documents/u1/c1/abc-FIR_copy.pdf');
    expect(xhr.headers).toMatchObject({ authorization: 'Bearer jwt', apikey: 'anon', 'x-upsert': 'false', 'content-type': 'application/pdf' });
    expect(xhr.sent).toBe(base.body);
    expect(progress).toEqual([0.25, 1, 1]);
  });

  it('maps HTTP errors to STORAGE / AUTH and connection failures to NETWORK', async () => {
    const run = (script: (x: FakeXhr) => void) => uploadWithProgress({ ...base, createXhr: () => new FakeXhr(script) });
    await expect(
      run((x) => {
        x.status = 400;
        x.responseText = JSON.stringify({ message: 'The resource already exists' });
        x.onload?.();
      }),
    ).rejects.toMatchObject({ code: 'STORAGE', detail: 'HTTP 400: The resource already exists' });
    await expect(
      run((x) => {
        x.status = 403;
        x.onload?.();
      }),
    ).rejects.toMatchObject({ code: 'AUTH' });
    await expect(run((x) => x.onerror?.())).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('encodes path segments', () => {
    expect(storageObjectUrl('https://x.supabase.co', 'case-documents', 'a/b/c d#.pdf')).toBe(
      'https://x.supabase.co/storage/v1/object/case-documents/a/b/c%20d%23.pdf',
    );
  });
});
