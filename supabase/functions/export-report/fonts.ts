/**
 * Unicode text for the PDF renderer.
 *
 * Fonts: Noto Sans (Latin subset incl. ₹ and typographic punctuation) + Noto Sans Devanagari, Regular/Bold,
 * all SIL OFL 1.1 (fonts/OFL-*.txt). Strings are split into script runs and each run uses a font that covers it,
 * so mixed Hindi/English cells work; characters neither font covers become '?'.
 *
 * Shaping: HarfBuzz (npm:harfbuzzjs, WebAssembly). pdf-lib's own path (fontkit `layout`) is unusable here:
 * fontkit's Indic shaper needs a global `regeneratorRuntime` that npm code in the Deno edge runtime cannot see,
 * and pdf-lib ignores GPOS positioning (mark offsets, kerning) anyway. So every glyph HarfBuzz returns is placed
 * explicitly (text matrix per glyph = pen position + x/y offset), which renders conjuncts (क्ष, त्र, श्र),
 * the reordered ि matra, reph and above/below-base marks correctly.
 *
 * Embedding: pdf-lib's fontkit subset embedder (only used glyphs are written; fontkit is used for parsing and
 * subsetting only, never for layout). Font bytes and HarfBuzz faces are loaded once per isolate.
 */
import {
  PDFHexString,
  beginText,
  endText,
  popGraphicsState,
  pushGraphicsState,
  setFillingRgbColor,
  setFontAndSize,
  setTextMatrix,
  showText,
  type PDFDocument,
  type PDFFont,
  type PDFName,
  type PDFPage,
  type RGB,
} from 'npm:pdf-lib@1.17.1';
import fontkit from 'npm:@pdf-lib/fontkit@1.1.1';

const FONT_FILES = {
  latin: 'NotoSans-Regular-LatinSubset.ttf',
  latinBold: 'NotoSans-Bold-LatinSubset.ttf',
  deva: 'NotoSansDevanagari-Regular.ttf',
  devaBold: 'NotoSansDevanagari-Bold.ttf',
} as const;
export type FontKey = keyof typeof FONT_FILES;
const KEYS = Object.keys(FONT_FILES) as FontKey[];

// deno-lint-ignore no-explicit-any
type Hb = any;
interface Shaper { hbFont: Hb; upem: number }
interface Loaded { bytes: Record<FontKey, Uint8Array>; shapers: Record<FontKey, Shaper>; hb: Hb }

let loading: Promise<Loaded> | null = null;

/** Font bytes + HarfBuzz faces, created once per isolate. */
export function loadFonts(): Promise<Loaded> {
  loading ??= (async () => {
    const [hb, ...files] = await Promise.all([
      import('npm:harfbuzzjs@1.6.4'),
      ...KEYS.map((k) => Deno.readFile(new URL(`./fonts/${FONT_FILES[k]}`, import.meta.url))),
    ]);
    const bytes = {} as Record<FontKey, Uint8Array>;
    const shapers = {} as Record<FontKey, Shaper>;
    KEYS.forEach((k, i) => {
      const b = files[i] as Uint8Array;
      bytes[k] = b;
      const face = new hb.Face(new hb.Blob(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
      shapers[k] = { hbFont: new hb.Font(face), upem: face.upem };
    });
    return { bytes, shapers, hb };
  })();
  loading.catch(() => (loading = null));
  return loading;
}

/** Devanagari block, Devanagari Extended, Vedic Extensions, ZWNJ/ZWJ. */
export function isDevanagari(cp: number): boolean {
  return (cp >= 0x0900 && cp <= 0x097f) || (cp >= 0xa8e0 && cp <= 0xa8ff) || (cp >= 0x1cd0 && cp <= 0x1cff) || cp === 0x200c || cp === 0x200d;
}

export interface Run { text: string; deva: boolean }

/**
 * Splits text into script runs. Spaces, digits and punctuation continue a Devanagari run when that font has them,
 * so "राम कुमार" is shaped as one run.
 */
export function splitRuns(text: string, devaHas: (cp: number) => boolean): Run[] {
  const runs: Run[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    let deva = isDevanagari(cp);
    const prev = runs[runs.length - 1];
    if (!deva && prev?.deva && !/\p{L}/u.test(ch) && devaHas(cp)) deva = true;
    if (prev && prev.deva === deva) prev.text += ch;
    else runs.push({ text: ch, deva });
  }
  return runs;
}

interface ShapedGlyph { gid: number; xa: number; xo: number; yo: number }
interface Shaped { glyphs: ShapedGlyph[]; advance: number } // font units

interface SubsetEmbedder {
  font: { getGlyph(id: number): { id: number }; hasGlyphForCodePoint(cp: number): boolean };
  subset: { includeGlyph(g: unknown): number };
  glyphs: unknown[];
  glyphIdMap: Map<number, number>;
  glyphCache: { invalidate(): void };
}

const WHITESPACE = /[\r\n\t  -​  　]+/g;

export class TextKit {
  private readonly shapeCache = new Map<string, Shaped>();
  private readonly pageKeys = new WeakMap<PDFPage, Map<FontKey, PDFName>>();

  private constructor(
    private readonly loaded: Loaded,
    private readonly pdfFonts: Record<FontKey, PDFFont>,
  ) {}

  static async create(doc: PDFDocument): Promise<TextKit> {
    doc.registerFontkit(fontkit);
    const loaded = await loadFonts();
    const embedded = await Promise.all(KEYS.map((k) => doc.embedFont(loaded.bytes[k], { subset: true })));
    const pdfFonts = {} as Record<FontKey, PDFFont>;
    KEYS.forEach((k, i) => (pdfFonts[k] = embedded[i]!));
    return new TextKit(loaded, pdfFonts);
  }

  private embedder(k: FontKey): SubsetEmbedder {
    return (this.pdfFonts[k] as unknown as { embedder: SubsetEmbedder }).embedder;
  }

  private covers(k: FontKey, cp: number): boolean {
    return this.embedder(k).font.hasGlyphForCodePoint(cp);
  }

  /** Normalises whitespace and replaces characters no bundled font can draw with '?'. */
  clean(input: string): string {
    let out = '';
    for (const ch of input.normalize('NFC').replace(WHITESPACE, ' ')) {
      const cp = ch.codePointAt(0)!;
      if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) continue;
      const ok = isDevanagari(cp) ? cp === 0x200c || cp === 0x200d || this.covers('deva', cp) : this.covers('latin', cp);
      out += ok ? ch : '?';
    }
    return out;
  }

  private runs(text: string, bold: boolean): { key: FontKey; text: string }[] {
    return splitRuns(text, (cp) => this.covers('deva', cp)).map((r) => ({
      key: (r.deva ? (bold ? 'devaBold' : 'deva') : bold ? 'latinBold' : 'latin') as FontKey,
      text: r.text,
    }));
  }

  private shape(key: FontKey, text: string): Shaped {
    const ck = `${key}\u0000${text}`;
    const hit = this.shapeCache.get(ck);
    if (hit) return hit;
    const { hb } = this.loaded;
    const buf = new hb.Buffer();
    try {
      buf.addText(text);
      buf.guessSegmentProperties();
      hb.shape(this.loaded.shapers[key].hbFont, buf);
      const infos = buf.getGlyphInfos() as { codepoint: number }[];
      const pos = buf.getGlyphPositions() as { xAdvance: number; xOffset: number; yOffset: number }[];
      let advance = 0;
      const glyphs = infos.map((g, i) => {
        const p = pos[i]!;
        advance += p.xAdvance;
        return { gid: g.codepoint, xa: p.xAdvance, xo: p.xOffset, yo: p.yOffset };
      });
      const shaped = { glyphs, advance };
      if (this.shapeCache.size > 20_000) this.shapeCache.clear();
      this.shapeCache.set(ck, shaped);
      return shaped;
    } finally {
      buf.destroy?.();
    }
  }

  width(text: string, size: number, bold = false): number {
    let w = 0;
    for (const r of this.runs(text, bold)) w += (this.shape(r.key, r.text).advance * size) / this.loaded.shapers[r.key].upem;
    return w;
  }

  private fontName(page: PDFPage, key: FontKey): PDFName {
    let m = this.pageKeys.get(page);
    if (!m) this.pageKeys.set(page, (m = new Map()));
    let name = m.get(key);
    if (!name) {
      const f = this.pdfFonts[key];
      name = page.node.newFontDictionary(f.name, f.ref);
      m.set(key, name);
    }
    return name;
  }

  /** Adds a glyph to the font subset and returns its subset glyph id. */
  private subsetId(key: FontKey, gid: number): number {
    const e = this.embedder(key);
    const known = e.glyphIdMap.get(gid);
    if (known !== undefined) return known;
    const glyph = e.font.getGlyph(gid);
    const sid = e.subset.includeGlyph(glyph);
    e.glyphs[sid - 1] = glyph;
    e.glyphIdMap.set(gid, sid);
    e.glyphCache.invalidate();
    return sid;
  }

  draw(page: PDFPage, text: string, o: { x: number; y: number; size: number; bold?: boolean; color: RGB }): void {
    if (!text) return;
    const ops = [pushGraphicsState(), setFillingRgbColor(o.color.red, o.color.green, o.color.blue), beginText()];
    let x = o.x;
    for (const r of this.runs(text, !!o.bold)) {
      const s = o.size / this.loaded.shapers[r.key].upem;
      ops.push(setFontAndSize(this.fontName(page, r.key), o.size));
      for (const g of this.shape(r.key, r.text).glyphs) {
        const sid = this.subsetId(r.key, g.gid);
        ops.push(setTextMatrix(1, 0, 0, 1, x + g.xo * s, o.y + g.yo * s));
        ops.push(showText(PDFHexString.of(sid.toString(16).padStart(4, '0'))));
        x += g.xa * s;
      }
    }
    ops.push(endText(), popGraphicsState());
    page.pushOperators(...ops);
  }

  /** Truncates with '...' to fit maxWidth, cutting only at grapheme-cluster boundaries (never inside a conjunct). */
  truncate(text: string, size: number, maxWidth: number, bold = false): string {
    if (this.width(text, size, bold) <= maxWidth) return text;
    const ell = '...';
    const ellW = this.width(ell, size, bold);
    if (ellW > maxWidth) return '';
    const clusters = graphemes(text);
    let lo = 0;
    let hi = clusters.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (this.width(clusters.slice(0, mid).join(''), size, bold) + ellW <= maxWidth) lo = mid;
      else hi = mid - 1;
    }
    return clusters.slice(0, lo).join('').trimEnd() + ell;
  }
}

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('hi', { granularity: 'grapheme' }) : null;

/** Grapheme clusters; Devanagari conjuncts joined by a virama (or ZWJ) are kept together. */
export function graphemes(text: string): string[] {
  const base = segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text);
  const out: string[] = [];
  for (const g of base) {
    const prev = out[out.length - 1];
    if (prev && (prev.endsWith('्') || prev.endsWith('‍'))) out[out.length - 1] = prev + g;
    else out.push(g);
  }
  return out;
}
