import { z } from 'zod';
import { ARCHIVE_REASON, CLOSE_REASON, COMPANY_STATUS } from './enums';

const optionalText = (max = 500) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v === '' || v == null ? null : v));

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const optionalDate = isoDate.optional().nullable().or(z.literal('').transform(() => null));

// Indian mobile/landline: allow +, digits, spaces, hyphens; 7–15 digits
const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9\s-]{7,20}$/, 'Enter a valid phone number');

export const companyInputSchema = z.object({
  name: z.string().trim().min(2, 'Company name is required').max(200),
  address: optionalText(500),
  contact_person: optionalText(120),
  contact_number: phone.optional().nullable().or(z.literal('').transform(() => null)),
  email: z.string().trim().email().optional().nullable().or(z.literal('').transform(() => null)),
  office_address: optionalText(500),
  remarks: optionalText(1000),
  status: z.enum(COMPANY_STATUS).default('active'),
});
export type CompanyInput = z.input<typeof companyInputSchema>;
export type CompanyInputParsed = z.output<typeof companyInputSchema>;

/** Mandatory: company_id, appointment_date, case_title, claimant_name (resolved BRD gap). */
export const caseInputSchema = z.object({
  company_id: z.string().uuid('Select a company'),
  appointment_ref_no: optionalText(100),
  appointment_date: isoDate,
  case_number: optionalText(100),
  case_type: optionalText(100),
  case_title: z.string().trim().min(3, 'Case title is required').max(300),
  court_name: optionalText(200),
  district: optionalText(100),
  state: optionalText(100),
  claimant_name: z.string().trim().min(2, 'Claimant name is required').max(200),
  opposite_party_name: optionalText(200),
  insurance_company: optionalText(200),
  policy_number: optionalText(100),
  claim_number: optionalText(100),
  accident_date: optionalDate,
  vehicle_reg_no: z
    .string()
    .trim()
    .max(20)
    .optional()
    .nullable()
    .transform((v) => (v ? v.toUpperCase().replace(/\s+/g, '') : null)),
  claim_amount: z.coerce.number().nonnegative().optional().nullable(),
  description: optionalText(5000),
  remarks: optionalText(5000),
});
export type CaseInput = z.input<typeof caseInputSchema>;
export type CaseInputParsed = z.output<typeof caseInputSchema>;

export const createCaseSchema = z.object({
  case: caseInputSchema,
  needs_registration: z.boolean().default(false),
  allow_duplicate: z.boolean().default(false),
});

export const caseUpdateSchema = caseInputSchema.partial();

const atOptional = z.string().datetime({ offset: true }).optional();

export const courierActionSchema = z.object({
  at: atOptional,
  courier_name: optionalText(100),
  courier_ref: optionalText(100),
  remarks: optionalText(1000),
});
export const simpleActionSchema = z.object({ at: atOptional, remarks: optionalText(1000) });
export const closeCaseSchema = z.object({ reason: z.enum(CLOSE_REASON), note: optionalText(1000) });
export const archiveCaseSchema = z.object({ reason: z.enum(ARCHIVE_REASON), note: optionalText(1000) });
/** BRD §9 Option B: the reason is mandatory when the company assigns the case to another advocate. */
export const assignOtherSchema = z.object({
  reason: z
    .string({ required_error: 'Enter the reason', invalid_type_error: 'Enter the reason' })
    .trim()
    .min(3, 'Enter the reason (at least 3 characters)')
    .max(1000),
});

export const caseFiltersSchema = z.object({
  company_id: z.string().uuid().optional(),
  lifecycle: z.array(z.string()).optional(),
  vakalatnama_status: z.string().optional(),
  jawabdawa_stage: z.string().optional(),
  registration_status: z.string().optional(),
  appointment_from: isoDate.optional(),
  appointment_to: isoDate.optional(),
  created_from: isoDate.optional(),
  created_to: isoDate.optional(),
});
export type CaseFilters = z.infer<typeof caseFiltersSchema>;

export const settingsSchema = z.object({
  vakalatnama_days: z.coerce.number().int().min(1).max(365),
  jawabdawa_sent_days: z.coerce.number().int().min(1).max(365),
  registration_days: z.coerce.number().int().min(1).max(365),
});

export const REPORT_TYPES = [
  'total_cases',
  'company_wise',
  'vakalatnama_pending',
  'jawabdawa_pending',
  'jawabdawa_to_send',
  'registration_pending',
  'archived_cases',
  'month_wise_allocation',
  'ageing',
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export const REPORT_LABELS: Record<ReportType, string> = {
  total_cases: 'Total Cases',
  company_wise: 'Company-wise Cases',
  vakalatnama_pending: 'Vakalatnama Pending',
  jawabdawa_pending: 'Jawabdawa Pending',
  jawabdawa_to_send: 'Jawabdawa To Be Sent',
  registration_pending: 'Registration Pending',
  archived_cases: 'Archived / Closed Cases',
  month_wise_allocation: 'Month-wise Case Allocation',
  ageing: 'Ageing (Overdue) Report',
};

export const reportRequestSchema = z.object({
  report: z.enum(REPORT_TYPES),
  format: z.enum(['xlsx', 'pdf']),
  from: isoDate.optional(),
  to: isoDate.optional(),
  company_id: z.string().uuid().optional(),
});
export type ReportRequest = z.infer<typeof reportRequestSchema>;

export const loginSchema = z.object({
  identifier: z.string().trim().min(3, 'Enter email or mobile number'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});
export const changePasswordSchema = z
  .object({ password: z.string().min(8), confirm: z.string() })
  .refine((v) => v.password === v.confirm, { message: 'Passwords do not match', path: ['confirm'] });

/** Signed-in password change: the current password is re-verified before the update. */
export const changePasswordWithCurrentSchema = z
  .object({
    current: z.string().min(1, 'Enter your current password'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { message: 'Passwords do not match', path: ['confirm'] })
  .refine((v) => v.password !== v.current, { message: 'Choose a password different from the current one', path: ['password'] });

/** E.164 as stored in profiles.phone (set_profile_phone normalises 10-digit Indian numbers to +91…). */
export const E164_PHONE_RE = /^\+[1-9][0-9]{7,14}$/;

/** Mobile number field in Settings: empty clears the number; otherwise 10 digits or +country format. */
export const profilePhoneSchema = z.object({
  phone: z
    .string()
    .trim()
    .max(25)
    .refine((v) => v === '' || /^(\+|00)?[0-9\s\-().]{8,20}$/.test(v), 'Enter a valid mobile number'),
});
