import type { CaseDetail } from '@cms/api/core';
import type { CaseInput } from '@cms/shared';

/** Form state: every field is a string (TextInput) — converted by toCaseInput(). */
export type CaseFormValues = {
  [K in keyof Required<CaseInput>]: string;
};

export const FIELDS: (keyof CaseFormValues)[] = [
  'company_id',
  'appointment_ref_no',
  'appointment_date',
  'case_number',
  'case_type',
  'case_title',
  'court_name',
  'district',
  'state',
  'claimant_name',
  'opposite_party_name',
  'insurance_company',
  'policy_number',
  'claim_number',
  'accident_date',
  'vehicle_reg_no',
  'claim_amount',
  'description',
  'remarks',
];

export function emptyCaseForm(): CaseFormValues {
  return Object.fromEntries(FIELDS.map((k) => [k, ''])) as CaseFormValues;
}

export function caseToForm(c: CaseDetail): CaseFormValues {
  const out = emptyCaseForm();
  for (const k of FIELDS) {
    const v = (c as unknown as Record<string, unknown>)[k];
    out[k] = v == null ? '' : String(v);
  }
  return out;
}

/** Strings → the api's CaseInput ('' → null; claim amount → number; Indian digit grouping commas stripped). */
export function toCaseInput(v: CaseFormValues): CaseInput {
  const blank = (s: string) => (s.trim() === '' ? null : s);
  const amount = v.claim_amount.replace(/[,₹\s]/g, '');
  return {
    company_id: v.company_id,
    appointment_ref_no: blank(v.appointment_ref_no),
    appointment_date: v.appointment_date,
    case_number: blank(v.case_number),
    case_type: blank(v.case_type),
    case_title: v.case_title,
    court_name: blank(v.court_name),
    district: blank(v.district),
    state: blank(v.state),
    claimant_name: v.claimant_name,
    opposite_party_name: blank(v.opposite_party_name),
    insurance_company: blank(v.insurance_company),
    policy_number: blank(v.policy_number),
    claim_number: blank(v.claim_number),
    accident_date: blank(v.accident_date),
    vehicle_reg_no: blank(v.vehicle_reg_no),
    claim_amount: amount === '' ? null : Number.isFinite(Number(amount)) ? Number(amount) : (amount as unknown as number),
    description: blank(v.description),
    remarks: blank(v.remarks),
  };
}

