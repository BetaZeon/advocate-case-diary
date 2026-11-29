/**
 * Minimal streaming ZIP writer/reader for `.cdbackup` files. Pure TypeScript over two small I/O interfaces, so the
 * same code runs on the phone (expo-file-system FileHandle, see fsio.ts) and in Node tests (round-trip with fflate).
 *
 * Why not fflate on the phone: fflate's streaming `Zip` works on chunks but has no ZIP64 (4 GB archive limit) and no
 * way to read a zip from disk without holding the central directory *and* the entries in memory (`unzipSync`), and its
 * async variants rely on Web Workers, which Hermes does not have. Documents are PDFs/JPEGs that do not compress, so
 * the backup uses method 0 (STORE): every byte is read once from disk in 1 MB chunks, CRC-32'd and appended to the
 * archive. Memory stays at one chunk regardless of the backup size.
 *
 * Layout: local header → data (no data descriptor: the CRC is patched into the local header after the data is
 * written, which the FileHandle's seekable offset allows) → central directory → [ZIP64 EOCD + locator] → EOCD.
 * ZIP64 records are written only when needed (≥ 4 GiB offsets/sizes or ≥ 65535 entries) or when forced (tests).
 * Names are UTF-8 (flag bit 11).
 */

export interface ZipSink {
  /** Append bytes at the end. */
  write(bytes: Uint8Array): Promise<void>;
  /** Overwrite bytes at an absolute offset that was already written (used to patch the CRC). */
  writeAt(offset: number, bytes: Uint8Array): Promise<void>;
}

export interface ByteSource {
  readonly size: number;
  /** Read up to `length` bytes at `offset` (fewer only at the end of the source). */
  read(offset: number, length: number): Promise<Uint8Array>;
}

export class ZipFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipFormatError';
  }
}

// ------------------------------------------------------------------ CRC-32 (IEEE, as zip uses)

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

/** Incremental CRC-32. Start with `crc32(bytes)` or `crc32(bytes, previous)`. */
export function crc32(bytes: Uint8Array, previous = 0): number {
  let c = ~previous;
  const t = CRC_TABLE;
  for (let i = 0, n = bytes.length; i < n; i++) c = t[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

// ------------------------------------------------------------------ little-endian helpers

const U32 = 0xffffffff;
const U16 = 0xffff;

class Buf {
  readonly bytes: Uint8Array;
  private view: DataView;
  private pos = 0;
  constructor(size: number) {
    this.bytes = new Uint8Array(size);
    this.view = new DataView(this.bytes.buffer);
  }
  u16(v: number) {
    this.view.setUint16(this.pos, v, true);
    this.pos += 2;
    return this;
  }
  u32(v: number) {
    this.view.setUint32(this.pos, v >>> 0, true);
    this.pos += 4;
    return this;
  }
  u64(v: number) {
    if (!Number.isSafeInteger(v) || v < 0) throw new ZipFormatError('offset out of range');
    this.view.setUint32(this.pos, v % 0x100000000, true);
    this.view.setUint32(this.pos + 4, Math.floor(v / 0x100000000), true);
    this.pos += 8;
    return this;
  }
  raw(b: Uint8Array) {
    this.bytes.set(b, this.pos);
    this.pos += b.length;
    return this;
  }
}

function readU16(b: Uint8Array, o: number): number {
  return b[o]! | (b[o + 1]! << 8);
}
function readU32(b: Uint8Array, o: number): number {
  return (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
}
function readU64(b: Uint8Array, o: number): number {
  const v = readU32(b, o) + readU32(b, o + 4) * 0x100000000;
  if (!Number.isSafeInteger(v)) throw new ZipFormatError('zip64 value too large');
  return v;
}

/** UTF-8 encode/decode without relying on TextEncoder/TextDecoder being present in the JS engine. */
export function utf8Encode(s: string): Uint8Array {
  const out: number[] = [];
  for (const ch of s) {
    let c = ch.codePointAt(0)!;
    if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}
export function utf8Decode(b: Uint8Array): string {
  const TD = (globalThis as { TextDecoder?: new () => { decode(b: Uint8Array): string } }).TextDecoder;
  if (TD) return new TD().decode(b);
  const parts: string[] = [];
  for (let i = 0; i < b.length; ) {
    const c = b[i]!;
    let cp: number;
    if (c < 0x80) {
      cp = c;
      i += 1;
    } else if (c >= 0xf0) {
      cp = ((c & 7) << 18) | ((b[i + 1]! & 63) << 12) | ((b[i + 2]! & 63) << 6) | (b[i + 3]! & 63);
      i += 4;
    } else if (c >= 0xe0) {
      cp = ((c & 15) << 12) | ((b[i + 1]! & 63) << 6) | (b[i + 2]! & 63);
      i += 3;
    } else {
      cp = ((c & 31) << 6) | (b[i + 1]! & 63);
      i += 2;
    }
    parts.push(String.fromCodePoint(cp));
  }
  return parts.join('');
}

function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_EOCD = 0x06064b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const FLAG_UTF8 = 0x0800;

// ------------------------------------------------------------------ writer

interface CentralRecord {
  name: Uint8Array;
  crc: number;
  size: number;
  offset: number;
  time: number;
  date: number;
  zip64: boolean;
}

export class ZipWriter {
  private offset = 0;
  private entries: CentralRecord[] = [];
  private finished = false;
  private names = new Set<string>();

  constructor(
    private readonly sink: ZipSink,
    private readonly opts: { forceZip64?: boolean; now?: Date } = {},
  ) {}

  /** Bytes written so far (= the archive size after `finish()`). */
  get bytesWritten(): number {
    return this.offset;
  }

  private async emit(bytes: Uint8Array) {
    await this.sink.write(bytes);
    this.offset += bytes.length;
  }

  /**
   * Adds a stored entry of exactly `size` bytes, pulling chunks from `chunks` (any chunk size). Throws if the
   * chunks add up to a different size (e.g. the file changed while it was being read).
   */
  async addEntry(name: string, size: number, chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>, mtime?: Date): Promise<{ crc: number }> {
    if (this.finished) throw new ZipFormatError('zip already finished');
    if (this.names.has(name)) throw new ZipFormatError(`duplicate zip entry ${name}`);
    this.names.add(name);
    const nameBytes = utf8Encode(name);
    if (nameBytes.length > U16) throw new ZipFormatError('entry name too long');
    const { time, date } = dosDateTime(mtime ?? this.opts.now ?? new Date());
    const zip64 = !!this.opts.forceZip64 || size >= U32;
    const headerOffset = this.offset;
    const extraLen = zip64 ? 20 : 0;
    const h = new Buf(30 + nameBytes.length + extraLen)
      .u32(SIG_LOCAL)
      .u16(zip64 ? 45 : 20)
      .u16(FLAG_UTF8)
      .u16(0) // STORE
      .u16(time)
      .u16(date)
      .u32(0) // CRC, patched below
      .u32(zip64 ? U32 : size)
      .u32(zip64 ? U32 : size)
      .u16(nameBytes.length)
      .u16(extraLen)
      .raw(nameBytes);
    if (zip64) h.u16(0x0001).u16(16).u64(size).u64(size);
    await this.emit(h.bytes);

    let crc = 0;
    let written = 0;
    for await (const chunk of chunks as AsyncIterable<Uint8Array>) {
      if (chunk.length === 0) continue;
      written += chunk.length;
      if (written > size) throw new ZipFormatError(`${name} is larger than expected (it changed while being backed up)`);
      crc = crc32(chunk, crc);
      await this.emit(chunk);
    }
    if (written !== size) throw new ZipFormatError(`${name} is smaller than expected (it changed while being backed up)`);
    const crcBytes = new Buf(4).u32(crc).bytes;
    await this.sink.writeAt(headerOffset + 14, crcBytes);
    this.entries.push({ name: nameBytes, crc, size, offset: headerOffset, time, date, zip64: zip64 || headerOffset >= U32 });
    return { crc };
  }

  addBytes(name: string, bytes: Uint8Array, mtime?: Date) {
    return this.addEntry(name, bytes.length, [bytes], mtime);
  }

  async finish(): Promise<number> {
    if (this.finished) throw new ZipFormatError('zip already finished');
    this.finished = true;
    const cdOffset = this.offset;
    for (const e of this.entries) {
      const extraLen = e.zip64 ? 28 : 0;
      const c = new Buf(46 + e.name.length + extraLen)
        .u32(SIG_CENTRAL)
        .u16((3 << 8) | (e.zip64 ? 45 : 20)) // made by: Unix
        .u16(e.zip64 ? 45 : 20)
        .u16(FLAG_UTF8)
        .u16(0)
        .u16(e.time)
        .u16(e.date)
        .u32(e.crc)
        .u32(e.zip64 ? U32 : e.size)
        .u32(e.zip64 ? U32 : e.size)
        .u16(e.name.length)
        .u16(extraLen)
        .u16(0) // comment
        .u16(0) // disk
        .u16(0) // internal attrs
        .u32((0o100644 << 16) >>> 0) // external attrs: regular file rw-r--r--
        .u32(e.zip64 ? U32 : e.offset)
        .raw(e.name);
      if (e.zip64) c.u16(0x0001).u16(24).u64(e.size).u64(e.size).u64(e.offset);
      await this.emit(c.bytes);
    }
    const cdSize = this.offset - cdOffset;
    const count = this.entries.length;
    const needZip64 = !!this.opts.forceZip64 || count >= U16 || cdOffset >= U32 || cdSize >= U32;
    if (needZip64) {
      const z64Offset = this.offset;
      await this.emit(
        new Buf(56)
          .u32(SIG_ZIP64_EOCD)
          .u64(44)
          .u16(45)
          .u16(45)
          .u32(0)
          .u32(0)
          .u64(count)
          .u64(count)
          .u64(cdSize)
          .u64(cdOffset).bytes,
      );
      await this.emit(new Buf(20).u32(SIG_ZIP64_LOCATOR).u32(0).u64(z64Offset).u32(1).bytes);
    }
    await this.emit(
      new Buf(22)
        .u32(SIG_EOCD)
        .u16(0)
        .u16(0)
        .u16(needZip64 ? U16 : count)
        .u16(needZip64 ? U16 : count)
        .u32(needZip64 ? U32 : cdSize)
        .u32(needZip64 ? U32 : cdOffset)
        .u16(0).bytes,
    );
    return this.offset;
  }
}

// ------------------------------------------------------------------ reader

export interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  crc: number;
  compressedSize: number;
  size: number;
  localHeaderOffset: number;
}

/** Reads the central directory (handles ZIP64). Does not read entry data. */
export async function readZipDirectory(src: ByteSource): Promise<ZipEntry[]> {
  if (src.size < 22) throw new ZipFormatError('The file is too small to be a backup.');
  const tailLen = Math.min(src.size, 22 + 0xffff);
  const tailStart = src.size - tailLen;
  const tail = await src.read(tailStart, tailLen);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (readU32(tail, i) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipFormatError('This is not a backup file (no zip directory found). It may be incomplete.');
  let count = readU16(tail, eocd + 10);
  let cdSize = readU32(tail, eocd + 12);
  let cdOffset = readU32(tail, eocd + 16);
  if (count === U16 || cdSize === U32 || cdOffset === U32) {
    const locAbs = tailStart + eocd - 20;
    if (locAbs < 0) throw new ZipFormatError('zip64 locator missing');
    const loc = await src.read(locAbs, 20);
    if (readU32(loc, 0) !== SIG_ZIP64_LOCATOR) throw new ZipFormatError('zip64 locator missing');
    const z64 = await src.read(readU64(loc, 8), 56);
    if (readU32(z64, 0) !== SIG_ZIP64_EOCD) throw new ZipFormatError('zip64 directory missing');
    count = readU64(z64, 32);
    cdSize = readU64(z64, 40);
    cdOffset = readU64(z64, 48);
  }
  if (cdOffset + cdSize > src.size) throw new ZipFormatError('The backup file is incomplete (truncated).');
  const cd = await src.read(cdOffset, cdSize);
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || readU32(cd, p) !== SIG_CENTRAL) throw new ZipFormatError('The backup file directory is damaged.');
    const flags = readU16(cd, p + 8);
    const method = readU16(cd, p + 10);
    const crc = readU32(cd, p + 16);
    let compressedSize = readU32(cd, p + 20);
    let size = readU32(cd, p + 24);
    const nameLen = readU16(cd, p + 28);
    const extraLen = readU16(cd, p + 30);
    const commentLen = readU16(cd, p + 32);
    let localHeaderOffset = readU32(cd, p + 42);
    const nameBytes = cd.subarray(p + 46, p + 46 + nameLen);
    const extra = cd.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen);
    for (let e = 0; e + 4 <= extra.length; ) {
      const id = readU16(extra, e);
      const len = readU16(extra, e + 2);
      if (id === 0x0001) {
        let q = e + 4;
        if (size === U32) {
          size = readU64(extra, q);
          q += 8;
        }
        if (compressedSize === U32) {
          compressedSize = readU64(extra, q);
          q += 8;
        }
        if (localHeaderOffset === U32) localHeaderOffset = readU64(extra, q);
      }
      e += 4 + len;
    }
    entries.push({ name: utf8Decode(nameBytes), method, flags, crc, compressedSize, size, localHeaderOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Absolute offset of an entry's data (after its local header). */
export async function entryDataOffset(src: ByteSource, e: ZipEntry): Promise<number> {
  const h = await src.read(e.localHeaderOffset, 30);
  if (h.length < 30 || readU32(h, 0) !== SIG_LOCAL) throw new ZipFormatError(`The backup file is damaged near ${e.name}.`);
  return e.localHeaderOffset + 30 + readU16(h, 26) + readU16(h, 28);
}

export const DEFAULT_CHUNK = 1 << 20;

/**
 * Streams a STORED entry's bytes in chunks and verifies its CRC-32. `onChunk` gets each chunk (write it to disk).
 */
export async function readEntry(
  src: ByteSource,
  e: ZipEntry,
  onChunk: (chunk: Uint8Array) => Promise<void> | void,
  chunkSize = DEFAULT_CHUNK,
): Promise<void> {
  if (e.method !== 0) throw new ZipFormatError(`${e.name} is compressed; this backup file was modified by another program.`);
  if (e.flags & 0x1) throw new ZipFormatError('Encrypted backup files are not supported.');
  const start = await entryDataOffset(src, e);
  if (start + e.size > src.size) throw new ZipFormatError('The backup file is incomplete (truncated).');
  let crc = 0;
  let done = 0;
  while (done < e.size) {
    const chunk = await src.read(start + done, Math.min(chunkSize, e.size - done));
    if (chunk.length === 0) throw new ZipFormatError('The backup file is incomplete (truncated).');
    crc = crc32(chunk, crc);
    done += chunk.length;
    await onChunk(chunk);
  }
  if (crc !== e.crc) throw new ZipFormatError(`${e.name} is damaged (checksum mismatch).`);
}

/** Reads a whole (small) entry into memory, e.g. the manifest. */
export async function readEntryBytes(src: ByteSource, e: ZipEntry, maxBytes = 64 << 20): Promise<Uint8Array> {
  if (e.size > maxBytes) throw new ZipFormatError(`${e.name} is unexpectedly large.`);
  const out = new Uint8Array(e.size);
  let p = 0;
  await readEntry(src, e, (c) => {
    out.set(c, p);
    p += c.length;
  });
  return out;
}
