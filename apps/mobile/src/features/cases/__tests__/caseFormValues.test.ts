import { caseInputSchema } from '@cms/shared';
import { emptyCaseForm, toCaseInput } from '../caseFormValues';

const COMPANY = '22222222-2222-4222-8222-222222222222';

describe('toCaseInput', () => {
  it('maps blank optional strings to null and parses ₹ amounts with Indian grouping', () => {
    const v = { ...emptyCaseForm(), company_id: COMPANY, appointment_date: '2025-06-01', case_title: 'Ram vs Shyam', claimant_name: 'Ram', claim_amount: '₹ 15,00,000', vehicle_reg_no: 'up 32 ab 1234' };
    const input = toCaseInput(v);
    expect(input.case_number).toBeNull();
    expect(input.accident_date).toBeNull();
    expect(input.claim_amount).toBe(1500000);
    const parsed = caseInputSchema.parse(input);
    expect(parsed.vehicle_reg_no).toBe('UP32AB1234');
    expect(parsed.claim_amount).toBe(1500000);
  });

  it('blank claim amount stays null (not coerced to 0) and invalid amounts fail validation', () => {
    const base = { ...emptyCaseForm(), company_id: COMPANY, appointment_date: '2025-06-01', case_title: 'Ram vs Shyam', claimant_name: 'Ram' };
    expect(caseInputSchema.parse(toCaseInput(base)).claim_amount).toBeNull();
    expect(caseInputSchema.safeParse(toCaseInput({ ...base, claim_amount: 'abc' })).success).toBe(false);
  });

  it('missing mandatory fields fail with field paths', () => {
    const r = caseInputSchema.safeParse(toCaseInput(emptyCaseForm()));
    expect(r.success).toBe(false);
    const paths = r.success ? [] : r.error.issues.map((i) => i.path[0]);
    expect(paths).toEqual(expect.arrayContaining(['company_id', 'appointment_date', 'case_title', 'claimant_name']));
  });
});
