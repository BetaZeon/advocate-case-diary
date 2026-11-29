import { unzipSync, zipSync } from 'fflate';
import { crc32, readEntry, readEntryBytes, readZipDirectory, utf8Decode, utf8Encode, ZipFormatError, ZipWriter, type ByteSource, type ZipSink } from '../zip';

class MemSink implements ZipSink {
  buf = new Uint8Array(1024);
  len = 0;
  async write(b: Uint8Array) {
    this.ensure(this.len + b.length);
    this.buf.set(b, this.len);
    this.len += b.length;
  }
  async writeAt(o: number, b: Uint8Array) {
    if (o + b.length > this.len) throw new Error('writeAt past end');
    this.buf.set(b, o);
  }
  private ensure(n: number) {
    if (n <= this.buf.length) return;
    const next = new Uint8Array(Math.max(n, this.buf.length * 2));
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }
  bytes() {
    return this.buf.slice(0, this.len);
  }
}

function eq(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function memSource(b: Uint8Array): ByteSource {
  return { size: b.length, read: async (o, l) => b.slice(o, Math.min(b.length, o + l)) };
}

function rand(n: number, seed = 1): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

async function* chunked(b: Uint8Array, size: number) {
  for (let i = 0; i < b.length; i += size) yield b.subarray(i, i + size);
}

const files: Record<string, Uint8Array> = {
  'manifest.json': utf8Encode(JSON.stringify({ hello: 'wörld ✓' })),
  'cms.db': rand(300_000, 7),
  'documents/case-1/uuid-a-Notice.pdf': rand(70_001, 3),
  'documents/case-2/uuid-b-empty.txt': new Uint8Array(0),
  'documents/case-2/uuid-c-स्कैन.jpg': rand(5, 9),
};

async function build(forceZip64: boolean, chunk = 4096) {
  const sink = new MemSink();
  const zip = new ZipWriter(sink, { forceZip64, now: new Date(2026, 10, 29, 10, 30, 0) });
  for (const [name, data] of Object.entries(files)) await zip.addEntry(name, data.length, chunked(data, chunk));
  const size = await zip.finish();
  expect(size).toBe(sink.len);
  return sink.bytes();
}

describe('crc32', () => {
  it('matches the standard check value and is incremental', () => {
    const b = utf8Encode('123456789');
    expect(crc32(b)).toBe(0xcbf43926);
    expect(crc32(b.subarray(4), crc32(b.subarray(0, 4)))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});

describe('ZipWriter', () => {
  it.each([false, true])('produces archives fflate can unzip (zip64=%s)', async (z64) => {
    const out = unzipSync(await build(z64));
    expect(Object.keys(out).sort()).toEqual(Object.keys(files).sort());
    for (const [name, data] of Object.entries(files)) expect(eq(out[name]!, data)).toBe(true);
  });

  it.each([false, true])('round-trips through readZipDirectory/readEntry (zip64=%s)', async (z64) => {
    const zip = await build(z64, 777);
    const src = memSource(zip);
    const entries = await readZipDirectory(src);
    expect(entries.map((e) => e.name)).toEqual(Object.keys(files));
    for (const e of entries) {
      expect(e.method).toBe(0);
      const parts: Uint8Array[] = [];
      await readEntry(src, e, (c) => void parts.push(c.slice()), 1000);
      expect(eq(concat(parts), files[e.name]!)).toBe(true);
    }
    const m = entries.find((e) => e.name === 'manifest.json')!;
    expect(utf8Decode(await readEntryBytes(src, m))).toBe(JSON.stringify({ hello: 'wörld ✓' }));
  });

  it('rejects a source whose size differs from the declared size', async () => {
    const zip = new ZipWriter(new MemSink());
    await expect(zip.addEntry('a', 10, [new Uint8Array(9)])).rejects.toThrow(/smaller/);
    const zip2 = new ZipWriter(new MemSink());
    await expect(zip2.addEntry('a', 10, [new Uint8Array(11)])).rejects.toThrow(/larger/);
  });

  it('rejects duplicate names', async () => {
    const zip = new ZipWriter(new MemSink());
    await zip.addBytes('a', new Uint8Array(1));
    await expect(zip.addBytes('a', new Uint8Array(1))).rejects.toThrow(ZipFormatError);
  });
});

describe('zip reader', () => {
  it('reads stored zips written by fflate', async () => {
    const z = zipSync({ 'x/y.bin': [rand(5000), { level: 0 }], 'b.txt': [utf8Encode('hi'), { level: 0 }] });
    const src = memSource(z);
    const entries = await readZipDirectory(src);
    const y = entries.find((e) => e.name === 'x/y.bin')!;
    expect(eq(await readEntryBytes(src, y), rand(5000))).toBe(true);
  });

  it('refuses compressed entries', async () => {
    const z = zipSync({ 'a.txt': [utf8Encode('a'.repeat(1000)), { level: 6 }] });
    const src = memSource(z);
    const [e] = await readZipDirectory(src);
    await expect(readEntryBytes(src, e!)).rejects.toThrow(/compressed/);
  });

  it('detects corrupted data (CRC mismatch)', async () => {
    const zip = await build(false);
    const src = memSource(zip);
    const entries = await readZipDirectory(src);
    const db = entries.find((e) => e.name === 'cms.db')!;
    const bad = zip.slice();
    bad[db.localHeaderOffset + 30 + 'cms.db'.length + 1000]! ^= 0xff;
    await expect(readEntryBytes(memSource(bad), db, 1 << 30)).rejects.toThrow(/checksum/);
  });

  it('detects truncated files and non-zips', async () => {
    const zip = await build(false);
    await expect(readZipDirectory(memSource(zip.slice(0, zip.length - 100)))).rejects.toThrow(ZipFormatError);
    await expect(readZipDirectory(memSource(rand(5000)))).rejects.toThrow(/not a backup/);
    await expect(readZipDirectory(memSource(new Uint8Array(3)))).rejects.toThrow(/too small/);
  });
});

describe('utf8', () => {
  it('round-trips non-ASCII names', () => {
    for (const s of ['', 'abc', 'wörld', 'स्कैन', '😀x']) {
      expect(utf8Decode(utf8Encode(s))).toBe(s);
      expect(new TextDecoder().decode(utf8Encode(s))).toBe(s);
    }
  });
});
