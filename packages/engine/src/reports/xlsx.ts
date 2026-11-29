/**
 * Minimal XLSX (SpreadsheetML) writer: one sheet, title rows, filter line, styled header, typed cells, column widths,
 * frozen header, autofilter, print setup. Pure TS on top of fflate's zipSync, so it runs in Hermes.
 * Layout mirrors supabase/functions/export-report/xlsx.ts (exceljs).
 */
import { strToU8, zipSync, type Zippable } from 'fflate';
import type { ReportData } from '@cms/shared';
import { displayCell, filterLine, fmtDateTimeIST, parseDateOnly, toNumber } from './format';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const HEADER_ROW = 4;

/** Excel sheet names: max 31 chars, none of : \ / ? * [ ] */
export function sheetName(title: string): string {
  return title.replace(/[:\\/?*[\]]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Report';
}

/** 0-based column index → 'A', 'B', …, 'AA'. */
export function colLetter(i: number): string {
  let n = i + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Escape for XML text/attributes and drop characters XML 1.0 forbids (control chars, lone surrogates). */
export function xmlEscape(s: string): string {
  return stripInvalidXmlChars(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Removes XML-invalid control characters and lone surrogates (no regex lookbehind, for older Hermes). */
export function stripInvalidXmlChars(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const n = s.charCodeAt(i + 1);
      if (n >= 0xdc00 && n <= 0xdfff) {
        out += s[i]! + s[i + 1]!;
        i++;
      }
      continue;
    }
    if (c >= 0xdc00 && c <= 0xdfff) continue;
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0xfffe || c === 0xffff) continue;
    out += s[i]!;
  }
  return out;
}

/** Days since 1899-12-30 (Excel 1900 date system serial) for a UTC-midnight date. */
export function excelSerial(d: Date): number {
  return Math.round((d.getTime() - Date.UTC(1899, 11, 30)) / 86400000);
}

// cellXfs indexes (see STYLES below)
const S = {
  default: 0,
  title: 1,
  filters: 2,
  header: 3,
  headerRight: 4,
  text: 5,
  date: 6,
  int: 7,
  dec: 8,
  noRecords: 9,
  // striped variants = base + 5 (text..dec)
} as const;
const STRIPE_OFFSET = 5; // text 5→10, date 6→11, int 7→12, dec 8→13

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="dd-mmm-yyyy"/></numFmts>
<fonts count="5">
<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font>
<font><i/><sz val="9"/><color rgb="FF555555"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>
<font><i/><sz val="11"/><color rgb="FF777777"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="4">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF1F3A5F"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF2F5F9"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left/><right/><top/><bottom style="thin"><color rgb="FF999999"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="14">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right"/></xf>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/>
<xf numFmtId="164" fontId="0" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>
<xf numFmtId="3" fontId="0" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1" applyAlignment="1"><alignment horizontal="right"/></xf>
<xf numFmtId="4" fontId="0" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1" applyAlignment="1"><alignment horizontal="right"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
<dxfs count="0"/>
<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>
</styleSheet>`;

class SharedStrings {
  private map = new Map<string, number>();
  readonly list: string[] = [];
  count = 0;
  index(s: string): number {
    this.count++;
    let i = this.map.get(s);
    if (i === undefined) {
      i = this.list.length;
      this.list.push(s);
      this.map.set(s, i);
    }
    return i;
  }
  xml(): string {
    const items = this.list.map((s) => {
      const keep = /^\s|\s$|\n/.test(s) ? ' xml:space="preserve"' : '';
      return `<si><t${keep}>${xmlEscape(s)}</t></si>`;
    });
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${this.count}" uniqueCount="${this.list.length}">` +
      items.join('') +
      '</sst>'
    );
  }
}

/** Visual width of a string in "characters" (wide CJK counts double; combining marks count zero). */
function textWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if ((c >= 0x0300 && c <= 0x036f) || (c >= 0x0900 && c <= 0x0903) || (c >= 0x093a && c <= 0x094f) || (c >= 0x0951 && c <= 0x0957) || (c >= 0x0962 && c <= 0x0963)) continue; // Devanagari matras/virama
    w += c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xff60)) ? 2 : 1;
  }
  return w;
}

function quoteSheet(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

export function renderXlsx(data: ReportData): Uint8Array {
  const cols = data.columns;
  const nCols = Math.max(cols.length, 1);
  const lastCol = colLetter(nCols - 1);
  const sst = new SharedStrings();
  const name = sheetName(data.title);
  const rowsXml: string[] = [];
  const merges: string[] = [];

  const strCell = (ref: string, s: string, style: number) => `<c r="${ref}" s="${style}" t="s"><v>${sst.index(s)}</v></c>`;

  // Row 1: title; row 2: filters + generated time
  rowsXml.push(`<row r="1" ht="22" customHeight="1">${strCell('A1', data.title, S.title)}</row>`);
  rowsXml.push(
    `<row r="2">${strCell('A2', `${filterLine(data.filters)}  |  Generated: ${fmtDateTimeIST(data.generated_at)}`, S.filters)}</row>`,
  );
  if (nCols > 1) merges.push(`A1:${lastCol}1`, `A2:${lastCol}2`);

  // Row 4: header
  const head = cols
    .map((c, i) => strCell(`${colLetter(i)}${HEADER_ROW}`, c.label, c.type === 'number' ? S.headerRight : S.header))
    .join('');
  rowsXml.push(`<row r="${HEADER_ROW}" ht="20" customHeight="1">${head}</row>`);

  const widths = cols.map((c) => Math.max(textWidth(c.label), 6));

  if (data.rows.length === 0) {
    const r = HEADER_ROW + 1;
    rowsXml.push(`<row r="${r}">${strCell(`A${r}`, 'No records', S.noRecords)}</row>`);
    if (nCols > 1) merges.push(`A${r}:${lastCol}${r}`);
  }

  data.rows.forEach((row, ri) => {
    const r = HEADER_ROW + 1 + ri;
    const stripe = ri % 2 === 1 ? STRIPE_OFFSET : 0;
    const cells: string[] = [];
    cols.forEach((c, ci) => {
      const ref = `${colLetter(ci)}${r}`;
      const raw = row[c.key];
      const len = textWidth(displayCell(c, raw));
      if (len > widths[ci]!) widths[ci] = len;
      if (raw == null || raw === '') {
        if (stripe) cells.push(`<c r="${ref}" s="${S.text + stripe}"/>`);
        return;
      }
      if (c.type === 'date') {
        const d = parseDateOnly(raw);
        if (d) cells.push(`<c r="${ref}" s="${S.date + stripe}"><v>${excelSerial(d)}</v></c>`);
        else cells.push(strCell(ref, String(raw), S.text + stripe));
      } else if (c.type === 'number') {
        const n = toNumber(raw);
        if (n !== null) cells.push(`<c r="${ref}" s="${(Number.isInteger(n) ? S.int : S.dec) + stripe}"><v>${n}</v></c>`);
        else cells.push(strCell(ref, String(raw), S.text + stripe));
      } else {
        cells.push(strCell(ref, String(raw), S.text + stripe));
      }
    });
    rowsXml.push(`<row r="${r}">${cells.join('')}</row>`);
  });

  const lastRow = Math.max(HEADER_ROW + data.rows.length, HEADER_ROW + 1);
  const colsXml = cols.length
    ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(Math.max(w + 2, 10), 60)}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const hasFilter = cols.length > 0 && data.rows.length > 0;
  const filterRef = `A${HEADER_ROW}:${colLetter(cols.length - 1)}${HEADER_ROW + data.rows.length}`;
  const top = `A${HEADER_ROW + 1}`;
  const footer = xmlEscape(`&LPage &P of &N&R${data.title.replace(/&/g, '&&')}`);

  const sheet =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
    `<dimension ref="A1:${lastCol}${lastRow}"/>` +
    `<sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="${HEADER_ROW}" topLeftCell="${top}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="${top}" sqref="${top}"/></sheetView></sheetViews>` +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    colsXml +
    `<sheetData>${rowsXml.join('')}</sheetData>` +
    (hasFilter ? `<autoFilter ref="${filterRef}"/>` : '') +
    (merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '') +
    '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/>' +
    '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>' +
    `<headerFooter><oddFooter>${footer}</oddFooter></headerFooter>` +
    '</worksheet>';

  const q = quoteSheet(name);
  const definedNames: string[] = [];
  if (hasFilter) {
    definedNames.push(
      `<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">${xmlEscape(`${q}!$A$${HEADER_ROW}:$${colLetter(cols.length - 1)}$${HEADER_ROW + data.rows.length}`)}</definedName>`,
    );
  }
  definedNames.push(`<definedName name="_xlnm.Print_Titles" localSheetId="0">${xmlEscape(`${q}!$${HEADER_ROW}:$${HEADER_ROW}`)}</definedName>`);

  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="16000"/></bookViews>' +
    `<sheets><sheet name="${xmlEscape(name)}" sheetId="1" r:id="rId1"/></sheets>` +
    `<definedNames>${definedNames.join('')}</definedNames>` +
    '</workbook>';

  const created = new Date(data.generated_at);
  const createdIso = (Number.isNaN(created.getTime()) ? new Date() : created).toISOString().replace(/\.\d{3}Z$/, 'Z');

  const files: Zippable = {
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
        '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
        '</Types>',
    ),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
        '</Relationships>',
    ),
    'docProps/core.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
        `<dc:title>${xmlEscape(data.title)}</dc:title>` +
        '<dc:creator>Advocate Case Management System</dc:creator>' +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${createdIso}</dcterms:created>` +
        `<dcterms:modified xsi:type="dcterms:W3CDTF">${createdIso}</dcterms:modified>` +
        '</cp:coreProperties>',
    ),
    'docProps/app.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
        '<Application>Advocate Case Management System</Application></Properties>',
    ),
    'xl/workbook.xml': strToU8(workbook),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>' +
        '</Relationships>',
    ),
    'xl/styles.xml': strToU8(STYLES),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
    'xl/sharedStrings.xml': strToU8(sst.xml()),
  };
  // Fixed mtime keeps output deterministic for identical input.
  return zipSync(files, { level: 6, mtime: new Date(Date.UTC(2020, 0, 1)) });
}
