'use client';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Eye, FileDown, FileSpreadsheet, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { REPORT_LABELS, REPORT_TYPES, formatDate, formatDateTime, type ReportType } from '@cms/shared';
import { useCompanies, useExportReport, useReportData, type ReportParams } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/app/states';
import { downloadBlob } from '@/lib/utils';

/** One plain line per report, shown under the report picker. */
const REPORT_HELP: Record<ReportType, string> = {
  total_cases: 'Every case in the chosen period, with its company and current status.',
  company_wise: 'How many cases each company has given you, active and closed.',
  vakalatnama_pending: 'Cases still waiting for the signed Vakalatnama.',
  jawabdawa_pending: 'Jawabdawa sent to the company and waiting for the signed copy.',
  jawabdawa_to_send: 'Jawabdawa still to be prepared or sent to the company.',
  registration_pending: 'Cases sent for registration or waiting for your decision.',
  archived_cases: 'Cases that are closed, archived or given to another advocate.',
  month_wise_allocation: 'How many cases you were given in each month.',
  ageing: 'Overdue cases, with how many days each has been waiting.',
};

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4" aria-labelledby={`step-${n}`}>
      <h2 id={`step-${n}`} className="flex items-center gap-3 text-xl font-bold text-foreground">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-base font-bold text-primary-foreground" aria-hidden>
          {n}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function cellValue(v: string | number | null, type: 'text' | 'date' | 'number') {
  if (v === null || v === '') return '—';
  if (type === 'date' && typeof v === 'string') return v.length > 10 ? formatDateTime(v) : formatDate(v);
  if (type === 'number' && typeof v === 'number') return v.toLocaleString('en-IN');
  return String(v);
}

export default function ReportsPage() {
  const companies = useCompanies();
  const [report, setReport] = useState<ReportType>('total_cases');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [params, setParams] = useState<ReportParams | null>(null);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const data = useReportData(params);
  const exporter = useExportReport();

  const current = (): ReportParams | null => {
    if (from && to && from > to) {
      setRangeError('“From” date must be on or before “To” date');
      return null;
    }
    setRangeError(null);
    return { report, from: from || null, to: to || null, company_id: companyId || null };
  };

  const run = (e: FormEvent) => {
    e.preventDefault();
    const p = current();
    if (p) setParams(p);
  };

  const doExport = (format: 'xlsx' | 'pdf') => {
    const p = current();
    if (!p) return;
    exporter.mutate(
      { report: p.report, format, from: p.from ?? undefined, to: p.to ?? undefined, company_id: p.company_id ?? undefined },
      {
        onSuccess: (file) => {
          // the phone streams the generated file; save the bytes as a Blob download
          if (!file.data) {
            toast.error('Report export failed', { description: 'The phone returned no file.' });
            return;
          }
          downloadBlob(file.data, file.fileName, file.mimeType);
          toast.success(`Downloaded ${file.fileName}`);
        },
        onError: (err) => toast.error(err.message || 'Report export failed', { description: err.detail !== err.message ? err.detail : undefined }),
      },
    );
  };

  return (
    <>
      <PageHeader title="Reports" description="Choose a report, narrow it down if you like, then download it as an Excel or PDF file." />
      <Card className="mb-6">
        <CardContent className="p-5 sm:p-6">
          <form onSubmit={run} className="flex flex-col gap-8" aria-label="Report options">
            <Step n={1} title="Choose a report">
              <Field id="r-type" label="Report" hint={REPORT_HELP[report]} className="max-w-xl">
                {(p) => (
                  <NativeSelect {...p} value={report} onChange={(e) => setReport(e.target.value as ReportType)}>
                    {REPORT_TYPES.map((r) => (
                      <option key={r} value={r}>
                        {REPORT_LABELS[r]}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </Field>
            </Step>

            <Step n={2} title="Narrow it down (optional)">
              <div className="grid gap-5 sm:grid-cols-3">
                <Field id="r-from" label="From date" error={rangeError ?? undefined} hint="Leave blank for all dates.">
                  {(p) => <Input {...p} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}
                </Field>
                <Field id="r-to" label="To date">
                  {(p) => <Input {...p} type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-invalid={!!rangeError} />}
                </Field>
                <Field id="r-company" label="Company">
                  {(p) => (
                    <NativeSelect {...p} value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
                      <option value="">All companies</option>
                      {companies.data?.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </Field>
              </div>
            </Step>

            <Step n={3} title="Download or look at it">
              <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                <Button type="button" size="lg" onClick={() => doExport('xlsx')} disabled={exporter.isPending}>
                  <FileSpreadsheet /> Download Excel
                </Button>
                <Button type="button" size="lg" onClick={() => doExport('pdf')} disabled={exporter.isPending}>
                  <FileDown /> Download PDF
                </Button>
                <Button type="submit" size="lg" variant="outline">
                  <Eye /> Preview
                </Button>
              </div>
              {exporter.isPending ? (
                <p role="status" className="flex items-center gap-2 text-base text-text-secondary">
                  <Loader2 className="size-5 animate-spin" aria-hidden /> Your phone is making the file. This can take up to a minute…
                </p>
              ) : (
                <p className="text-base text-text-secondary">Excel files open in Microsoft Excel. PDF files are ready to print. Preview shows the report on this page.</p>
              )}
            </Step>
          </form>
        </CardContent>
      </Card>

      <Card className="overflow-hidden">
        {!params ? (
          <EmptyState title="No preview yet" description="Choose a report above and click Preview to see it here." />
        ) : data.isLoading ? (
          <LoadingBlock rows={8} />
        ) : data.isError ? (
          <ErrorState error={data.error} onRetry={() => void data.refetch()} />
        ) : data.data ? (
          <>
            <CardHeader>
              <CardTitle>{data.data.title}</CardTitle>
              <CardDescription>
                {data.data.rows.length} row{data.data.rows.length === 1 ? '' : 's'} · Generated {formatDateTime(data.data.generated_at)}
                {data.data.filters.company_name ? ` · ${data.data.filters.company_name}` : ''}
                {data.data.filters.from || data.data.filters.to
                  ? ` · ${formatDate(data.data.filters.from)} – ${formatDate(data.data.filters.to)}`
                  : ''}
              </CardDescription>
            </CardHeader>
            {data.data.rows.length === 0 ? (
              <EmptyState title="No rows for the selected filters" />
            ) : (
              <Table aria-label={data.data.title}>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {data.data.columns.map((c) => (
                      <TableHead key={c.key} className={c.type === 'number' ? 'text-right' : undefined}>
                        {c.label}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.data.rows.map((r, i) => (
                    <TableRow key={i}>
                      {data.data!.columns.map((c) => (
                        <TableCell key={c.key} className={c.type === 'number' ? 'text-right tabular-nums' : undefined}>
                          {cellValue(r[c.key] ?? null, c.type)}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </>
        ) : null}
      </Card>
    </>
  );
}
