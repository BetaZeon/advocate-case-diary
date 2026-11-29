import ExcelJS from 'npm:exceljs@4.4.0';
import { displayCell, filterLine, fmtDateTimeIST, parseDateOnly, toNumber, type ReportData } from './format.ts';

const HEADER_FILL = 'FF1F3A5F';
const HEADER_FONT = 'FFFFFFFF';
const STRIPE_FILL = 'FFF2F5F9';

/** Excel sheet names: max 31 chars, none of : \ / ? * [ ] */
export function sheetName(title: string): string {
  return title.replace(/[:\\/?*[\]]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Report';
}

export async function renderXlsx(data: ReportData): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Advocate Case Management System';
  wb.created = new Date(data.generated_at);
  const ws = wb.addWorksheet(sheetName(data.title), {
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  const cols = data.columns;
  const nCols = Math.max(cols.length, 1);

  // Row 1: title
  ws.getCell(1, 1).value = data.title;
  ws.getCell(1, 1).font = { bold: true, size: 14 };
  if (nCols > 1) ws.mergeCells(1, 1, 1, nCols);
  ws.getRow(1).height = 22;

  // Row 2: filters + generated-at
  ws.getCell(2, 1).value = `${filterLine(data.filters)}  |  Generated: ${fmtDateTimeIST(data.generated_at)}`;
  ws.getCell(2, 1).font = { italic: true, size: 9, color: { argb: 'FF555555' } };
  if (nCols > 1) ws.mergeCells(2, 1, 2, nCols);

  // Row 4: header
  const HEADER_ROW = 4;
  const header = ws.getRow(HEADER_ROW);
  cols.forEach((c, i) => {
    const cell = header.getCell(i + 1);
    cell.value = c.label;
    cell.font = { bold: true, color: { argb: HEADER_FONT } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
    cell.alignment = { vertical: 'middle', horizontal: c.type === 'number' ? 'right' : 'left', wrapText: true };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FF999999' } } };
  });
  header.height = 20;

  const widths = cols.map((c) => Math.max(c.label.length, 6));

  if (data.rows.length === 0) {
    const r = ws.getRow(HEADER_ROW + 1);
    r.getCell(1).value = 'No records';
    r.getCell(1).font = { italic: true, color: { argb: 'FF777777' } };
    if (nCols > 1) ws.mergeCells(HEADER_ROW + 1, 1, HEADER_ROW + 1, nCols);
  }

  data.rows.forEach((row, ri) => {
    const r = ws.getRow(HEADER_ROW + 1 + ri);
    cols.forEach((c, ci) => {
      const cell = r.getCell(ci + 1);
      const raw = row[c.key];
      if (c.type === 'date') {
        const d = parseDateOnly(raw);
        cell.value = d ?? (raw == null ? null : String(raw));
        if (d) cell.numFmt = 'dd-mmm-yyyy';
      } else if (c.type === 'number') {
        const n = toNumber(raw);
        cell.value = n ?? (raw == null ? null : String(raw));
        cell.numFmt = Number.isInteger(n ?? 0) ? '#,##0' : '#,##0.00';
        cell.alignment = { horizontal: 'right' };
      } else {
        cell.value = raw == null ? null : String(raw);
      }
      if (ri % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: STRIPE_FILL } };
      const len = displayCell(c, raw).length;
      if (len > widths[ci]!) widths[ci] = len;
    });
  });

  // autofit-ish widths (Excel width ≈ characters); clamp so long titles don't blow up the sheet
  ws.columns.forEach((col, i) => {
    if (i < widths.length) col.width = Math.min(Math.max(widths[i]! + 2, 10), 60);
  });

  ws.views = [{ state: 'frozen', xSplit: 0, ySplit: HEADER_ROW, topLeftCell: `A${HEADER_ROW + 1}`, activeCell: `A${HEADER_ROW + 1}` }];
  if (cols.length > 0 && data.rows.length > 0) {
    ws.autoFilter = { from: { row: HEADER_ROW, column: 1 }, to: { row: HEADER_ROW + data.rows.length, column: cols.length } };
  }
  ws.headerFooter.oddFooter = '&LPage &P of &N&R' + data.title.replace(/&/g, '&&');
  ws.pageSetup.printTitlesRow = `${HEADER_ROW}:${HEADER_ROW}`;

  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}
