'use client';
import { useState, type FormEvent } from 'react';
import { FileDown, FileSpreadsheet, Play } from 'lucide-react';
import { toast } from 'sonner';
import { REPORT_LABELS, REPORT_TYPES, formatDate, formatDateTime, type ReportType } from '@cms/shared';
import { useCompanies, useExportReport, useReportData, type ReportParams } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/app/states';
import { downloadBlob } from '@/lib/utils';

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
      <PageHeader title="Reports" description="Preview a report on screen, then export it to Excel or PDF." />
      <Card className="mb-5">
        <CardContent className="p-4">
          <form onSubmit={run} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" aria-label="Report options">
            <div className="flex flex-col gap-1.5 lg:col-span-2">
              <Label htmlFor="r-type">Report</Label>
              <NativeSelect id="r-type" value={report} onChange={(e) => setReport(e.target.value as ReportType)}>
                {REPORT_TYPES.map((r) => (
                  <option key={r} value={r}>
                    {REPORT_LABELS[r]}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="r-from">From</Label>
              <Input id="r-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-invalid={!!rangeError} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="r-to">To</Label>
              <Input id="r-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-invalid={!!rangeError} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="r-company">Company</Label>
              <NativeSelect id="r-company" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
                <option value="">All companies</option>
                {companies.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            {rangeError ? (
              <p role="alert" className="text-sm text-destructive sm:col-span-2 lg:col-span-5">
                {rangeError}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-5">
              <Button type="submit">
                <Play /> Preview
              </Button>
              <Button type="button" variant="outline" onClick={() => doExport('xlsx')} disabled={exporter.isPending}>
                <FileSpreadsheet /> Export Excel
              </Button>
              <Button type="button" variant="outline" onClick={() => doExport('pdf')} disabled={exporter.isPending}>
                <FileDown /> Export PDF
              </Button>
              {exporter.isPending ? <span className="self-center text-sm text-muted-foreground">Generating file…</span> : null}
            </div>
          </form>
        </CardContent>
      </Card>

      <Card className="overflow-hidden">
        {!params ? (
          <EmptyState title="Choose a report and click Preview" />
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
