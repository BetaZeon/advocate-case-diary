#!/usr/bin/env node
// Uploads a small, real sample file for every case_documents row whose storage object is missing
// (supabase/seed.sql inserts document rows directly, without files).
//   node scripts/seed-files.mjs            (run by `pnpm db:reset` / `pnpm db:seed-files`)
// Credentials: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY env vars, else `pnpm exec supabase status -o env`.
// No dependencies beyond Node >= 20.
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';

const BUCKET = 'case-documents';

function credentials() {
  let url = process.env.SUPABASE_URL;
  let key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    const out = execSync('pnpm exec supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const env = Object.fromEntries(
      out
        .split('\n')
        .map((l) => /^([A-Z0-9_]+)="?(.*?)"?$/.exec(l.trim()))
        .filter(Boolean)
        .map((m) => [m[1], m[2]]),
    );
    url ??= env.API_URL;
    key ??= env.SERVICE_ROLE_KEY;
  }
  if (!url || !key) throw new Error('Could not determine SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
  return { url: url.replace(/\/+$/, ''), key };
}

// ------------------------------------------------------------------ sample files

const pdfEsc = (s) => s.replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1');

/** Minimal valid one-page PDF (Helvetica) with the given lines. */
export function samplePdf(lines) {
  const content = [
    'BT /F1 20 Tf 72 760 Td (Sample document) Tj ET',
    ...lines.map((l, i) => `BT /F1 12 Tf 72 ${720 - i * 20} Td (${pdfEsc(l)}) Tj ET`),
  ].join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 64x64 RGB PNG with a coloured border and a light page. */
export function samplePng() {
  const W = 64;
  const H = 64;
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      const border = x < 4 || y < 4 || x >= W - 4 || y >= H - 4;
      const line = y > 14 && y % 8 === 0 && x > 10 && x < W - 10;
      const [r, g, b] = border ? [31, 58, 95] : line ? [150, 150, 150] : [245, 245, 240];
      raw.set([r, g, b], y * (W * 3 + 1) + 1 + x * 3);
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 64x64 baseline JPEG (same picture as samplePng; encoded once with macOS sips). */
const JPEG_B64 =
  '/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAQKADAAQAAAAB' +
  'AAAAQAAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAQABAAwEiAAIRAQMRAf/EAB8A' +
  'AAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYX' +
  'GBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfI' +
  'ycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMR' +
  'BAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWG' +
  'h4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMABAQEBAQEBgQEBgkGBgYJDAkJ' +
  'CQkMDwwMDAwMDxIPDw8PDw8SEhISEhISEhUVFRUVFRkZGRkZHBwcHBwcHBwcHP/bAEMBBAUFBwcHDAcHDB0UEBQdHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0d' +
  'HR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHf/dAAQABP/aAAwDAQACEQMRAD8A4r4U/Cn/AIWd/an/ABNP7N/s3yP+WHnb/O8z/pomMbPfOe2K9f8A+GU/+po/' +
  '8kv/ALfR+yn/AMzR/wBuX/txX19XpYrFVYVXGL0OChRhKCbR8g/8Mp/9TR/5Jf8A2+j/AIZT/wCpo/8AJL/7fX19RXN9dr/zfgjf6tT7HyD/AMMp/wDU0f8A' +
  'kl/9vo/4ZT/6mj/yS/8At9fX1FH12v8Azfgg+rU+x8g/8Mp/9TR/5Jf/AG+vIPit8Kf+FY/2X/xNP7S/tLz/APlh5OzyfL/6aPnO/wBsY75r9Ha+Qf2rP+ZX' +
  '/wC33/23rpwuKqzqqMnoYV6MIwbSP//Q6r9lP/maP+3L/wBuK+r7rS9MvpBLe2cFw4G0NJGrkDrjJB45r5Q/ZT/5mj/ty/8Abivq+60vTL6QS3tnBcOBtDSR' +
  'q5A64yQeOa6cb/Hl8vyOfDfw0V/+Ee0D/oG2v/flP8KP+Ee0D/oG2v8A35T/AAo/4R7QP+gba/8AflP8KP8AhHtA/wCgba/9+U/wrjOgP+Ee0D/oG2v/AH5T' +
  '/Cj/AIR7QP8AoG2v/flP8KP+Ee0D/oG2v/flP8KP+Ee0D/oG2v8A35T/AAoAlt9H0i1lW4tbG3hlXO10iRWGRg4IGenFfKf7Vn/Mr/8Ab7/7b19WW+j6Rayr' +
  'cWtjbwyrna6RIrDIwcEDPTivlP8Aas/5lf8A7ff/AG3rswX8ePz/ACOfE/w2f//R6r9lP/maP+3L/wBuK+r7rS9MvpBLe2cFw4G0NJGrkDrjJB45r5Q/ZT/5' +
  'mj/ty/8Abivq+60vTL6QS3tnBcOBtDSRq5A64yQeOa6cb/Hl8vyOfDfw0V/+Ee0D/oG2v/flP8KP+Ee0D/oG2v8A35T/AAo/4R7QP+gba/8AflP8KP8AhHtA' +
  '/wCgba/9+U/wrjOgP+Ee0D/oG2v/AH5T/Cj/AIR7QP8AoG2v/flP8KP+Ee0D/oG2v/flP8KP+Ee0D/oG2v8A35T/AAoAlt9H0i1lW4tbG3hlXO10iRWGRg4I' +
  'GenFfKf7Vn/Mr/8Ab7/7b19WW+j6RayrcWtjbwyrna6RIrDIwcEDPTivlP8Aas/5lf8A7ff/AG3rswX8ePz/ACOfE/w2f//S6r9lP/maP+3L/wBuK+r7rS9M' +
  'vpBLe2cFw4G0NJGrkDrjJB45r88fhT8Vv+FY/wBqf8Sv+0v7S8j/AJb+Ts8nzP8Apm+c7/bGO+a9Quv2mNMvpBLe+C4LhwNoaS6VyB1xk2545r0sThas6rlF' +
  'aHBQrQjBJs+tv+Ee0D/oG2v/AH5T/Cj/AIR7QP8AoG2v/flP8K+Qf+GjNA/6ES1/7/p/8jUf8NGaB/0Ilr/3/T/5Grm+pV/5fyN/rNPufX3/AAj2gf8AQNtf' +
  '+/Kf4Uf8I9oH/QNtf+/Kf4V8g/8ADRmgf9CJa/8Af9P/AJGo/wCGjNA/6ES1/wC/6f8AyNR9Sr/y/kH1mn3PsO30fSLWVbi1sbeGVc7XSJFYZGDggZ6cV8p/' +
  'tWf8yv8A9vv/ALb1m2/7SmkWsqz2vgm3hlXO10uUVhkYOCLYHpxXmXxW+K3/AAs7+y/+JX/Zv9m+f/y387f53l/9M0xjZ75z2xXThsLVhVUpLQwr1oSg0mf/' +
  '2Q==';
export function sampleJpeg() {
  return Buffer.from(JPEG_B64, 'base64');
}

/** Minimal .docx (stored ZIP) with one paragraph per line. */
export function sampleDocx(lines) {
  const xmlEsc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const files = [
    [
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ],
    [
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ],
    [
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${['Sample document', ...lines]
        .map((l) => `<w:p><w:r><w:t xml:space="preserve">${xmlEsc(l)}</w:t></w:r></w:p>`)
        .join('')}</w:body></w:document>`,
    ],
  ].map(([n, c]) => [Buffer.from(n, 'utf8'), Buffer.from(c, 'utf8')]);
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of files) {
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8 names
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, data);
    centrals.push(ch, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

export function sampleFor(mime, lines) {
  if (mime === 'application/pdf') return samplePdf(lines);
  if (mime === 'image/png') return samplePng();
  if (mime === 'image/jpeg') return sampleJpeg();
  if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return sampleDocx(lines);
  // .doc / .xls / .xlsx are not generated; a PDF body under that content type would be misleading
  return null;
}

// ------------------------------------------------------------------ main

async function waitForStorage(url, key) {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${url}/storage/v1/bucket/${BUCKET}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('Storage API did not become ready');
}

async function main() {
  const { url, key } = credentials();
  const H = { apikey: key, Authorization: `Bearer ${key}` };
  await waitForStorage(url, key);

  const res = await fetch(
    `${url}/rest/v1/case_documents?select=id,storage_path,mime_type,file_name,size_bytes,case:cases(case_code)&order=uploaded_at`,
    { headers: H },
  );
  if (!res.ok) throw new Error(`list case_documents: ${res.status} ${await res.text()}`);
  const docs = await res.json();

  let uploaded = 0;
  let present = 0;
  let skipped = 0;
  for (const d of docs) {
    const info = await fetch(`${url}/storage/v1/object/info/${BUCKET}/${d.storage_path}`, { headers: H });
    await info.arrayBuffer();
    if (info.ok) {
      present++;
      continue;
    }
    const body = sampleFor(d.mime_type, [`Case: ${d.case?.case_code ?? '-'}`, `File: ${d.file_name}`, 'Generated by scripts/seed-files.mjs']);
    if (!body) {
      skipped++;
      console.warn(`skip ${d.storage_path}: no sample generator for ${d.mime_type}`);
      continue;
    }
    const up = await fetch(`${url}/storage/v1/object/${BUCKET}/${d.storage_path}`, {
      method: 'POST',
      headers: { ...H, 'Content-Type': d.mime_type, 'x-upsert': 'false' },
      body,
    });
    if (!up.ok) throw new Error(`upload ${d.storage_path}: ${up.status} ${await up.text()}`);
    // keep the row consistent with the real object (register_document trusts storage metadata the same way)
    if (Number(d.size_bytes) !== body.length) {
      const patch = await fetch(`${url}/rest/v1/case_documents?id=eq.${d.id}`, {
        method: 'PATCH',
        headers: { ...H, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ size_bytes: body.length }),
      });
      if (!patch.ok) throw new Error(`size update ${d.id}: ${patch.status} ${await patch.text()}`);
    }
    uploaded++;
  }
  console.log(`seed-files: ${docs.length} document row(s): ${uploaded} uploaded, ${present} already present, ${skipped} skipped`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
