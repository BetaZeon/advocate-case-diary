/** Router + pairing + reports against the real engine (node:sqlite, filesystem store, seeded demo data). */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createEngine, seedDemo, type Engine } from '../../index';
import { createNodeFileStore, nodePlatform, openNodeDatabase } from '../../drivers/node';
import { createPairingStore } from '../../pairing/store';
import { createHttpHandler, type HttpHandler } from '../handler';
import type { HttpRequest, HttpResponse } from '../types';
import { rng } from './helpers';

let engine: Engine;
let handler: HttpHandler;
let token = '';
let dir = '';

function req(method: string, path: string, init: Partial<HttpRequest> & { body?: unknown } = {}): HttpRequest {
  return {
    method,
    path,
    query: init.query ?? {},
    headers: { host: 'localhost:8787', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(init.headers ?? {}) },
    remoteAddress: '127.0.0.1',
    bodyText: init.body === undefined ? init.bodyText : JSON.stringify(init.body),
    bodyFilePath: init.bodyFilePath,
  };
}
const data = (r: HttpResponse) => JSON.parse(r.bodyText!).data;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'engine-http-'));
  const db = openNodeDatabase(join(dir, 'cms.sqlite'));
  engine = createEngine({ db, files: createNodeFileStore(join(dir, 'files')), closeDb: () => db.close() });
  await seedDemo(engine);
  const pairing = createPairingStore(db, { randomBytes: rng, fixedCode: '654321' });
  handler = createHttpHandler({ engine, platform: nodePlatform(join(dir, 'tmp')), pairing, appVersion: 't', randomBytes: rng });
  const r = await handler.handle(req('POST', '/api/pair', { body: { code: '654321' } }));
  expect(r.status).toBe(200);
  token = data(r).token;
}, 60_000);

describe('http + real engine', () => {
  it('every whitelisted read method answers', async () => {
    for (const m of ['get_dashboard', 'list_companies', 'list_categories', 'list_notifications', 'unread_notification_count', 'get_settings', 'get_profile', 'get_change_version']) {
      const r = await handler.handle(req('POST', `/api/call/${m}`, { body: {} }));
      expect(r.status, `${m}: ${r.bodyText}`).toBe(200);
    }
    const q = await handler.handle(req('POST', '/api/call/list_queue', { body: { queue: 'all', page_size: 5 } }));
    expect(data(q).rows).toHaveLength(5);
  });

  it('engine errors map to HTTP statuses', async () => {
    const nf = await handler.handle(req('POST', '/api/call/get_case', { body: { id: '00000000-0000-4000-8000-00000000dead' } }));
    expect(nf.status).toBe(404);
    expect(JSON.parse(nf.bodyText!).error.code).toBe('NOT_FOUND');
    const companies = data(await handler.handle(req('POST', '/api/call/list_companies', { body: {} })));
    const dup = await handler.handle(req('POST', '/api/call/create_company', { body: { input: { name: companies[0].name.toUpperCase() } } }));
    expect([400, 409]).toContain(dup.status);
  });

  it('upload (move) → ticket → file', async () => {
    const c = data(await handler.handle(req('POST', '/api/call/list_queue', { body: { queue: 'all', page_size: 1 } }))).rows[0];
    const cat = data(await handler.handle(req('POST', '/api/call/list_categories', { body: {} })))[0];
    const src = join(dir, 'upload.bin');
    writeFileSync(src, '%PDF-1.4 hello');
    const up = await handler.handle(
      req('POST', '/api/upload', { bodyFilePath: src, query: { case_id: c.id, category_id: cat.id, file_name: 'hello.pdf', mime_type: 'application/pdf' } }),
    );
    expect(up.status, up.bodyText).toBe(200);
    expect(existsSync(src)).toBe(false); // moved
    const t = await handler.handle(req('POST', '/api/files/ticket', { body: { document_id: data(up).document_id } }));
    const saved = token;
    token = '';
    const f = await handler.handle(req('GET', data(t).url));
    token = saved;
    expect(f.status).toBe(200);
    expect(readFileSync(f.bodyFilePath!, 'utf8')).toBe('%PDF-1.4 hello');
  });

  it('exports xlsx through engine.exportReport → renderReportFile', async () => {
    const r = await handler.handle(req('POST', '/api/reports/export', { body: { report: 'vakalatnama_pending', format: 'xlsx' } }));
    expect(r.status, r.bodyText).toBe(200);
    expect(r.deleteFileAfter).toBe(true);
    expect(r.headers['Content-Disposition']).toMatch(/filename="vakalatnama_pending_\d{4}-\d{2}-\d{2}\.xlsx"/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(readFileSync(r.bodyFilePath!) as unknown as ArrayBuffer);
    expect(wb.worksheets[0]!.getCell('A1').value).toBe('Vakalatnama Pending');
    expect(wb.worksheets[0]!.getRow(4).cellCount).toBeGreaterThan(2);
  });

  it('pdf without htmlToPdf → 500 with the engine message', async () => {
    const r = await handler.handle(req('POST', '/api/reports/export', { body: { report: 'ageing', format: 'pdf' } }));
    expect(r.status).toBe(500);
    expect(JSON.parse(r.bodyText!).error.message).toBe('PDF export is not available on this device');
  });

  it('long-poll wakes on a write', async () => {
    const v0 = data(await handler.handle(req('GET', '/api/changes', { query: { wait: '0' } }))).version as number;
    const p = handler.handle(req('GET', '/api/changes', { query: { since: String(v0), wait: '5' } }));
    await new Promise((r) => setTimeout(r, 30));
    const w = await handler.handle(req('POST', '/api/call/update_profile', { body: { full_name: 'Adv. Integration' } }));
    expect(w.status, w.bodyText).toBe(200);
    expect(data(await p).version).toBeGreaterThan(v0);
    const h = await handler.handle(req('GET', '/api/health'));
    expect(data(h).advocate).toBe('Adv. Integration');
  });
});
