import { createDriveClient, DRIVE_API, DRIVE_UPLOAD_API, qString, type DriveTransport, type HttpResponseLike } from '../drive';

type Call = { url: string; method: string; headers: Record<string, string>; body?: string };

function res(status: number, body: unknown = {}, headers: Record<string, string> = {}): HttpResponseLike {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { status, headers: { get: (n) => h[n.toLowerCase()] ?? null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
}

function setup(responses: HttpResponseLike[], uploads: { status: number; body: string }[] = []) {
  const calls: Call[] = [];
  const uploadCalls: { url: string; fileUri: string; headers: Record<string, string> }[] = [];
  const downloads: { url: string; dest: string; headers: Record<string, string> }[] = [];
  const sleeps: number[] = [];
  let tokenN = 0;
  const invalidated: string[] = [];
  const transport: DriveTransport = {
    fetch: jest.fn(async (url, init) => {
      calls.push({ url, ...init });
      const r = responses.shift();
      if (!r) throw new Error(`unexpected request ${init.method} ${url}`);
      return r;
    }),
    uploadFile: jest.fn(async (url, fileUri, init) => {
      uploadCalls.push({ url, fileUri, headers: init.headers });
      return uploads.shift() ?? { status: 500, body: '' };
    }),
    downloadFile: jest.fn(async (url, dest, init) => {
      downloads.push({ url, dest, headers: init.headers });
    }),
    sleep: async (ms) => void sleeps.push(ms),
  };
  const client = createDriveClient({
    transport,
    tokens: { getAccessToken: async () => `tok${++tokenN}`, invalidate: async (t) => void invalidated.push(t) },
  });
  return { client, calls, uploadCalls, downloads, sleeps, invalidated };
}

const query = (url: string) => Object.fromEntries(new URL(url).searchParams.entries());

describe('drive client', () => {
  it('escapes query strings', () => {
    expect(qString("it's a \\ test")).toBe("'it\\'s a \\\\ test'");
  });

  it('lists with pagination, fields and auth header', async () => {
    const t = setup([res(200, { files: [{ id: '1', name: 'a' }], nextPageToken: 'P2' }), res(200, { files: [{ id: '2', name: 'b' }] })]);
    const files = await t.client.listChildren('FOLDER');
    expect(files.map((f) => f.id)).toEqual(['1', '2']);
    expect(t.calls).toHaveLength(2);
    expect(t.calls[0]!.method).toBe('GET');
    expect(t.calls[0]!.headers.Authorization).toBe('Bearer tok1');
    const q0 = query(t.calls[0]!.url);
    expect(t.calls[0]!.url.startsWith(`${DRIVE_API}/files?`)).toBe(true);
    expect(q0.q).toBe("'FOLDER' in parents and trashed = false");
    expect(q0.fields).toBe('nextPageToken,files(id,name,size,mimeType,createdTime,appProperties)');
    expect(q0.pageSize).toBe('1000');
    expect(query(t.calls[1]!.url).pageToken).toBe('P2');
  });

  it('ensureFolder finds the app folder by appProperties, or creates it', async () => {
    const t = setup([res(200, { files: [] }), res(200, { id: 'NEW', name: 'Case Diary Backup' })]);
    expect(await t.client.ensureFolder('Case Diary Backup', 'root')).toBe('NEW');
    const q = query(t.calls[0]!.url).q!;
    expect(q).toContain("mimeType = 'application/vnd.google-apps.folder'");
    expect(q).toContain("appProperties has { key='cdRole' and value='root' }");
    expect(q).toContain("'root' in parents");
    expect(t.calls[1]!.method).toBe('POST');
    expect(JSON.parse(t.calls[1]!.body!)).toEqual({ name: 'Case Diary Backup', mimeType: 'application/vnd.google-apps.folder', appProperties: { cdRole: 'root' } });

    const t2 = setup([res(200, { files: [{ id: 'B', createdTime: '2026-02-01' }, { id: 'A', createdTime: '2026-01-01' }] })]);
    expect(await t2.client.ensureFolder('documents', 'documents', 'ROOT')).toBe('A');
    expect(query(t2.calls[0]!.url).q).toContain("'ROOT' in parents");
  });

  it('uploads with a resumable session, streaming the file with PUT', async () => {
    const t = setup(
      [res(200, '', { Location: 'https://upload.example/session-1' })],
      [{ status: 200, body: JSON.stringify({ id: 'F1', name: 'x.pdf', size: '1234' }) }],
    );
    const f = await t.client.uploadFile({
      name: 'x.pdf',
      parentId: 'DOCS',
      fileUri: 'file:///data/x.pdf',
      size: 1234,
      mimeType: 'application/pdf',
      appProperties: { cdRole: 'doc', k0: 'c/x.pdf' },
    });
    expect(f.id).toBe('F1');
    const init = t.calls[0]!;
    expect(init.method).toBe('POST');
    expect(init.url.startsWith(`${DRIVE_UPLOAD_API}/files?uploadType=resumable`)).toBe(true);
    expect(init.headers['X-Upload-Content-Type']).toBe('application/pdf');
    expect(init.headers['X-Upload-Content-Length']).toBe('1234');
    expect(JSON.parse(init.body!)).toEqual({ name: 'x.pdf', parents: ['DOCS'], mimeType: 'application/pdf', appProperties: { cdRole: 'doc', k0: 'c/x.pdf' } });
    expect(t.uploadCalls).toEqual([{ url: 'https://upload.example/session-1', fileUri: 'file:///data/x.pdf', headers: expect.objectContaining({ 'Content-Type': 'application/pdf' }) }]);
  });

  it('rejects an upload whose stored size does not match', async () => {
    const t = setup([res(200, '', { location: 'https://s' })], [{ status: 200, body: JSON.stringify({ id: 'F', name: 'x', size: '10' }) }]);
    await expect(t.client.uploadFile({ name: 'x', parentId: 'p', fileUri: 'file:///x', size: 11, mimeType: 'a/b' }).catch((e) => Promise.reject(e))).rejects.toThrow(/incomplete/);
  });

  it('refreshes the token once on 401', async () => {
    const t = setup([res(401, { error: { message: 'Invalid Credentials' } }), res(200, { files: [] })]);
    await t.client.listChildren('F');
    expect(t.invalidated).toEqual(['tok1']);
    expect(t.calls[1]!.headers.Authorization).toBe('Bearer tok2');
  });

  it('gives up after a second 401 with a sign-in message', async () => {
    const t = setup([res(401), res(401)]);
    await expect(t.client.listChildren('F')).rejects.toThrow(/sign-in expired/);
  });

  it('retries 429/5xx with backoff, not 404', async () => {
    const t = setup([res(503), res(429), res(200, { files: [{ id: 'ok' }] })]);
    expect((await t.client.listChildren('F'))[0]!.id).toBe('ok');
    expect(t.sleeps).toEqual([1000, 2000]);

    const t2 = setup([res(404, { error: { message: 'nope' } })]);
    await expect(t2.client.downloadText('X')).rejects.toMatchObject({ status: 404 });
    expect(t2.sleeps).toEqual([]);
  });

  it('reports a full Drive clearly', async () => {
    const t = setup([res(403, { error: { message: 'quota', errors: [{ reason: 'storageQuotaExceeded' }] } })]);
    await expect(t.client.ensureFolder('x', 'root')).rejects.toThrow(/Google Drive is full/);
  });

  it('deleteFile ignores 404; downloadFile uses alt=media with auth', async () => {
    const t = setup([res(404), res(204, '')]);
    await t.client.deleteFile('gone');
    await t.client.deleteFile('id/1');
    expect(t.calls.map((c) => `${c.method} ${c.url}`)).toEqual([`DELETE ${DRIVE_API}/files/gone`, `DELETE ${DRIVE_API}/files/id%2F1`]);
    await t.client.downloadFile('F9', 'file:///dest');
    expect(t.downloads).toEqual([{ url: `${DRIVE_API}/files/F9?alt=media`, dest: 'file:///dest', headers: { Authorization: 'Bearer tok3' } }]);
  });
});
