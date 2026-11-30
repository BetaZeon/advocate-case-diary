'use client';
import { useState } from 'react';
import { FILTER_PARAMS } from '@/lib/case-filter-params';
import { Filter, X } from 'lucide-react';
import { CASE_LIFECYCLE, JAWABDAWA_STAGE, LABELS, REGISTRATION_STATUS, VAKALATNAMA_STATUS } from '@cms/shared';
import { useCompanies } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export { FILTER_PARAMS, activeFilterCount, filtersFromParams } from '@/lib/case-filter-params';

export function CaseFilterPanel({
  params,
  onApply,
  showLifecycle = true,
}: {
  params: URLSearchParams;
  onApply: (patch: Record<string, string | null>) => void;
  showLifecycle?: boolean;
}) {
  const companies = useCompanies();
  const read = () => Object.fromEntries(Object.keys(FILTER_PARAMS).map((k) => [k, params.get(k) ?? ''])) as Record<keyof typeof FILTER_PARAMS, string>;
  // The parent keys this component by the URL query, so the draft re-initialises when the URL changes.
  const [draft, setDraft] = useState(read);
  const set = (k: keyof typeof FILTER_PARAMS, v: string) => setDraft((d) => ({ ...d, [k]: v }));

  const apply = () => onApply(Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, v || null])));
  const clear = () => onApply(Object.fromEntries(Object.keys(FILTER_PARAMS).map((k) => [k, null])));

  return (
    <form
      className="grid gap-5 border-b bg-background p-5 sm:grid-cols-2 lg:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
      aria-label="Case filters"
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="f-company">Company</Label>
        <NativeSelect id="f-company" value={draft.company} onChange={(e) => set('company', e.target.value)}>
          <option value="">All companies</option>
          {companies.data?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.status === 'inactive' ? ' (inactive)' : ''}
            </option>
          ))}
        </NativeSelect>
      </div>
      {showLifecycle ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="f-lifecycle">Case status</Label>
          <NativeSelect id="f-lifecycle" value={draft.lifecycle} onChange={(e) => set('lifecycle', e.target.value)}>
            <option value="">Any</option>
            {CASE_LIFECYCLE.map((l) => (
              <option key={l} value={l}>
                {LABELS.lifecycle[l]}
              </option>
            ))}
            <option value="allocated,registration_pending">Active (Allocated + Registration Pending)</option>
            <option value="archived,closed">Archived / Closed</option>
          </NativeSelect>
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="f-vak">Vakalatnama</Label>
        <NativeSelect id="f-vak" value={draft.vak} onChange={(e) => set('vak', e.target.value)}>
          <option value="">Any</option>
          {VAKALATNAMA_STATUS.map((s) => (
            <option key={s} value={s}>
              {LABELS.vakalatnama[s]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="f-jaw">Jawabdawa</Label>
        <NativeSelect id="f-jaw" value={draft.jaw} onChange={(e) => set('jaw', e.target.value)}>
          <option value="">Any</option>
          {JAWABDAWA_STAGE.map((s) => (
            <option key={s} value={s}>
              {LABELS.jawabdawa[s]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="f-reg">Registration</Label>
        <NativeSelect id="f-reg" value={draft.reg} onChange={(e) => set('reg', e.target.value)}>
          <option value="">Any</option>
          {REGISTRATION_STATUS.map((s) => (
            <option key={s} value={s}>
              {LABELS.registration[s]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-base font-semibold text-text-secondary">Appointment date</legend>
        <div className="flex flex-wrap items-center gap-2">
          <Input type="date" aria-label="Appointment date from" value={draft.app_from} onChange={(e) => set('app_from', e.target.value)} />
          <span className="text-base text-text-secondary">to</span>
          <Input type="date" aria-label="Appointment date to" value={draft.app_to} onChange={(e) => set('app_to', e.target.value)} />
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-base font-semibold text-text-secondary">Created date</legend>
        <div className="flex flex-wrap items-center gap-2">
          <Input type="date" aria-label="Created date from" value={draft.created_from} onChange={(e) => set('created_from', e.target.value)} />
          <span className="text-base text-text-secondary">to</span>
          <Input type="date" aria-label="Created date to" value={draft.created_to} onChange={(e) => set('created_to', e.target.value)} />
        </div>
      </fieldset>
      <div className="flex flex-wrap items-end gap-3">
        <Button type="submit">
          <Filter /> Apply filters
        </Button>
        <Button type="button" variant="outline" onClick={clear}>
          <X /> Clear filters
        </Button>
      </div>
    </form>
  );
}
