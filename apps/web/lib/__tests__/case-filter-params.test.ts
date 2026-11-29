import { describe, expect, it } from 'vitest';
import { activeFilterCount, filtersFromParams } from '../case-filter-params';
import { localInputToIso } from '../utils';

describe('filtersFromParams', () => {
  it('maps URL params to CaseFilters and drops invalid values', () => {
    const p = new URLSearchParams({
      company: '7b0f6f0e-1f6a-4b8e-9d55-0c1b2c3d4e5f',
      lifecycle: 'allocated,bogus,registration_pending',
      vak: 'received',
      jaw: 'nope',
      reg: 'received_awaiting_decision',
      app_from: '2026-01-01',
      app_to: '01/02/2026',
    });
    expect(filtersFromParams(p)).toEqual({
      company_id: '7b0f6f0e-1f6a-4b8e-9d55-0c1b2c3d4e5f',
      lifecycle: ['allocated', 'registration_pending'],
      vakalatnama_status: 'received',
      registration_status: 'received_awaiting_decision',
      appointment_from: '2026-01-01',
    });
  });

  it('ignores a malformed company id and counts active filter params', () => {
    const p = new URLSearchParams({ company: 'x', q: 'ram', reg: 'sent' });
    expect(filtersFromParams(p)).toEqual({ registration_status: 'sent' });
    expect(activeFilterCount(p)).toBe(2);
  });
});

describe('localInputToIso', () => {
  it('converts datetime-local values and treats empty as undefined', () => {
    expect(localInputToIso('')).toBeUndefined();
    expect(localInputToIso('garbage')).toBeUndefined();
    expect(localInputToIso('2026-11-29T10:30')).toBe(new Date('2026-11-29T10:30').toISOString());
  });
});
