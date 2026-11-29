import { CASE_LIFECYCLE, JAWABDAWA_STAGE, REGISTRATION_STATUS, VAKALATNAMA_STATUS, type CaseFilters } from '@cms/shared';

/** URL param name ↔ CaseFilters key */
export const FILTER_PARAMS = {
  company: 'company_id',
  lifecycle: 'lifecycle',
  vak: 'vakalatnama_status',
  jaw: 'jawabdawa_stage',
  reg: 'registration_status',
  app_from: 'appointment_from',
  app_to: 'appointment_to',
  created_from: 'created_from',
  created_to: 'created_to',
} as const satisfies Record<string, keyof CaseFilters>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function filtersFromParams(params: URLSearchParams): CaseFilters {
  const f: CaseFilters = {};
  const company = params.get('company');
  if (company && UUID_RE.test(company)) f.company_id = company;
  const lifecycle = params.get('lifecycle');
  if (lifecycle) f.lifecycle = lifecycle.split(',').filter((l) => (CASE_LIFECYCLE as readonly string[]).includes(l));
  const vak = params.get('vak');
  if (vak && (VAKALATNAMA_STATUS as readonly string[]).includes(vak)) f.vakalatnama_status = vak;
  const jaw = params.get('jaw');
  if (jaw && (JAWABDAWA_STAGE as readonly string[]).includes(jaw)) f.jawabdawa_stage = jaw;
  const reg = params.get('reg');
  if (reg && (REGISTRATION_STATUS as readonly string[]).includes(reg)) f.registration_status = reg;
  for (const p of ['app_from', 'app_to', 'created_from', 'created_to'] as const) {
    const v = params.get(p);
    if (v && DATE_RE.test(v)) (f as Record<string, string>)[FILTER_PARAMS[p]] = v;
  }
  return f;
}

export function activeFilterCount(params: URLSearchParams): number {
  return Object.keys(FILTER_PARAMS).filter((k) => params.get(k)).length;
}

