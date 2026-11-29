import { utimesSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DAY, type TestEnv, addCompany, err, makeEnv, newCase } from './helpers';

let env: TestEnv;
let c1: string;
let c2: string;
let cat: (code: string) => string;
const bytes = (n: number) => new Uint8Array(n).fill(65);

beforeEach(async () => {
  env = makeEnv();
  const co = await addCompany(env.engine, 'Doc Co');
  c1 = (await newCase(env.engine, co, { appointment_date: '2026-04-01', case_title: 'Doc case', claimant_name: 'Doc Claimant' })).id;
  c2 = (await newCase(env.engine, co, { appointment_date: '2026-04-01', case_title: 'Reg doc case', claimant_name: 'Doc Claimant' }, { reg: true })).id;
  const cats = await env.engine.list_categories({});
  cat = (code) => cats.find((c) => c.code === code)!.id;
});
afterEach(() => env.cleanup());

const add = (caseId: string, code: string, file_name: string, n = 100, mime_type?: string) =>
  env.engine.addDocumentFromBytes({ case_id: caseId, category_id: cat(code), file_name, bytes: bytes(n), mime_type });

describe('upload validation', () => {
  it('validates extension, size, case and category like validateUpload / register_document', async () => {
    expect(await err(() => add(c1, 'fir', 'a.exe'))).toMatchObject({ code: 'VALIDATION', message: 'File type not allowed. Allowed: PDF, JPG, JPEG, PNG, DOC, DOCX, XLS, XLSX.' });
    expect(await err(() => add(c1, 'fir', 'a.pdf', 0))).toMatchObject({ code: 'VALIDATION', message: 'The file is empty.' });
    expect((await err(() => add(c1, 'fir', 'big.pdf', 25 * 1024 * 1024 + 1))).message).toBe('File is too large (25.0 MB). Maximum is 25.0 MB.');
    expect((await err(() => env.engine.addDocumentFromBytes({ case_id: c1, category_id: '00000000-0000-4000-8000-0000000000cc', file_name: 'a.pdf', bytes: bytes(5) }))).message).toBe(
      'document category 00000000-0000-4000-8000-0000000000cc',
    );
    expect((await err(() => add('00000000-0000-4000-8000-0000000000dd', 'fir', 'a.pdf'))).code).toBe('NOT_FOUND');
    expect((await err(() => add(c1, 'fir', `${'x'.repeat(260)}.pdf`))).message).toBe('file_name is required (max 255 characters)');
    expect(await env.engine.files.listKeys()).toEqual([]);
    expect(env.engine.db.get<{ n: number }>('SELECT count(*) AS n FROM case_documents')?.n).toBe(0);
  });
});

describe('register + auto-prepare', () => {
  it('stores the file, logs activity, and a jawabdawa_draft advances to prepared once', async () => {
    const d1 = await add(c1, 'fir', 'FIR.pdf', 1234);
    expect(d1.storage_path).toMatch(new RegExp(`^${c1}/[0-9a-f-]{36}-FIR\\.pdf$`));
    expect([d1.mime_type, d1.size_bytes]).toEqual(['application/pdf', 1234]);
    expect(await env.engine.files.exists(d1.storage_path)).toBe(true);
    expect((await env.engine.list_documents({ case_id: c1 })).length).toBe(1);
    expect((await env.engine.get_case({ id: c1 })).jawabdawa.stage).toBe('pending_preparation');
    const up = (await env.engine.get_activity({ case_id: c1 })).find((a) => a.event_type === 'document_uploaded')!;
    expect(up.description).toBe('Document uploaded: FIR.pdf (FIR)');
    expect(up.metadata).toMatchObject({ document_id: d1.document_id, size_bytes: 1234, mime_type: 'application/pdf', category_name: 'FIR' });

    const d2 = await add(c1, 'jawabdawa_draft', 'Draft.docx', 4000);
    expect(d2.mime_type).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    const j = (await env.engine.get_case({ id: c1 })).jawabdawa;
    expect([j.stage, j.prepared_at !== null]).toEqual(['prepared', true]);
    const auto = (await env.engine.get_activity({ case_id: c1 })).filter((a) => a.event_type === 'jawabdawa_prepared');
    expect(auto.length).toBe(1);
    expect(auto[0]!.metadata.auto).toBe(true);
    expect(auto[0]!.description).toBe('Jawabdawa marked prepared (draft uploaded: Draft.docx)');
    await add(c1, 'jawabdawa_draft', 'Draft2.doc', 4000);
    expect((await env.engine.get_activity({ case_id: c1 })).filter((a) => a.event_type === 'jawabdawa_prepared').length).toBe(1);

    await add(c2, 'jawabdawa_draft', 'Draft.pdf', 4000);
    expect((await env.engine.get_case({ id: c2 })).jawabdawa.stage).toBe('pending_preparation');
  });

  it('client MIME is used only when allowed; otherwise derived from the extension', async () => {
    expect((await add(c1, 'fir', 'scan.png', 10, 'application/x-msdownload')).mime_type).toBe('image/png');
    expect((await add(c1, 'fir', 'scan.jpg', 10)).mime_type).toBe('image/jpeg');
    expect((await add(c1, 'fir', 'photo.jpeg', 10, 'image/png')).mime_type).toBe('image/png');
  });

  it('addDocumentFromFile copies or moves a file and getDocumentFile returns it', async () => {
    const src = join(env.dir, 'upload.bin');
    writeFileSync(src, bytes(321));
    const r = await env.engine.addDocumentFromFile({ case_id: c1, category_id: cat('vakalatnama'), file_name: 'Vakalat Nama.pdf', source_path: src, move: true });
    expect(r.size_bytes).toBe(321);
    expect(existsSync(src)).toBe(false);
    const f = await env.engine.getDocumentFile(r.document_id);
    expect(f).toMatchObject({ file_name: 'Vakalat Nama.pdf', mime_type: 'application/pdf', size_bytes: 321 });
    expect(f.path.endsWith('-Vakalat_Nama.pdf')).toBe(true);
    expect((await env.engine.files.readBytes(r.storage_path)).length).toBe(321);
    writeFileSync(src, new Uint8Array(0));
    expect((await err(() => env.engine.addDocumentFromFile({ case_id: c1, category_id: cat('fir'), file_name: 'e.pdf', source_path: src }))).message).toBe('The file is empty.');
    expect((await env.engine.files.listKeys()).length).toBe(1);
    expect((await err(() => env.engine.addDocumentFromFile({ case_id: c1, category_id: cat('fir'), file_name: 'm.pdf', source_path: join(env.dir, 'missing') }))).code).toBe('STORAGE');
    await env.engine.files.delete(r.storage_path);
    expect((await err(() => env.engine.getDocumentFile(r.document_id))).code).toBe('STORAGE');
    expect((await err(() => env.engine.getDocumentFile('00000000-0000-4000-8000-0000000000ee'))).code).toBe('NOT_FOUND');
  });
});

describe('update / trash / restore / purge / orphans', () => {
  it('renames + recategorises, soft deletes, restores, and purges after 30 days', async () => {
    const e = env.engine;
    const d1 = (await add(c1, 'fir', 'FIR.pdf')).document_id;
    const d2 = await add(c1, 'jawabdawa_draft', 'Draft.docx');
    await e.update_document({ p_document_id: d1, p_file_name: 'FIR copy.pdf', p_category_id: cat('court_orders') });
    const doc = (await e.list_documents({ case_id: c1 })).find((d) => d.id === d1)!;
    expect([doc.file_name, doc.category_id, doc.category?.code]).toEqual(['FIR copy.pdf', cat('court_orders'), 'court_orders']);
    const upd = (await e.get_activity({ case_id: c1 })).find((a) => a.event_type === 'document_updated')!;
    expect((upd.metadata.changes as Record<string, { old: string }>).file_name!.old).toBe('FIR.pdf');
    expect(upd.description).toBe('Document updated: FIR copy.pdf');
    expect((await err(() => e.update_document({ p_document_id: d1, p_category_id: '00000000-0000-4000-8000-0000000000ab' }))).code).toBe('NOT_FOUND');

    await e.soft_delete_document({ p_document_id: d1 });
    expect((await e.list_documents({ case_id: c1, only_deleted: true })).map((d) => d.id)).toEqual([d1]);
    expect((await e.list_documents({ case_id: c1 })).map((d) => d.id)).toEqual([d2.document_id]);
    expect((await e.list_documents({ case_id: c1, include_deleted: true })).length).toBe(2);
    expect(await err(() => e.soft_delete_document({ p_document_id: d1 }))).toMatchObject({ code: 'INVALID_TRANSITION', message: 'document is already in trash' });
    expect(await err(() => e.update_document({ p_document_id: d1, p_file_name: 'x.pdf' }))).toMatchObject({
      code: 'INVALID_TRANSITION', message: 'document is in trash; restore it first',
    });
    await e.restore_document({ p_document_id: d1 });
    expect(await err(() => e.restore_document({ p_document_id: d1 }))).toMatchObject({ code: 'INVALID_TRANSITION', message: 'document is not in trash' });
    const acts = (await e.get_activity({ case_id: c1 })).filter((a) => a.event_type === 'document_deleted' || a.event_type === 'document_restored');
    expect(acts.map((a) => a.event_type).reverse()).toEqual(['document_deleted', 'document_restored']);

    // purge: d2 trashed 31 days ago, d1 trashed now
    env.advance(-31 * DAY);
    await e.soft_delete_document({ p_document_id: d2.document_id });
    env.advance(31 * DAY);
    await e.soft_delete_document({ p_document_id: d1 });
    const r = await e.runDailyJobs();
    expect(r.documents_purged).toBe(1);
    expect(e.db.all<{ id: string }>('SELECT id FROM case_documents').map((x) => x.id)).toEqual([d1]);
    expect(await e.files.exists(d2.storage_path)).toBe(false);
    expect((await e.runDailyJobs()).documents_purged).toBe(0);
  });

  it('sweeps orphan files older than 24 h only', async () => {
    const e = env.engine;
    const kept = await add(c1, 'fir', 'kept.pdf');
    const trashed = await add(c1, 'fir', 'trashed.pdf');
    await e.soft_delete_document({ p_document_id: trashed.document_id });
    const root = join(env.dir, 'files');
    mkdirSync(join(root, c1), { recursive: true });
    writeFileSync(join(root, c1, 'old-orphan.pdf'), 'x');
    writeFileSync(join(root, c1, 'fresh-orphan.pdf'), 'x');
    const now = env.clock.now.getTime();
    const old = new Date(now - 2 * DAY);
    utimesSync(join(root, c1, 'old-orphan.pdf'), old, old);
    utimesSync(join(root, c1, 'fresh-orphan.pdf'), new Date(now - 60_000), new Date(now - 60_000));
    for (const k of [kept.storage_path, trashed.storage_path]) utimesSync(join(root, k), old, old);
    const r = await e.runDailyJobs();
    expect(r).toMatchObject({ documents_purged: 0, orphans_removed: 1 });
    expect((await e.files.listKeys()).sort()).toEqual([kept.storage_path, trashed.storage_path, `${c1}/fresh-orphan.pdf`].sort());
  });
});
