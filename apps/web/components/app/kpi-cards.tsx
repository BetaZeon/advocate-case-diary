'use client';
import Link from 'next/link';
import type { ComponentType, ReactNode } from 'react';
import { AlertTriangle, ArrowDownRight, ArrowRight, ArrowUpRight, Briefcase, CheckCircle2, CircleCheckBig, FilePlus2, Minus } from 'lucide-react';
import type { DashboardData } from '@cms/shared';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { queueHref } from '@/lib/routes';

type Tone = 'primary' | 'danger' | 'success';

const TONE: Record<Tone, { card: string; icon: string; value: string }> = {
  primary: {
    card: 'bg-surface',
    icon: 'bg-primary-soft text-primary',
    value: 'text-foreground',
  },
  danger: {
    card: 'bg-danger-soft border-red-300',
    icon: 'bg-white text-danger',
    value: 'text-danger',
  },
  success: {
    card: 'bg-surface',
    icon: 'bg-success-soft text-success',
    value: 'text-foreground',
  },
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function monthShort(ym: string) {
  const m = Number(ym.slice(5, 7));
  return MONTHS[m - 1] ?? ym;
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

function KpiCard({
  href,
  label,
  icon: Icon,
  tone = 'primary',
  value,
  ariaLabel,
  testId,
  valueTestId,
  children,
}: {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  tone?: Tone;
  value: number | undefined;
  ariaLabel: string;
  testId: string;
  valueTestId?: string;
  children?: ReactNode;
}) {
  const t = TONE[tone];
  return (
    <Link
      href={href}
      aria-label={ariaLabel}
      data-testid={testId}
      className={cn(
        'group flex h-full flex-col gap-3 rounded-xl border p-5 transition-[border-color,box-shadow] hover:border-primary hover:shadow-sm focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-2 sm:p-6 xl:p-5',
        t.card,
      )}
    >
      <span className="flex items-center gap-3">
        <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-xl', t.icon)}>
          <Icon className="size-6" aria-hidden />
        </span>
        <span className="text-[15px] font-semibold leading-snug text-text-secondary">{label}</span>
      </span>
      {value === undefined ? (
        <Skeleton className="h-12 w-20" />
      ) : (
        <span className={cn('text-5xl font-bold leading-none tabular-nums', t.value)} data-testid={valueTestId}>
          {value}
        </span>
      )}
      <span className="flex flex-1 flex-col gap-2 text-base text-muted-foreground">{children}</span>
    </Link>
  );
}

function Sparkline({ monthly }: { monthly: { month: string; new_cases: number }[] }) {
  const max = Math.max(1, ...monthly.map((m) => m.new_cases));
  const summary = `New cases per month: ${monthly.map((m) => `${monthShort(m.month)} ${m.new_cases}`).join(', ')}`;
  return (
    <span role="img" aria-label={summary} className="mt-auto flex items-end gap-1.5 pt-1">
      {monthly.map((m, i) => {
        const current = i === monthly.length - 1;
        const h = Math.max(4, Math.round((m.new_cases / max) * 40));
        return (
          <span key={m.month} className="flex flex-1 flex-col items-center gap-1" aria-hidden>
            <span className="flex h-10 w-full items-end">
              <span
                className={cn('w-full rounded-t-sm', current ? 'bg-primary' : 'bg-blue-200')}
                style={{ height: `${h}px` }}
                title={`${monthShort(m.month)}: ${m.new_cases}`}
              />
            </span>
            <span className={cn('text-sm leading-none', current ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
              {monthShort(m.month)}
            </span>
          </span>
        );
      })}
    </span>
  );
}

function Trend({ now, before, noun, positiveIsGood }: { now: number; before: number; noun: [string, string]; positiveIsGood?: boolean }) {
  const diff = now - before;
  const text = diff === 0 ? 'Same as last month' : diff > 0 ? `${diff} more than last month` : `${-diff} fewer than last month`;
  const Icon = diff === 0 ? Minus : diff > 0 ? ArrowUpRight : ArrowDownRight;
  const tone =
    diff > 0 && positiveIsGood ? 'bg-success-soft text-success' : diff === 0 ? 'bg-muted text-text-secondary' : 'bg-primary-soft text-primary';
  return (
    <span className="mt-auto flex flex-col items-start gap-1">
      <span className={cn('inline-flex w-fit max-w-full self-start items-start gap-1.5 rounded-lg px-2.5 py-1 text-sm leading-snug font-semibold', tone)}>
        <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
        {text}
      </span>
      <span className="text-sm text-muted-foreground">Last month: {plural(before, noun[0], noun[1])}</span>
    </span>
  );
}

export function KpiCards({ data }: { data: DashboardData | undefined }) {
  const counts = data?.counts;
  const k = data?.kpis;
  const active = counts?.active;
  const overdue = counts?.overdue;
  const pct = active && overdue !== undefined ? Math.round((overdue / active) * 100) : 0;
  const hasOverdue = (overdue ?? 0) > 0;
  // Older phones may not send `kpis`; once loaded without them, show only the two cards we can fill.
  const showMonthly = !data || Boolean(k);

  return (
    <section aria-label="Key numbers" className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
      <KpiCard
        href="/cases/"
        label="Active cases"
        icon={Briefcase}
        value={active}
        testId="kpi-active"
        ariaLabel={`Active cases: ${active ?? '…'}${k ? `, ${k.new_this_month} new this month` : ''}. See all cases`}
      >
        {k ? (
          <>
            <span>{k.new_this_month} new this month</span>
            {k.monthly.length > 0 ? <Sparkline monthly={k.monthly} /> : null}
          </>
        ) : (
          <span>Cases still in progress</span>
        )}
      </KpiCard>

      <KpiCard
        href="/overdue/"
        label="Overdue"
        icon={hasOverdue ? AlertTriangle : CheckCircle2}
        tone={overdue === undefined ? 'primary' : hasOverdue ? 'danger' : 'success'}
        value={overdue}
        testId="kpi-overdue"
        ariaLabel={
          overdue === undefined
            ? 'Overdue cases'
            : hasOverdue
              ? `Overdue: ${plural(overdue, 'case', 'cases')}, ${pct}% of active cases. See overdue cases`
              : 'Overdue: nothing overdue'
        }
      >
        {overdue === undefined ? null : hasOverdue ? (
          <>
            <span className="text-red-900">{pct}% of active cases</span>
            <span className="mt-auto inline-flex w-fit self-start items-center whitespace-nowrap gap-1.5 font-semibold text-danger group-hover:underline">
              See overdue cases <ArrowRight className="size-5" aria-hidden />
            </span>
          </>
        ) : (
          <span className="inline-flex items-center gap-1.5 font-semibold text-success">
            <CircleCheckBig className="size-5" aria-hidden /> Nothing overdue
          </span>
        )}
      </KpiCard>

      {showMonthly ? (
        <>
          <KpiCard
            href="/cases/"
            label="New this month"
            icon={FilePlus2}
            value={k?.new_this_month}
            testId="kpi-new"
            ariaLabel={
              k
                ? `New this month: ${plural(k.new_this_month, 'case', 'cases')}, last month ${k.new_last_month}. See all cases`
                : 'New cases this month'
            }
          >
            {k ? <Trend now={k.new_this_month} before={k.new_last_month} noun={['case', 'cases']} /> : null}
          </KpiCard>

          <KpiCard
            href={queueHref('archived')}
            label="Completed this month"
            icon={CheckCircle2}
            tone="success"
            value={k?.completed_this_month}
            testId="kpi-completed"
            ariaLabel={
              k
                ? `Completed this month: ${plural(k.completed_this_month, 'case', 'cases')}, last month ${k.completed_last_month}. See completed cases`
                : 'Completed cases this month'
            }
          >
            <span>Closed, transferred or given to another advocate</span>
            {k ? <Trend now={k.completed_this_month} before={k.completed_last_month} noun={['case', 'cases']} positiveIsGood /> : null}
          </KpiCard>
        </>
      ) : null}
    </section>
  );
}
