import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { ReportData } from '@cms/shared';
import { renderReportFile, reportFileName } from '../export';
import { fmtNumber, todayIST } from '../format';
import { htmlEscape, renderReportHtml } from '../html';
import { colLetter, excelSerial, renderXlsx, sheetName } from '../xlsx';
import type { Platform } from '../../types';

const sample: ReportData = {
  title: 'Vakalatnama Pending',
  generated_at: '2026-11-29T18:40:00.000Z', // 30-Nov 00:10 IST
  filters: { from: '2026-01-01', to: '2026-03-31', company_id: null, company_name: 'Acme & <Sons> "General"' },
  columns: [
    { key: 'case_code', label: 'Case Code', type: 'text' },
    { key: 'claimant', label: 'Claimant', type: 'text' },
    { key: 'appointment_date', label: 'Appointment Date', type: 'date' },
    { key: 'days_pending', label: 'Days Pending', type: 'number' },
    { key: 'amount', label: 'Claim Amount', type: 'number' },
  ],
  rows: [
    { case_code: 'CMS-2026-00001', claimant: 'रामेश्वर प्रसाद', appointment_date: '2026-01-05', days_pending: 12, amount: 1234567.5 },
    { case_code: 'CMS-2026-00002', claimant: 'A & B <script>alert(1)</script>', appointment_date: null, days_pending: 0, amount: null },
    { case_code: 'CMS-2026-00003', claimant: '  leading space\u0001ctrl', appointment_date: 'not a date', days_pending: 'n/a', amount: 42 },
  ],
};

async function readBack(bytes: Uint8Array) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  return wb;
}

describe('format', () => {
  it('Indian number grouping', () => {
    expect(fmtNumber(1234567.5)).toBe('12,34,567.5');
    expect(fmtNumber(999)).toBe('999');
    expect(fmtNumber(-100000)).toBe('-1,00,000');
    expect(fmtNumber(null)).toBe('');
  });
  it('todayIST', () => {
    expect(todayIST(new Date('2026-11-29T18:40:00Z'))).toBe('2026-11-30');
  });
});

describe('xlsx writer', () => {
  it('helpers', () => {
    expect(colLetter(0)).toBe('A');
    expect(colLetter(25)).toBe('Z');
    expect(colLetter(26)).toBe('AA');
    expect(colLetter(701)).toBe('ZZ');
    expect(colLetter(702)).toBe('AAA');
    expect(excelSerial(new Date(Date.UTC(2026, 0, 5)))).toBe(46027);
    expect(excelSerial(new Date(Date.UTC(1900, 2, 1)))).toBe(61);
    expect(sheetName('A/B: [x]*?')).toBe('A-B- -x---');
    expect(sheetName('x'.repeat(40))).toHaveLength(31);
  });

  it('round-trips through exceljs with typed cells, styles, frozen header and autofilter', async () => {
    const bytes = renderXlsx(sample);
    const wb = await readBack(bytes);
    const ws = wb.worksheets[0]!;
    expect(ws.name).toBe('Vakalatnama Pending');
    expect(ws.getCell('A1').value).toBe('Vakalatnama Pending');
    expect(ws.getCell('A1').font?.bold).toBe(true);
    expect(String(ws.getCell('A2').value)).toContain('Acme & <Sons> "General"');
    expect(String(ws.getCell('A2').value)).toContain('Generated: 30-Nov-2026 00:10 IST');
    expect(ws.getRow(4).values).toEqual([undefined, 'Case Code', 'Claimant', 'Appointment Date', 'Days Pending', 'Claim Amount']);
    expect(ws.getCell('A4').font?.bold).toBe(true);
    expect(ws.getCell('A4').fill).toMatchObject({ type: 'pattern', pattern: 'solid' });
    expect(ws.getCell('B5').value).toBe('रामेश्वर प्रसाद');
    const d = ws.getCell('C5').value;
    expect(d).toBeInstanceOf(Date);
    expect((d as Date).toISOString().slice(0, 10)).toBe('2026-01-05');
    expect(ws.getCell('C5').numFmt).toBe('dd-mmm-yyyy');
    expect(ws.getCell('D5').value).toBe(12);
    expect(ws.getCell('E5').value).toBe(1234567.5);
    expect(ws.getCell('E5').numFmt).toBe('#,##0.00');
    expect(ws.getCell('D6').value).toBe(0);
    expect(ws.getCell('D6').numFmt).toBe('#,##0');
    expect(ws.getCell('B6').value).toBe('A & B <script>alert(1)</script>');
    expect(ws.getCell('C6').value).toBeNull();
    expect(ws.getCell('C7').value).toBe('not a date');
    expect(ws.getCell('D7').value).toBe('n/a');
    expect(ws.getCell('B7').value).toBe('  leading spacectrl');
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 4 });
    expect(ws.autoFilter).toBe('A4:E7');
    expect(ws.getColumn(2).width).toBeGreaterThanOrEqual(10);
    expect(ws.getColumn(2).width).toBeLessThanOrEqual(60);
    expect(ws.pageSetup.orientation).toBe('landscape');
    expect(ws.pageSetup.paperSize).toBe(9);
    expect(ws.model.merges).toEqual(expect.arrayContaining(['A1:E1', 'A2:E2']));
  });

  it('writes "No records" for an empty report and no autofilter', async () => {
    const bytes = renderXlsx({ ...sample, rows: [] });
    const ws = (await readBack(bytes)).worksheets[0]!;
    expect(ws.getCell('A5').value).toBe('No records');
    const xml = strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']!);
    expect(xml).not.toContain('<autoFilter');
  });

  it('produces well-formed XML parts', () => {
    const files = unzipSync(renderXlsx(sample));
    for (const k of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml', 'xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml']) {
      expect(files[k], k).toBeDefined();
    }
    const sst = strFromU8(files['xl/sharedStrings.xml']!);
    expect(sst).toContain('&lt;script&gt;');
    expect(sst).not.toContain('\u0001');
    expect(strFromU8(files['xl/workbook.xml']!)).toContain('_xlnm._FilterDatabase');
  });

  const soffice = ['/opt/homebrew/bin/soffice', '/usr/bin/soffice', '/Applications/LibreOffice.app/Contents/MacOS/soffice'].find((p) =>
    existsSync(p),
  );
  it.skipIf(!soffice || process.env.SKIP_SOFFICE)('converts with LibreOffice headless to CSV', () => {
    const dir = mkdtempSync(join(tmpdir(), 'xlsx-lo-'));
    const file = join(dir, 'vakalatnama_pending.xlsx');
    writeFileSync(file, renderXlsx(sample));
    const r = spawnSync(soffice!, ['--headless', `-env:UserInstallation=file://${dir}/profile`, '--convert-to', 'csv', '--outdir', dir, file], {
      timeout: 120_000,
      encoding: 'utf8',
    });
    expect(r.status, r.stderr).toBe(0);
    const csv = readFileSync(join(dir, 'vakalatnama_pending.csv'), 'utf8');
    expect(csv).toContain('Case Code,Claimant,Appointment Date,Days Pending,Claim Amount');
    expect(csv).toContain('रामेश्वर प्रसाद');
    // the date cell is a real date (rendered as a date, not the serial 46027) and numbers stay numeric
    expect(csv).toMatch(/CMS-2026-00001,रामेश्वर प्रसाद,(05\/01\/2026|01\/05\/2026|05-Jan-2026),12,"?1,?234,?567\.50?"?/);
    expect(csv).not.toContain('46027');
  }, 130_000);
});

describe('html report', () => {
  it('escapes everything and includes layout essentials', () => {
    const html = renderReportHtml({ ...sample, title: 'T </style><script>x</script>' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('Acme &amp; &lt;Sons&gt; &quot;General&quot;');
    expect(html).toContain('size: A4 landscape');
    expect(html).toContain('display: table-header-group');
    expect(html).toContain("'Noto Sans Devanagari'");
    expect(html).toContain('counter(pages)');
    expect(html).toContain('Generated: 30-Nov-2026 00:10 IST');
    expect(html).toContain('रामेश्वर प्रसाद');
    expect(html).toContain('12,34,567.5');
    // the CSS footer string cannot close the style element
    const style = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    expect(style).toContain('@bottom-left');
    expect(html.match(/<\/style>/g)).toHaveLength(1);
  });
  it('empty report', () => {
    expect(renderReportHtml({ ...sample, rows: [] })).toContain('No records');
  });
  it('htmlEscape', () => {
    expect(htmlEscape(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });
});

describe('renderReportFile', () => {
  const written: { name: string; bytes: Uint8Array }[] = [];
  const platform: Platform = {
    async writeTempFile(name, bytes) {
      written.push({ name, bytes });
      return `/tmp/x/${name}`;
    },
  };

  it('file names', () => {
    expect(reportFileName({ title: 'Vakalatnama Pending', generated_at: '2026-11-29T05:00:00Z' }, 'xlsx')).toBe('vakalatnama_pending_2026-11-29.xlsx');
    expect(reportFileName({ title: 'Anything', generated_at: '2026-11-29T05:00:00Z' }, 'pdf', 'ageing')).toBe('ageing_2026-11-29.pdf');
    expect(reportFileName({ title: 'Ageing (Overdue) Report', generated_at: '2026-11-29T05:00:00Z' }, 'pdf')).toBe('ageing_2026-11-29.pdf');
    expect(reportFileName({ title: 'My Custom: Report!', generated_at: 'bad' }, 'pdf')).toMatch(/^my_custom_report_\d{4}-\d{2}-\d{2}\.pdf$/);
  });

  it('xlsx → writeTempFile', async () => {
    const r = await renderReportFile(sample, 'xlsx', platform);
    expect(r).toEqual({
      path: '/tmp/x/vakalatnama_pending_2026-11-30.xlsx',
      file_name: 'vakalatnama_pending_2026-11-30.xlsx',
      mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    expect(written.at(-1)!.bytes[0]).toBe(0x50); // 'PK'
  });

  it('pdf → htmlToPdf', async () => {
    let got = '';
    const r = await renderReportFile(sample, 'pdf', {
      ...platform,
      htmlToPdf: async (html, name) => {
        got = html;
        return `/tmp/x/${name}`;
      },
    });
    expect(r.mime_type).toBe('application/pdf');
    expect(r.file_name).toBe('vakalatnama_pending_2026-11-30.pdf');
    expect(got).toContain('<table>');
  });

  it('pdf without htmlToPdf → EngineError UNKNOWN', async () => {
    await expect(renderReportFile(sample, 'pdf', platform)).rejects.toMatchObject({
      code: 'UNKNOWN',
      message: 'PDF export is not available on this device',
    });
  });
});

