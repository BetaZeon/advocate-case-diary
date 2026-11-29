// Integration tests for the edge functions, run against the LOCAL Supabase stack.
//   pnpm db:start        (the stack's edge runtime serves supabase/functions/*; after adding a function,
//                         restart with `pnpm db:stop && pnpm db:start` or use `supabase functions serve`)
//   node --test supabase/functions/tests/*.test.mjs      (or: pnpm test:functions)
// Override endpoints/keys with SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.
// Requires the seed data from supabase/seed.sql (demo + other users). No npm dependencies.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

const URL_ = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON =
  process.env.SUPABASE_ANON_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';
const FN = `${URL_}/functions/v1`;
const DEMO = { email: 'advocate@example.com', password: 'Password123!', phone: '9876543210' };
const OTHER = { email: 'other@example.com', password: 'Password123!' };

const REPORT_TYPES = [
  'total_cases',
  'company_wise',
  'vakalatnama_pending',
  'jawabdawa_pending',
  'jawabdawa_to_send',
  'registration_pending',
  'archived_cases',
  'month_wise_allocation',
  'ageing',
];
const MIME = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};
const MAGIC = { xlsx: 'PK', pdf: '%PDF' };

// ---------- helpers ----------
async function passwordLogin({ email, password }) {
  const res = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `login ${email} failed: ${await res.clone().text()}`);
  return (await res.json()).access_token;
}

function exportReport(token, body) {
  const headers = { apikey: ANON, 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${FN}/export-report`, { method: 'POST', headers, body: JSON.stringify(body) });
}

async function rpcAs(token, fn, args) {
  const res = await fetch(`${URL_}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  assert.equal(res.status, 200, `rpc ${fn}: ${await res.clone().text()}`);
  return res.json();
}

/** Random address in 198.18.0.0/15 (benchmarking range), so tests never share an IP lockout key. */
function testIp() {
  return `198.${18 + Math.floor(Math.random() * 2)}.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`;
}

/** Lockout keys touched by this run (same normalisation as phone-login); cleared in after(). */
const usedLoginKeys = new Set();
function phoneKey(phone) {
  if (typeof phone !== 'string') return null;
  let d = phone.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return d.length >= 10 && d.length <= 15 ? `phone:+${d}` : null;
}

/** Calls phone-login with its own x-forwarded-for (the function keys IP lockouts on the first entry). */
function phoneLogin(body, ip = testIp()) {
  usedLoginKeys.add(`ip:${ip}`);
  const pk = phoneKey(body?.phone);
  if (pk) {
    usedLoginKeys.add(pk);
    usedLoginKeys.add(`pip:${pk.slice('phone:'.length)}|${ip}`);
  }
  return fetch(`${FN}/phone-login`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

async function svcRpc(fn, args) {
  const res = await fetch(`${URL_}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { ...svcHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  assert.equal(res.status, 200, `service rpc ${fn}: ${await res.clone().text()}`);
  return res.json();
}

const svcHeaders = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` };

/** Minimal ZIP reader: returns the text of one entry (stored or deflated) via the central directory. */
function readZipEntry(buf, name) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd >= 0, 'zip: end of central directory not found');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50, 'zip: bad central directory entry');
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const entryName = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    if (entryName === name) {
      const lNameLen = buf.readUInt16LE(localOff + 26);
      const lExtraLen = buf.readUInt16LE(localOff + 28);
      const start = localOff + 30 + lNameLen + lExtraLen;
      const data = buf.subarray(start, start + compSize);
      return (method === 0 ? data : inflateRawSync(data)).toString('utf8');
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

let demoToken;
let otherToken;
before(async () => {
  demoToken = await passwordLogin(DEMO);
  otherToken = await passwordLogin(OTHER);
  // the demo phone collects one deliberate failure per run; start every run unlocked
  await svcRpc('clear_login_attempts', { p_key: 'phone:+919876543210' });
});
// leave no lockout rows behind, so reruns start clean (and the seeded advocate is never locked out)
after(async () => {
  for (const k of usedLoginKeys) await svcRpc('clear_login_attempts', { p_key: k });
});

// ---------- export-report ----------
describe('export-report', () => {
  for (const report of REPORT_TYPES) {
    for (const format of ['xlsx', 'pdf']) {
      test(`${report} as ${format} → 200 file`, async () => {
        const res = await exportReport(demoToken, { report, format });
        const buf = Buffer.from(await res.arrayBuffer());
        assert.equal(res.status, 200, buf.toString('utf8').slice(0, 300));
        assert.equal(res.headers.get('content-type'), MIME[format]);
        assert.ok(buf.length > 100, 'body is not empty');
        assert.equal(buf.subarray(0, MAGIC[format].length).toString('latin1'), MAGIC[format]);
        const cd = res.headers.get('content-disposition') ?? '';
        assert.match(cd, new RegExp(`^attachment; filename="${report}-\\d{4}-\\d{2}-\\d{2}\\.${format}"$`));
        assert.match(res.headers.get('access-control-expose-headers') ?? '', /Content-Disposition/i);
        assert.equal(res.headers.get('access-control-allow-origin'), '*');
      });
    }
  }

  test('filters (from/to/company_id) are accepted and shown', async () => {
    const companies = await (
      await fetch(`${URL_}/rest/v1/companies?select=id,name&order=name&limit=1`, {
        headers: { apikey: ANON, Authorization: `Bearer ${demoToken}` },
      })
    ).json();
    const res = await exportReport(demoToken, {
      report: 'total_cases',
      format: 'xlsx',
      from: '2026-01-01',
      to: '2026-12-31',
      company_id: companies[0].id,
    });
    assert.equal(res.status, 200);
    const xml = readZipEntry(Buffer.from(await res.arrayBuffer()), 'xl/sharedStrings.xml');
    assert.ok(xml.includes('01-Jan-2026 to 31-Dec-2026'), 'period shown');
    assert.ok(xml.includes(companies[0].name.replace(/&/g, '&amp;')), 'company name shown');
  });

  test('empty result renders "No records" in both formats', async () => {
    const body = { report: 'total_cases', from: '1990-01-01', to: '1990-01-31' };
    const x = await exportReport(demoToken, { ...body, format: 'xlsx' });
    assert.equal(x.status, 200);
    assert.ok(readZipEntry(Buffer.from(await x.arrayBuffer()), 'xl/sharedStrings.xml').includes('No records'));
    const p = await exportReport(demoToken, { ...body, format: 'pdf' });
    assert.equal(p.status, 200);
    assert.equal(Buffer.from(await p.arrayBuffer()).subarray(0, 4).toString('latin1'), '%PDF');
  });

  // Locally Kong answers preflights itself (echoing the requested headers); in the cloud the function's
  // own OPTIONS handler (_shared/cors.ts) answers. Either way the browser's requested headers must be allowed.
  test('non-WinAnsi text (Hindi, en dash, rupee) renders in PDF and is preserved in XLSX', async () => {
    const [co] = await (
      await fetch(`${URL_}/rest/v1/companies?select=id&status=eq.active&limit=1`, {
        headers: { apikey: ANON, Authorization: `Bearer ${otherToken}` },
      })
    ).json();
    const claimant = 'राम कुमार शर्मा';
    const created = await rpcAs(otherToken, 'create_case', {
      p_case: {
        company_id: co.id,
        appointment_date: '2026-11-01',
        case_title: `${claimant} vs. “Shyam” – ₹5,00,000 claim`,
        claimant_name: claimant,
      },
      p_needs_registration: false,
      p_allow_duplicate: true,
    });
    assert.equal(created.status, 'created', JSON.stringify(created));
    try {
      const pdf = await exportReport(otherToken, { report: 'total_cases', format: 'pdf' });
      assert.equal(pdf.status, 200, await pdf.clone().text());
      assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString('latin1'), '%PDF');
      const x = await exportReport(otherToken, { report: 'total_cases', format: 'xlsx' });
      assert.equal(x.status, 200);
      assert.ok(readZipEntry(Buffer.from(await x.arrayBuffer()), 'xl/sharedStrings.xml').includes(claimant), 'unicode kept in xlsx');
    } finally {
      const del = await fetch(`${URL_}/rest/v1/cases?id=eq.${created.case_id}`, { method: 'DELETE', headers: svcHeaders });
      assert.ok(del.status < 300, `cleanup: ${await del.text()}`);
    }
  });

  test('CORS preflight → 2xx with allow headers', async () => {
    const res = await fetch(`${FN}/export-report`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3000',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,apikey,content-type,x-client-info',
      },
    });
    assert.ok(res.status >= 200 && res.status < 300, `status ${res.status}`);
    const allow = (res.headers.get('access-control-allow-headers') ?? '').toLowerCase();
    for (const h of ['authorization', 'apikey', 'content-type', 'x-client-info']) assert.ok(allow.includes(h), h);
  });

  test('401 without Authorization header', async () => {
    const res = await exportReport(null, { report: 'total_cases', format: 'xlsx' });
    assert.equal(res.status, 401);
    await res.body?.cancel();
  });

  test('401 with the anon key instead of a user token', async () => {
    const res = await exportReport(ANON, { report: 'total_cases', format: 'pdf' });
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'UNAUTHORIZED' });
  });

  test('401 with a forged token', async () => {
    const res = await exportReport(demoToken.slice(0, -4) + 'abcd', { report: 'total_cases', format: 'pdf' });
    assert.equal(res.status, 401);
    await res.body?.cancel();
  });

  const invalid = [
    ['unknown report', { report: 'nope', format: 'xlsx' }],
    ['bad format', { report: 'ageing', format: 'csv' }],
    ['bad date', { report: 'ageing', format: 'pdf', from: '2026-02-30' }],
    ['from after to', { report: 'ageing', format: 'pdf', from: '2026-03-01', to: '2026-02-01' }],
    ['bad company_id', { report: 'ageing', format: 'pdf', company_id: 'not-a-uuid' }],
  ];
  for (const [name, body] of invalid) {
    test(`400 on ${name}`, async () => {
      const res = await exportReport(demoToken, body);
      assert.equal(res.status, 400);
      const j = await res.json();
      assert.match(j.error, /^VALIDATION/);
    });
  }

  test('404 when company_id belongs to another user (RLS hides it)', async () => {
    const companies = await (
      await fetch(`${URL_}/rest/v1/companies?select=id&limit=1`, { headers: { apikey: ANON, Authorization: `Bearer ${otherToken}` } })
    ).json();
    assert.ok(companies.length > 0, 'other user has a company in the seed');
    const res = await exportReport(demoToken, { report: 'total_cases', format: 'xlsx', company_id: companies[0].id });
    assert.equal(res.status, 404);
    assert.match((await res.json()).error, /^NOT_FOUND/);
  });

  test('RLS: each user only gets their own cases', async () => {
    const demo = await rpcAs(demoToken, 'get_report', { p_report: 'total_cases' });
    const other = await rpcAs(otherToken, 'get_report', { p_report: 'total_cases' });
    assert.ok(demo.rows.length > 0, 'demo user has cases');
    const demoCodes = new Set(demo.rows.map((r) => r.case_code));
    const otherCodes = other.rows.map((r) => r.case_code);
    assert.notEqual(other.rows.length, demo.rows.length);
    for (const c of otherCodes) assert.ok(!demoCodes.has(c), `case ${c} leaked across tenants`);

    const otherAgeing = await rpcAs(otherToken, 'get_report', { p_report: 'ageing' });
    const demoAgeing = await rpcAs(demoToken, 'get_report', { p_report: 'ageing' });
    assert.ok(demoAgeing.rows.length > 0, 'demo user has overdue items');
    for (const r of otherAgeing.rows) assert.ok(!demoCodes.has(r.case_code), 'ageing leaked');

    // the exported files reflect the same isolation
    for (const [token, mine, theirs] of [
      [demoToken, [...demoCodes], otherCodes],
      [otherToken, otherCodes, [...demoCodes]],
    ]) {
      const res = await exportReport(token, { report: 'total_cases', format: 'xlsx' });
      assert.equal(res.status, 200);
      const xml = readZipEntry(Buffer.from(await res.arrayBuffer()), 'xl/sharedStrings.xml');
      for (const c of mine) assert.ok(xml.includes(`>${c}<`), `own case ${c} present`);
      for (const c of theirs) assert.ok(!xml.includes(`>${c}<`), `foreign case ${c} absent`);
    }
    const pdf = await exportReport(otherToken, { report: 'ageing', format: 'pdf' });
    assert.equal(pdf.status, 200);
    await pdf.arrayBuffer();
  });
});

// ---------- phone-login ----------
describe('phone-login', () => {
  for (const phone of [DEMO.phone, '+91 98765 43210', '09876543210', '919876543210']) {
    test(`success for "${phone}" and the token works`, async () => {
      const res = await phoneLogin({ phone, password: DEMO.password });
      const text = await res.text();
      assert.equal(res.status, 200, text);
      assert.ok(!text.includes(DEMO.email), 'email must never be returned');
      const j = JSON.parse(text);
      assert.deepEqual(Object.keys(j).sort(), ['access_token', 'refresh_token']);
      const u = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: ANON, Authorization: `Bearer ${j.access_token}` } });
      assert.equal(u.status, 200);
      assert.equal((await u.json()).email, DEMO.email);
    });
  }

  test('401 with identical body for wrong password and unknown phone', async () => {
    const t0 = Date.now();
    const wrong = await phoneLogin({ phone: DEMO.phone, password: 'WrongPassword1!' });
    const t1 = Date.now();
    const unknown = await phoneLogin({ phone: '9000000001', password: DEMO.password });
    const t2 = Date.now();
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    const a = await wrong.text();
    const b = await unknown.text();
    assert.equal(a, b);
    assert.deepEqual(JSON.parse(a), { error: 'INVALID_CREDENTIALS' });
    assert.equal(wrong.headers.get('content-type'), unknown.headers.get('content-type'));
    // both paths are padded to the same minimum duration
    assert.ok(t1 - t0 >= 850 && t2 - t1 >= 850, `durations ${t1 - t0}ms / ${t2 - t1}ms`);
    assert.ok(Math.abs(t1 - t0 - (t2 - t1)) < 600, `timing gap ${t1 - t0}ms vs ${t2 - t1}ms`);
  });

  const throwaway = (first = '9') => `${first}${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

  test('5 failures lock only that phone from that IP (429 + Retry-After); the same number from another IP still gets 401', async () => {
    const phone = throwaway(); // unregistered: locks behave the same for unknown numbers (no enumeration)
    assert.notEqual(phone, DEMO.phone);
    const ip = testIp();
    for (let i = 1; i <= 5; i++) {
      const res = await phoneLogin({ phone, password: `Wrong-${i}` }, ip);
      assert.equal(res.status, 401, `attempt ${i}`);
      assert.deepEqual(await res.json(), { error: 'INVALID_CREDENTIALS' });
    }
    const locked = await phoneLogin({ phone, password: 'Whatever123!' }, ip);
    assert.equal(locked.status, 429);
    assert.deepEqual(await locked.json(), { error: 'TOO_MANY_ATTEMPTS' });
    assert.equal(locked.headers.get('retry-after'), '900');

    const otherIp = await phoneLogin({ phone, password: 'Whatever123!' });
    assert.equal(otherIp.status, 401, 'a (phone, IP A) lock does not lock the number from IP B');
    await otherIp.body?.cancel();
  });

  test('a lock on IP A for the advocate\'s number does NOT block a correct login from IP B', async () => {
    const ipA = testIp();
    const ipB = testIp();
    try {
      for (let i = 1; i <= 5; i++) {
        const res = await phoneLogin({ phone: DEMO.phone, password: `Wrong-${i}` }, ipA);
        assert.equal(res.status, 401, `attempt ${i}`);
        await res.body?.cancel();
      }
      const lockedA = await phoneLogin({ phone: DEMO.phone, password: DEMO.password }, ipA);
      assert.equal(lockedA.status, 429, 'IP A is locked for this number even with the right password');
      await lockedA.body?.cancel();

      const fromB = await phoneLogin({ phone: DEMO.phone, password: DEMO.password }, ipB);
      const j = await fromB.json();
      assert.equal(fromB.status, 200, JSON.stringify(j));
      assert.ok(j.access_token, 'session issued from IP B');
    } finally {
      for (const k of [`pip:+91${DEMO.phone}|${ipA}`, `pip:+91${DEMO.phone}|${ipB}`, `ip:${ipA}`, `ip:${ipB}`, `phone:+91${DEMO.phone}`]) {
        await svcRpc('clear_login_attempts', { p_key: k });
      }
    }
  });

  test('one IP is locked after 20 failures across different numbers', async () => {
    const ip = testIp();
    const phones = Array.from({ length: 20 }, () => throwaway('8'));
    for (let i = 0; i < phones.length; i += 5) {
      const batch = await Promise.all(phones.slice(i, i + 5).map((phone) => phoneLogin({ phone, password: 'Wrong-pass' }, ip)));
      for (const r of batch) {
        assert.equal(r.status, 401);
        await r.body?.cancel();
      }
    }
    const res = await phoneLogin({ phone: throwaway('8'), password: 'Wrong-pass' }, ip);
    assert.equal(res.status, 429, 'IP-wide lock after 20 failures');
    assert.deepEqual(await res.json(), { error: 'TOO_MANY_ATTEMPTS' });
  });

  test('failures for a number from many IPs add an exponential delay instead of a hard lock', async () => {
    const phone = throwaway('7');
    const timed = async () => {
      const t0 = Date.now();
      const r = await phoneLogin({ phone, password: 'Wrong-pass' }); // fresh IP each call: no pair / IP lock
      await r.body?.cancel();
      return { status: r.status, ms: Date.now() - t0 };
    };
    const first = await timed();
    for (let i = 0; i < 5; i++) await timed();
    const later = await timed(); // 6 prior failures → 100 ms · 2^5 = 3.2 s extra
    assert.equal(first.status, 401);
    assert.equal(later.status, 401, 'no hard lock below 50 failures/hour');
    // the delay runs inside the 900 ms padding window, so compare absolute durations
    assert.ok(first.ms < 2000, `first attempt not delayed: ${first.ms} ms`);
    assert.ok(later.ms >= 3000, `backoff grew: first ${first.ms} ms, later ${later.ms} ms`);
    assert.ok(later.ms < 8000, `backoff capped: ${later.ms} ms`);
  });

  test('lockout RPCs are service-role only', async () => {
    for (const token of [ANON, demoToken]) {
      for (const [fn, args] of [
        ['is_login_locked', { p_key: 'phone:+919876543210' }],
        ['record_login_attempt', { p_key: 'phone:+919876543210', p_success: true }],
        ['clear_login_attempts', { p_key: 'phone:+919876543210' }],
        ['login_backoff_ms', { p_phone_key: 'phone:+919876543210' }],
        ['list_orphan_storage_objects', {}],
      ]) {
        const res = await fetch(`${URL_}/rest/v1/rpc/${fn}`, {
          method: 'POST',
          headers: { apikey: ANON, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(args),
        });
        assert.ok(res.status === 401 || res.status === 403 || res.status === 404, `${fn} → ${res.status}`);
        await res.body?.cancel();
      }
    }
  });

  test('401 INVALID_CREDENTIALS on malformed input', async () => {
    for (const body of [{}, { phone: 'abc', password: 'x' }, { phone: DEMO.phone }]) {
      const res = await phoneLogin(body);
      assert.equal(res.status, 401);
      assert.deepEqual(await res.json(), { error: 'INVALID_CREDENTIALS' });
    }
  });
});

// ---------- purge-trash ----------
describe('purge-trash', () => {
  const callPurge = (key) =>
    fetch(`${FN}/purge-trash`, {
      method: 'POST',
      headers: { apikey: ANON, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: '{}',
    });

  test('401 with the anon key', async () => {
    const res = await callPurge(ANON);
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'UNAUTHORIZED' });
  });

  test('401 with a signed-in user token', async () => {
    const res = await callPurge(demoToken);
    assert.equal(res.status, 401);
    await res.body?.cancel();
  });

  test('200 with service role: purges expired row + storage object, keeps recent trash', async () => {
    const q = async (path) => {
      const r = await fetch(`${URL_}/rest/v1/${path}`, { headers: svcHeaders });
      assert.equal(r.status, 200, await r.clone().text());
      return r.json();
    };
    const [kase] = await q('cases?select=id,owner_id&owner_id=eq.11111111-1111-4111-8111-111111111111&limit=1');
    const [cat] = await q('document_categories?select=id&owner_id=is.null&limit=1');

    const mk = async (daysAgo) => {
      const path = `${kase.owner_id}/${kase.id}/${randomUUID()}-purge-test.pdf`;
      const up = await fetch(`${URL_}/storage/v1/object/case-documents/${path}`, {
        method: 'POST',
        headers: { ...svcHeaders, 'Content-Type': 'application/pdf' },
        body: '%PDF-1.4\n% purge-trash test object\n%%EOF\n',
      });
      assert.equal(up.status, 200, `upload: ${await up.clone().text()}`);
      const ins = await fetch(`${URL_}/rest/v1/case_documents`, {
        method: 'POST',
        headers: { ...svcHeaders, 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify({
          owner_id: kase.owner_id,
          case_id: kase.id,
          category_id: cat.id,
          file_name: 'purge-test.pdf',
          storage_path: path,
          mime_type: 'application/pdf',
          size_bytes: 40,
          deleted_at: new Date(Date.now() - daysAgo * 86400_000).toISOString(),
        }),
      });
      assert.equal(ins.status, 201, `insert: ${await ins.clone().text()}`);
      return { id: (await ins.json())[0].id, path };
    };
    const objectStatus = async (path) => {
      const r = await fetch(`${URL_}/storage/v1/object/authenticated/case-documents/${path}`, { headers: svcHeaders });
      await r.arrayBuffer();
      return r.status;
    };

    const expired = await mk(31);
    const recent = await mk(5);
    assert.equal(await objectStatus(expired.path), 200, 'object exists before purge');

    const res = await callPurge(SERVICE);
    const j = await res.json();
    assert.equal(res.status, 200, JSON.stringify(j));
    assert.ok(j.purged >= 1, `purged ${j.purged}`);
    assert.equal(typeof j.orphans_removed, 'number');
    assert.deepEqual(j.storage_errors, []);

    assert.deepEqual(await q(`case_documents?select=id&id=eq.${expired.id}`), [], 'expired row deleted');
    assert.notEqual(await objectStatus(expired.path), 200, 'expired object removed');
    assert.equal((await q(`case_documents?select=id&id=eq.${recent.id}`)).length, 1, 'recent trash kept');
    assert.equal(await objectStatus(recent.path), 200, 'recent object kept');

    // cleanup the recent fixture
    await fetch(`${URL_}/rest/v1/case_documents?id=eq.${recent.id}`, { method: 'DELETE', headers: svcHeaders });
    await fetch(`${URL_}/storage/v1/object/case-documents`, {
      method: 'DELETE',
      headers: { ...svcHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: [recent.path] }),
    });
  });

  test('orphan sweep: removes unregistered objects past the minimum age, keeps registered and young ones', async () => {
    const q = async (path) => {
      const r = await fetch(`${URL_}/rest/v1/${path}`, { headers: svcHeaders });
      assert.equal(r.status, 200, await r.clone().text());
      return r.json();
    };
    const [kase] = await q('cases?select=id,owner_id&owner_id=eq.11111111-1111-4111-8111-111111111111&limit=1');
    const [cat] = await q('document_categories?select=id&owner_id=is.null&limit=1');
    const upload = async (name) => {
      const path = `${kase.owner_id}/${kase.id}/${randomUUID()}-${name}`;
      const up = await fetch(`${URL_}/storage/v1/object/case-documents/${path}`, {
        method: 'POST',
        headers: { ...svcHeaders, 'Content-Type': 'application/pdf' },
        body: '%PDF-1.4\n% orphan sweep test object\n%%EOF\n',
      });
      assert.equal(up.status, 200, `upload: ${await up.clone().text()}`);
      return path;
    };
    const objectStatus = async (path) => {
      const r = await fetch(`${URL_}/storage/v1/object/authenticated/case-documents/${path}`, { headers: svcHeaders });
      await r.arrayBuffer();
      return r.status;
    };

    const orphan = await upload('orphan-test.pdf');
    const registered = await upload('registered-test.pdf');
    const ins = await fetch(`${URL_}/rest/v1/case_documents`, {
      method: 'POST',
      headers: { ...svcHeaders, 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify({
        owner_id: kase.owner_id,
        case_id: kase.id,
        category_id: cat.id,
        file_name: 'registered-test.pdf',
        storage_path: registered,
        mime_type: 'application/pdf',
        size_bytes: 40,
      }),
    });
    assert.equal(ins.status, 201, await ins.clone().text());
    const [row] = await ins.json();

    try {
      // default minimum age (24 h): a fresh orphan is left alone (its upload may still be registering)
      let res = await callPurge(SERVICE);
      let j = await res.json();
      assert.equal(res.status, 200, JSON.stringify(j));
      assert.equal(await objectStatus(orphan), 200, 'young orphan kept with the default age');

      res = await fetch(`${FN}/purge-trash`, {
        method: 'POST',
        headers: { apikey: ANON, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orphan_min_age_seconds: 0 }),
      });
      j = await res.json();
      assert.equal(res.status, 200, JSON.stringify(j));
      assert.deepEqual(Object.keys(j).sort(), ['orphans_removed', 'purged', 'storage_errors']);
      assert.ok(j.orphans_removed >= 1, `orphans_removed ${j.orphans_removed}`);
      assert.deepEqual(j.storage_errors, []);
      assert.notEqual(await objectStatus(orphan), 200, 'orphan object removed');
      assert.equal(await objectStatus(registered), 200, 'registered object kept');
    } finally {
      await fetch(`${URL_}/rest/v1/case_documents?id=eq.${row.id}`, { method: 'DELETE', headers: svcHeaders });
      await fetch(`${URL_}/storage/v1/object/case-documents`, {
        method: 'DELETE',
        headers: { ...svcHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: [registered, orphan] }),
      });
    }
  });
});
