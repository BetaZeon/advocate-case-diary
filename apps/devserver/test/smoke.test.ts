/**
 * End-to-end smoke test: boots the real devserver (engine on node:sqlite, seeded demo data) on a random port with a
 * fixed pairing code, then exercises every PHONE_HTTP route over real HTTP.
 * Set SMOKE_KEEP=1 to keep the generated report files in the data dir (for manual inspection).
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { startDevServer, type DevServer } from '../src/app';

const CODE = '123456';
let srv: DevServer;
let base = '';
let token = '';
const outDir = process.env.SMOKE_OUT_DIR ?? mkdtempSync(join(tmpdir(), 'devserver-out-'));

async function api(path: string, init: RequestInit & { json?: unknown } = {}) {
  const headers = new Headers(init.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (init.json !== undefined) headers.set('content-type', 'application/json');
  return fetch(base + path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}
async function call<T = any>(method: string, args: unknown = {}): Promise<T> {
  const r = await api(`/api/call/${method}`, { method: 'POST', json: args });
  const b = (await r.json()) as any;
  assert.equal(r.status, 200, `${method}: ${JSON.stringify(b)}`);
  return b.data as T;
}

before(async () => {
  const staticDir = mkdtempSync(join(tmpdir(), 'devserver-static-'));
  writeFileSync(join(staticDir, 'index.html'), '<!doctype html><title>portal</title>');
  writeFileSync(join(staticDir, '_headers.json'), JSON.stringify({ '/': { 'Content-Security-Policy': "default-src 'self'" } }));
  srv = await startDevServer({
    dataDir: mkdtempSync(join(tmpdir(), 'devserver-data-')),
    staticDir,
    port: 0,
    host: '127.0.0.1',
    fresh: true,
    pairingCode: CODE,
    devCorsOrigin: 'http://localhost:3000',
    log: () => undefined,
  });
  base = `http://127.0.0.1:${srv.port}`;
});
after(async () => {
  await srv?.close();
});

describe('devserver smoke', () => {
  it('serves the portal and health', async () => {
    const home = await fetch(base + '/');
    assert.equal(home.status, 200);
    assert.equal(home.headers.get('content-security-policy'), "default-src 'self'");
    const h = await fetch(base + '/api/health');
    assert.equal(h.status, 200);
    const body = (await h.json()) as any;
    assert.equal(body.data.app, 'case-diary');
    assert.equal(h.headers.get('cache-control'), 'no-store');
    assert.equal(h.headers.get('x-frame-options'), 'DENY');
  });

  it('rejects foreign hosts (421)', async () => {
    const { request } = await import('node:http');
    const status = await new Promise<number>((resolve, reject) => {
      const r = request({ host: '127.0.0.1', port: srv.port, path: '/api/health', headers: { host: 'evil.example' } }, (res) => {
        res.resume();
        resolve(res.statusCode!);
      });
      r.on('error', reject);
      r.end();
    });
    assert.equal(status, 421);
  });

  it('pairs with the fixed code', async () => {
    const bad = await api('/api/pair', { method: 'POST', json: { code: '000000' } });
    assert.equal(bad.status, 401);
    const r = await api('/api/pair', { method: 'POST', json: { code: CODE, device_name: 'Smoke test' } });
    assert.equal(r.status, 200);
    token = ((await r.json()) as any).data.token;
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    const s = await api('/api/session');
    assert.equal(((await s.json()) as any).data.device.name, 'Smoke test');
  });

  it('CORS preflight for the dev origin', async () => {
    const r = await fetch(base + '/api/call/get_dashboard', {
      method: 'OPTIONS',
      headers: { origin: 'http://localhost:3000', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' },
    });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), 'http://localhost:3000');
  });

  it('get_dashboard and a non-whitelisted method', async () => {
    const d = await call('get_dashboard');
    assert.ok(d && typeof d === 'object');
    const r = await api('/api/call/runDailyJobs', { method: 'POST', json: {} });
    assert.equal(r.status, 404);
  });

  let documentId = '';
  const fileBytes = new TextEncoder().encode('%PDF-1.4\n% smoke test upload\n');

  it('uploads a file', async () => {
    const page = await call('list_queue', { queue: 'all', page_size: 1 });
    const caseId = page.rows[0].id as string;
    const cats = await call<any[]>('list_categories');
    const cat = cats.find((c) => c.code === 'other_documents') ?? cats[0];
    const q = new URLSearchParams({ case_id: caseId, category_id: cat.id, file_name: 'स्मोक test.pdf', mime_type: 'application/pdf' });
    const r = await api(`/api/upload?${q}`, { method: 'POST', body: fileBytes, headers: { 'content-type': 'application/octet-stream' } });
    const b = (await r.json()) as any;
    assert.equal(r.status, 200, JSON.stringify(b));
    documentId = b.data.document_id;
    assert.equal(b.data.size_bytes, fileBytes.length);
  });

  it('rejects an upload over 25 MB with 413', async () => {
    const big = new Uint8Array(25 * 1024 * 1024 + 10);
    const r = await api('/api/upload?case_id=x&category_id=y&file_name=big.pdf', { method: 'POST', body: big });
    assert.equal(r.status, 413);
    // chunked (no Content-Length): the spooler stops at 25 MB + 1
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent++ >= 26) c.close();
        else c.enqueue(chunk);
      },
    });
    const r2 = await api('/api/upload?case_id=x&category_id=y&file_name=big.pdf', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
    assert.equal(r2.status, 413);
  });

  it('downloads it via a ticket', async () => {
    const t = await api('/api/files/ticket', { method: 'POST', json: { document_id: documentId } });
    const url = ((await t.json()) as any).data.url as string;
    const saved = token;
    token = ''; // ticket URLs need no auth header
    try {
      const f = await api(url);
      assert.equal(f.status, 200);
      assert.equal(f.headers.get('content-type'), 'application/pdf');
      assert.match(f.headers.get('content-disposition') ?? '', /^inline; .*filename\*=UTF-8''%E0%A4%B8/);
      assert.deepEqual(new Uint8Array(await f.arrayBuffer()), fileBytes);
    } finally {
      token = saved;
    }
  });

  it('exports xlsx (opens in exceljs)', async () => {
    const r = await api('/api/reports/export', { method: 'POST', json: { report: 'total_cases', format: 'xlsx' } });
    assert.equal(r.status, 200, await r.clone().text());
    assert.equal(r.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.match(r.headers.get('content-disposition') ?? '', /^attachment; filename="total_cases_\d{4}-\d{2}-\d{2}\.xlsx"/);
    const buf = Buffer.from(await r.arrayBuffer());
    writeFileSync(join(outDir, 'total_cases.xlsx'), buf);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    assert.equal(ws.getCell('A1').value, 'Total Cases');
    assert.ok(ws.rowCount > 5, `rows: ${ws.rowCount}`);
  });

  it('exports pdf (Playwright)', { timeout: 120_000 }, async () => {
    const r = await api('/api/reports/export', { method: 'POST', json: { report: 'total_cases', format: 'pdf' } });
    assert.equal(r.status, 200, await r.clone().text());
    assert.equal(r.headers.get('content-type'), 'application/pdf');
    const buf = Buffer.from(await r.arrayBuffer());
    assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
    writeFileSync(join(outDir, 'total_cases.pdf'), buf);
  });

  it('long-polls changes', async () => {
    const v0 = ((await (await api('/api/changes?since=-1&wait=0')).json()) as any).data.version as number;
    const t0 = Date.now();
    const pending = api(`/api/changes?since=${v0}&wait=10`).then(async (r) => ((await r.json()) as any).data.version as number);
    await new Promise((r) => setTimeout(r, 200));
    await call('mark_all_notifications_read');
    await call('update_profile', { full_name: 'Adv. Smoke Test' });
    const v1 = await pending;
    assert.ok(v1 > v0, `${v1} > ${v0}`);
    assert.ok(Date.now() - t0 < 5000);
    const idle = Date.now();
    const v2 = ((await (await api(`/api/changes?since=${v1 + 1000}&wait=1`)).json()) as any).data.version;
    assert.ok(Date.now() - idle >= 900);
    assert.ok(v2 >= v1);
  });

  it('remember this laptop: lock → 401 LOCKED → wrong PIN → unlock with CMS_DEV_PIN', async () => {
    const saved = token;
    const p = await api('/api/pair', { method: 'POST', json: { code: CODE, remember: true } });
    assert.equal(p.status, 200);
    const pd = ((await p.json()) as any).data;
    assert.ok(pd.trusted_until, 'trusted_until set');
    token = pd.token;
    assert.deepEqual(((await (await api('/api/lock', { method: 'POST', json: {} })).json()) as any).data, { locked: true });
    const locked = await api('/api/session');
    assert.equal(locked.status, 401);
    assert.equal(((await locked.json()) as any).error.detail, 'LOCKED');
    const wrong = await api('/api/unlock', { method: 'POST', json: { pin: '0000' } });
    assert.equal(wrong.status, 401);
    assert.match(((await wrong.json()) as any).error.message, /Wrong PIN/);
    const ok = await api('/api/unlock', { method: 'POST', json: { pin: process.env.CMS_DEV_PIN ?? '2580' } });
    assert.equal(ok.status, 200);
    assert.equal((await api('/api/session')).status, 200);
    assert.equal((await api('/api/logout', { method: 'POST' })).status, 200);
    token = saved;
  });

  it('logout revokes the token', async () => {
    assert.equal((await api('/api/logout', { method: 'POST' })).status, 200);
    assert.equal((await api('/api/session')).status, 401);
  });
});
