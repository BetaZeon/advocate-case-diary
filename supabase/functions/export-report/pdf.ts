import { PDFDocument, PDFFont, rgb, StandardFonts, type PDFPage } from 'npm:pdf-lib@1.17.1';
import { displayCell, filterLine, fmtDateTimeIST, type ReportColumn, type ReportData } from './format.ts';

/**
 * LIMITATION: the PDF uses the built-in Helvetica font (WinAnsi encoding) so no font file has to be
 * bundled. Characters outside WinAnsi (e.g. Devanagari/Hindi names) cannot be drawn and are replaced
 * with '?'. The XLSX export keeps the original Unicode text. Embedding a Unicode TTF (e.g. Noto Sans
 * Devanagari via @pdf-lib/fontkit) would lift this limit at the cost of a larger function bundle.
 */
const REPLACEMENTS: [RegExp, string][] = [
  [/[‐-―−]/g, '-'], // hyphens, en/em dashes, minus
  [/[‘’‚′]/g, "'"],
  [/[“”„″]/g, '"'],
  [/…/g, '...'],
  [/₹/g, 'Rs.'],
  [/[  -​  　]/g, ' '],
  [/[\r\n\t]+/g, ' '],
];
// WinAnsi = printable ASCII + Latin-1 supplement + these CP1252 extras
const CP1252_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');

export function sanitizeWinAnsi(input: string): string {
  let s = input;
  for (const [re, to] of REPLACEMENTS) s = s.replace(re, to);
  let out = '';
  let lastQ = false;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    let keep = (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || CP1252_EXTRA.has(ch);
    let rep = ch;
    if (!keep) {
      // try stripping diacritics (e.g. 'ā' → 'a')
      const base = ch.normalize('NFKD').replace(/[̀-ͯ]/g, '');
      if (base && [...base].every((b) => b.codePointAt(0)! >= 0x20 && b.codePointAt(0)! <= 0x7e)) {
        keep = true;
        rep = base;
      }
    }
    if (keep) {
      out += rep;
      lastQ = false;
    } else if (!lastQ) {
      // collapse runs of unsupported chars (combining marks included) to one '?'
      out += '?';
      lastQ = true;
    }
  }
  return out;
}

export function truncate(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  const ell = '...';
  const ellW = font.widthOfTextAtSize(ell, size);
  if (ellW > maxWidth) return '';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (font.widthOfTextAtSize(text.slice(0, mid), size) + ellW <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo).trimEnd() + ell;
}

const PAGE_W = 841.89; // A4 landscape
const PAGE_H = 595.28;
const MARGIN = 32;
const HEAD_SIZE = 8;
const ROW_H = 15;
const CELL_PAD = 4;
const FOOTER_H = 22;

const C_HEADER = rgb(0.122, 0.227, 0.373);
const C_STRIPE = rgb(0.949, 0.961, 0.976);
const C_TEXT = rgb(0.1, 0.1, 0.1);
const C_MUTED = rgb(0.4, 0.4, 0.4);
const C_RULE = rgb(0.8, 0.8, 0.8);

/**
 * Column widths proportional to content. Short columns (dates, numbers, codes) get their full content
 * width so they are never truncated; the remaining width is shared by long text columns in proportion
 * to their 90th-percentile content width. Falls back to pure proportional scaling when space is tight.
 */
export function columnWidths(
  cols: ReportColumn[], cells: string[][], font: PDFFont, bold: PDFFont, avail: number, bodySize: number,
): number[] {
  if (cols.length === 0) return [];
  const pad = CELL_PAD * 2;
  const stats = cols.map((c, i) => {
    const ws = cells.map((r) => font.widthOfTextAtSize(r[i] ?? '', bodySize)).sort((a, b) => a - b);
    const max = ws.length ? ws[ws.length - 1]! : 0;
    const p90 = ws.length ? ws[Math.min(ws.length - 1, Math.floor(ws.length * 0.9))]! : 0;
    // headers may wrap onto two lines, so only the longest word must fit
    const headWord = Math.max(...c.label.split(/\s+/).map((w) => bold.widthOfTextAtSize(w, HEAD_SIZE)));
    const head = bold.widthOfTextAtSize(c.label, HEAD_SIZE);
    return { max, p90, head, headWord };
  });
  const full = stats.map((s) => Math.max(s.max, s.headWord, 20) + pad + 1); // +1: float headroom
  const fullSum = full.reduce((a, b) => a + b, 0);
  if (fullSum <= avail) {
    // everything fits: grow columns (towards single-line headers first) to fill the page
    const want = stats.map((s, i) => Math.max(full[i]!, Math.min(s.head + pad, full[i]! * 2)));
    const wantSum = want.reduce((a, b) => a + b, 0);
    const base = wantSum <= avail ? want : full;
    const sum = base.reduce((a, b) => a + b, 0);
    return base.map((w) => (w * avail) / sum);
  }
  // strategy 1: short text + dates + numbers fixed; strategy 2: only dates + numbers fixed
  const strategies: [(c: ReportColumn, i: number) => boolean, number][] = [
    [(c, i) => c.type !== 'text' || full[i]! <= 80, 45],
    [(c) => c.type !== 'text' || c.key === 'case_code', 28],
  ];
  for (const [isFixed, minFlex] of strategies) {
    const fixed = cols.map((c, i) => isFixed(c, i));
    const fixedSum = full.reduce((a, w, i) => a + (fixed[i] ? w : 0), 0);
    const flex = cols.map((_, i) => i).filter((i) => !fixed[i]);
    const remaining = avail - fixedSum;
    if (!flex.length || remaining < minFlex * flex.length) continue;
    const nat = flex.map((i) => Math.min(Math.max(stats[i]!.p90, stats[i]!.headWord) + pad, 260));
    const natSum = nat.reduce((a, b) => a + b, 0);
    // proportional share with a floor, never wider than the column's full content
    let fw = nat.map((n) => Math.max((n * remaining) / natSum, minFlex));
    const fwSum = fw.reduce((a, b) => a + b, 0);
    fw = fw.map((w) => (w * remaining) / fwSum);
    const out = [...full];
    flex.forEach((i, k) => (out[i] = fw[k]!));
    return out;
  }
  // too many columns: proportional scaling of full widths with a small minimum
  const MIN = Math.min(30, avail / cols.length);
  const scaled = full.map((w) => Math.max((w * avail) / fullSum, MIN));
  const sum = scaled.reduce((a, b) => a + b, 0);
  return scaled.map((w) => (w * avail) / sum);
}

/** Splits a header label into at most two lines that fit `width` (second line truncated). */
export function wrapHeader(label: string, font: PDFFont, size: number, width: number): string[] {
  if (font.widthOfTextAtSize(label, size) <= width) return [label];
  const words = label.split(/\s+/);
  let line1 = '';
  let k = 0;
  for (; k < words.length; k++) {
    const next = line1 ? `${line1} ${words[k]}` : words[k]!;
    if (font.widthOfTextAtSize(next, size) > width) break;
    line1 = next;
  }
  if (!line1) return [truncate(label, font, size, width)];
  const rest = words.slice(k).join(' ');
  return rest ? [line1, truncate(rest, font, size, width)] : [line1];
}

export async function renderPdf(data: ReportData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const title = sanitizeWinAnsi(data.title);
  doc.setTitle(title);
  doc.setAuthor('Advocate Case Management System');
  doc.setCreator('export-report edge function');
  doc.setCreationDate(new Date(data.generated_at));

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const cols = data.columns;
  const avail = PAGE_W - MARGIN * 2;
  const cells = data.rows.map((row) => cols.map((c) => sanitizeWinAnsi(displayCell(c, row[c.key]))));
  const labels = cols.map((c) => sanitizeWinAnsi(c.label));
  const BODY_SIZE = cols.length > 12 ? 7 : 8;
  const widths = columnWidths(cols.map((c, i) => ({ ...c, label: labels[i]! })), cells, font, bold, avail, BODY_SIZE);
  const headLines = labels.map((l, i) => wrapHeader(l, bold, HEAD_SIZE, widths[i]! - CELL_PAD * 2));
  const HEAD_H = headLines.some((l) => l.length > 1) ? ROW_H + 9 : ROW_H;

  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;

  const drawHeaderRow = () => {
    page.drawRectangle({ x: MARGIN, y: y - HEAD_H, width: avail, height: HEAD_H, color: C_HEADER });
    let x = MARGIN;
    cols.forEach((c, i) => {
      const w = widths[i]!;
      const lines = headLines[i]!;
      lines.forEach((t, li) => {
        const tw = bold.widthOfTextAtSize(t, HEAD_SIZE);
        const tx = c.type === 'number' ? x + w - CELL_PAD - tw : x + CELL_PAD;
        // baseline: two-line headers stack from the top; single lines are vertically centred
        const ty = lines.length === 2 ? y - 11 - li * 9 : y - HEAD_H / 2 - HEAD_SIZE / 2 + 1.5;
        page.drawText(t, { x: tx, y: ty, size: HEAD_SIZE, font: bold, color: rgb(1, 1, 1) });
      });
      x += w;
    });
    y -= HEAD_H;
  };

  const newPage = (first: boolean) => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    pages.push(page);
    y = PAGE_H - MARGIN;
    if (first) {
      page.drawText(title, { x: MARGIN, y: y - 16, size: 16, font: bold, color: C_TEXT });
      y -= 30;
      page.drawText(truncate(sanitizeWinAnsi(filterLine(data.filters)), font, 9, avail), { x: MARGIN, y, size: 9, font, color: C_MUTED });
      y -= 13;
      page.drawText(`Generated: ${fmtDateTimeIST(data.generated_at)}   |   Records: ${data.rows.length}`, {
        x: MARGIN, y, size: 9, font, color: C_MUTED,
      });
      y -= 12;
    } else {
      page.drawText(truncate(`${title} (continued)`, bold, 10, avail), { x: MARGIN, y: y - 10, size: 10, font: bold, color: C_TEXT });
      y -= 18;
    }
    drawHeaderRow();
  };

  newPage(true);

  if (cells.length === 0) {
    page.drawText('No records', { x: MARGIN + CELL_PAD, y: y - ROW_H + 4.5, size: 9, font, color: C_MUTED });
    y -= ROW_H;
  }

  cells.forEach((r, ri) => {
    if (y - ROW_H < MARGIN + FOOTER_H) newPage(false);
    if (ri % 2 === 1) page.drawRectangle({ x: MARGIN, y: y - ROW_H, width: avail, height: ROW_H, color: C_STRIPE });
    let x = MARGIN;
    cols.forEach((c, i) => {
      const w = widths[i]!;
      const t = truncate(r[i]!, font, BODY_SIZE, w - CELL_PAD * 2);
      if (t) {
        const tw = font.widthOfTextAtSize(t, BODY_SIZE);
        const tx = c.type === 'number' ? x + w - CELL_PAD - tw : x + CELL_PAD;
        page.drawText(t, { x: tx, y: y - ROW_H + 4.5, size: BODY_SIZE, font, color: C_TEXT });
      }
      x += w;
    });
    page.drawLine({ start: { x: MARGIN, y: y - ROW_H }, end: { x: MARGIN + avail, y: y - ROW_H }, thickness: 0.3, color: C_RULE });
    y -= ROW_H;
  });

  // footers: title left, "Page x of y" right
  const n = pages.length;
  pages.forEach((p, i) => {
    const label = `Page ${i + 1} of ${n}`;
    const lw = font.widthOfTextAtSize(label, 8);
    p.drawLine({ start: { x: MARGIN, y: MARGIN + 12 }, end: { x: PAGE_W - MARGIN, y: MARGIN + 12 }, thickness: 0.5, color: C_RULE });
    p.drawText(truncate(title, font, 8, avail - lw - 20), { x: MARGIN, y: MARGIN, size: 8, font, color: C_MUTED });
    p.drawText(label, { x: PAGE_W - MARGIN - lw, y: MARGIN, size: 8, font, color: C_MUTED });
  });

  return await doc.save();
}
