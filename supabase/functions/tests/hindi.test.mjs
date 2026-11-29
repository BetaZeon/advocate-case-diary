// Hindi / Devanagari in PDF exports (export-report embeds Noto Sans + Noto Sans Devanagari, shaped by HarfBuzz).
// Runs against the LOCAL stack like edge.test.mjs:  node --test supabase/functions/tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';

const URL_ = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON =
  process.env.SUPABASE_ANON_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

/** Raw PDF bytes plus every FlateDecode stream inflated (pdf-lib packs objects into compressed object streams). */
function expandPdf(buf) {
  const parts = [buf.toString('latin1')];
  let i = 0;
  for (;;) {
    const s = buf.indexOf('stream', i, 'latin1');
    if (s < 0) break;
    let start = s + 6;
    if (buf[start] === 0x0d) start++;
    if (buf[start] === 0x0a) start++;
    const e = buf.indexOf('endstream', start, 'latin1');
    if (e < 0) break;
    try {
      parts.push(inflateSync(buf.subarray(start, e)).toString('latin1'));
    } catch {
      /* not deflated (or trailing EOL) */
      try {
        parts.push(inflateSync(buf.subarray(start, e - 1)).toString('latin1'));
      } catch {
        /* ignore */
      }
    }
    i = e + 9;
  }
  return parts.join('\n');
}

test('PDF export embeds a Devanagari font for a Hindi-named case', async () => {
  const login = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'other@example.com', password: 'Password123!' }),
  });
  assert.equal(login.status, 200);
  const token = (await login.json()).access_token;
  const H = { apikey: ANON, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const [co] = await (await fetch(`${URL_}/rest/v1/companies?select=id&status=eq.active&limit=1`, { headers: H })).json();
  const res = await fetch(`${URL_}/rest/v1/rpc/create_case`, {
    method: 'POST',
    headers: H,
    body: JSON.stringify({
      p_case: {
        company_id: co.id,
        appointment_date: '2026-11-02',
        case_title: 'रामेश्वर प्रसाद त्रिपाठी बनाम श्रीमती कृष्णा देवी – ₹2,50,000',
        claimant_name: 'क्षितिज त्रिपाठी',
      },
      p_needs_registration: false,
      p_allow_duplicate: true,
    }),
  });
  const created = await res.json();
  assert.equal(created.status, 'created', JSON.stringify(created));
  try {
    const t0 = Date.now();
    const pdf = await fetch(`${URL_}/functions/v1/export-report`, {
      method: 'POST',
      headers: H,
      body: JSON.stringify({ report: 'total_cases', format: 'pdf' }),
    });
    const buf = Buffer.from(await pdf.arrayBuffer());
    assert.equal(pdf.status, 200, buf.toString('utf8').slice(0, 300));
    assert.equal(buf.subarray(0, 4).toString('latin1'), '%PDF');
    const text = expandPdf(buf);
    assert.match(text, /\/BaseFont\s*\/[A-Z]{0,6}[-+]?NotoSansDevanagari/, 'Noto Sans Devanagari is the BaseFont of an embedded font');
    assert.match(text, /\/FontFile2\s+\d+ 0 R/, 'TrueType font program (FontFile2) is embedded');
    assert.match(text, /NotoSans-Regular/, 'Latin Noto Sans is embedded too');
    // subset embedding keeps the file small
    assert.ok(buf.length < 400_000, `pdf size ${buf.length}`);
    console.log(`hindi pdf: ${buf.length} bytes in ${Date.now() - t0} ms`);
  } finally {
    const del = await fetch(`${URL_}/rest/v1/cases?id=eq.${created.case_id}`, {
      method: 'DELETE',
      headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` },
    });
    assert.ok(del.status < 300, `cleanup: ${await del.text()}`);
  }
});
