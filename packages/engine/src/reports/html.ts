/**
 * Printable HTML report (A4 landscape). Rendered to PDF by Platform.htmlToPdf (expo-print on the phone, Playwright in
 * the devserver); both are Chromium, so `thead` repeats per page and @page margin boxes give page numbers.
 * Every interpolated value is HTML-escaped; the document has no scripts.
 */
import type { ReportData } from '@cms/shared';
import { displayCell, filterLine, fmtDateTimeIST } from './format';

export function htmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** CSS string literal (for the @page footer `content`). */
function cssString(s: string): string {
  return `"${s.replace(/[\\"]/g, (m) => `\\${m}`).replace(/[\r\n\u2028\u2029]/g, ' ').replace(/</g, '\\3c ')}"`;
}

export const REPORT_FONT_STACK =
  "'Noto Sans', 'Noto Sans Devanagari', 'Nirmala UI', 'Kohinoor Devanagari', 'Devanagari Sangam MN', 'Mangal', Roboto, 'Segoe UI', Arial, sans-serif";

export function renderReportHtml(data: ReportData): string {
  const cols = data.columns;
  const title = htmlEscape(data.title);
  // short single-token text columns (case codes, numbers like "MACP 12/2025" are left to wrap) never break
  const tight = cols.map(
    (c) => c.type !== 'text' || data.rows.every((r) => r[c.key] == null || (!/\s/.test(String(r[c.key])) && String(r[c.key]).length <= 16)),
  );
  const cls = (c: (typeof cols)[number], i: number) => `${c.type === 'number' ? 'num' : c.type}${tight[i] ? ' nw' : ''}`;
  const head = cols
    .map((c) => `<th class="${c.type === 'number' ? 'num' : c.type}">${htmlEscape(c.label)}</th>`)
    .join('');
  const body = data.rows.length
    ? data.rows
        .map(
          (row) =>
            `<tr>${cols
              .map((c, i) => `<td class="${cls(c, i)}">${htmlEscape(displayCell(c, row[c.key]))}</td>`)
              .join('')}</tr>`,
        )
        .join('\n')
    : `<tr><td class="empty" colspan="${Math.max(cols.length, 1)}">No records</td></tr>`;
  const small = cols.length > 12;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
@page {
  size: A4 landscape;
  margin: 12mm 11mm 14mm 11mm;
  @bottom-left { content: ${cssString(data.title)}; font: 8pt ${REPORT_FONT_STACK}; color: #666; }
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 8pt ${REPORT_FONT_STACK}; color: #666; }
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: ${REPORT_FONT_STACK}; color: #1a1a1a; font-size: ${small ? '7pt' : '8pt'};
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
h1 { font-size: 16pt; margin: 0 0 6pt 0; }
.meta { color: #555; font-size: 9pt; margin: 0 0 2pt 0; }
.meta:last-of-type { margin-bottom: 8pt; }
table { width: 100%; border-collapse: collapse; }
thead { display: table-header-group; }
tr { break-inside: avoid; page-break-inside: avoid; }
th { background: #1f3a5f; color: #fff; font-weight: 700; text-align: left; vertical-align: middle;
  padding: 4pt; font-size: 8pt; }
td { padding: 3pt 4pt; border-bottom: 0.3pt solid #ccc; vertical-align: top; overflow-wrap: anywhere; }
tbody tr:nth-child(even) td { background: #f2f5f9; }
.num { text-align: right; white-space: nowrap; }
td.nw { white-space: nowrap; overflow-wrap: normal; }
td.empty { color: #666; font-style: italic; }
</style>
</head>
<body>
<h1>${title}</h1>
<p class="meta">${htmlEscape(filterLine(data.filters))}</p>
<p class="meta">Generated: ${htmlEscape(fmtDateTimeIST(data.generated_at))}   |   Records: ${data.rows.length}</p>
<table>
<thead><tr>${head}</tr></thead>
<tbody>
${body}
</tbody>
</table>
</body>
</html>
`;
}
