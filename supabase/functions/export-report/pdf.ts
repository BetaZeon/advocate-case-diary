import { PDFDocument, rgb, type PDFPage } from 'npm:pdf-lib@1.17.1';
import { displayCell, filterLine, fmtDateTimeIST, type ReportColumn, type ReportData } from './format.ts';
import { TextKit } from './fonts.ts';

/**
 * Text is drawn with embedded Noto Sans + Noto Sans Devanagari (see fonts.ts), so Hindi/Devanagari names,
 * ₹, en dashes and curly quotes render as typed. Only characters neither font covers become '?'.
 */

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
  cols: ReportColumn[], cells: string[][], tk: TextKit, avail: number, bodySize: number,
): number[] {
  if (cols.length === 0) return [];
  const pad = CELL_PAD * 2;
  const stats = cols.map((c, i) => {
    const ws = cells.map((r) => tk.width(r[i] ?? '', bodySize)).sort((a, b) => a - b);
    const max = ws.length ? ws[ws.length - 1]! : 0;
    const p90 = ws.length ? ws[Math.min(ws.length - 1, Math.floor(ws.length * 0.9))]! : 0;
    // headers may wrap onto two lines, so only the longest word must fit
    const headWord = Math.max(...c.label.split(/\s+/).map((w) => tk.width(w, HEAD_SIZE, true)));
    const head = tk.width(c.label, HEAD_SIZE, true);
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
export function wrapHeader(label: string, tk: TextKit, size: number, width: number): string[] {
  if (tk.width(label, size, true) <= width) return [label];
  const words = label.split(/\s+/);
  let line1 = '';
  let k = 0;
  for (; k < words.length; k++) {
    const next = line1 ? `${line1} ${words[k]}` : words[k]!;
    if (tk.width(next, size, true) > width) break;
    line1 = next;
  }
  if (!line1) return [tk.truncate(label, size, width, true)];
  const rest = words.slice(k).join(' ');
  return rest ? [line1, tk.truncate(rest, size, width, true)] : [line1];
}

export async function renderPdf(data: ReportData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const tk = await TextKit.create(doc);
  const title = tk.clean(data.title);
  doc.setTitle(title);
  doc.setAuthor('Advocate Case Management System');
  doc.setCreator('export-report edge function');
  doc.setCreationDate(new Date(data.generated_at));

  const cols = data.columns;
  const avail = PAGE_W - MARGIN * 2;
  const cells = data.rows.map((row) => cols.map((c) => tk.clean(displayCell(c, row[c.key]))));
  const labels = cols.map((c) => tk.clean(c.label));
  const BODY_SIZE = cols.length > 12 ? 7 : 8;
  const widths = columnWidths(cols.map((c, i) => ({ ...c, label: labels[i]! })), cells, tk, avail, BODY_SIZE);
  const headLines = labels.map((l, i) => wrapHeader(l, tk, HEAD_SIZE, widths[i]! - CELL_PAD * 2));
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
        const tw = tk.width(t, HEAD_SIZE, true);
        const tx = c.type === 'number' ? x + w - CELL_PAD - tw : x + CELL_PAD;
        // baseline: two-line headers stack from the top; single lines are vertically centred
        const ty = lines.length === 2 ? y - 11 - li * 9 : y - HEAD_H / 2 - HEAD_SIZE / 2 + 1.5;
        tk.draw(page, t, { x: tx, y: ty, size: HEAD_SIZE, bold: true, color: rgb(1, 1, 1) });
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
      tk.draw(page, tk.truncate(title, 16, avail, true), { x: MARGIN, y: y - 16, size: 16, bold: true, color: C_TEXT });
      y -= 30;
      tk.draw(page, tk.truncate(tk.clean(filterLine(data.filters)), 9, avail), { x: MARGIN, y, size: 9, color: C_MUTED });
      y -= 13;
      tk.draw(page, `Generated: ${fmtDateTimeIST(data.generated_at)}   |   Records: ${data.rows.length}`, {
        x: MARGIN, y, size: 9, color: C_MUTED,
      });
      y -= 12;
    } else {
      tk.draw(page, tk.truncate(`${title} (continued)`, 10, avail, true), { x: MARGIN, y: y - 10, size: 10, bold: true, color: C_TEXT });
      y -= 18;
    }
    drawHeaderRow();
  };

  newPage(true);

  if (cells.length === 0) {
    tk.draw(page, 'No records', { x: MARGIN + CELL_PAD, y: y - ROW_H + 4.5, size: 9, color: C_MUTED });
    y -= ROW_H;
  }

  cells.forEach((r, ri) => {
    if (y - ROW_H < MARGIN + FOOTER_H) newPage(false);
    if (ri % 2 === 1) page.drawRectangle({ x: MARGIN, y: y - ROW_H, width: avail, height: ROW_H, color: C_STRIPE });
    let x = MARGIN;
    cols.forEach((c, i) => {
      const w = widths[i]!;
      const t = tk.truncate(r[i]!, BODY_SIZE, w - CELL_PAD * 2);
      if (t) {
        const tw = tk.width(t, BODY_SIZE);
        const tx = c.type === 'number' ? x + w - CELL_PAD - tw : x + CELL_PAD;
        tk.draw(page, t, { x: tx, y: y - ROW_H + 4.5, size: BODY_SIZE, color: C_TEXT });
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
    const lw = tk.width(label, 8);
    p.drawLine({ start: { x: MARGIN, y: MARGIN + 12 }, end: { x: PAGE_W - MARGIN, y: MARGIN + 12 }, thickness: 0.5, color: C_RULE });
    tk.draw(p, tk.truncate(title, 8, avail - lw - 20), { x: MARGIN, y: MARGIN, size: 8, color: C_MUTED });
    tk.draw(p, label, { x: PAGE_W - MARGIN - lw, y: MARGIN, size: 8, color: C_MUTED });
  });

  return await doc.save();
}
