/**
 * Demo data, ported from supabase/seed.sql: 6 companies, 40 cases spread over every lifecycle/queue state
 * (incl. overdue ones relative to "today"), their activity and notifications, and 31 small real documents.
 * Cases go through the real engine methods with the engine clock pinned to each step's time, so tracking rows,
 * activity and notifications are consistent and back-dated. Deterministic for a given opts.now
 * (except generated uuids, which come from the engine's uuid function).
 */
import { LOCAL_OWNER_ID, SYSTEM_DOCUMENT_CATEGORIES } from '@cms/shared';
import { systemCategoryId } from '../db/schema';
import { engineInternal } from '../core/engine';
import type { Ctx } from '../core/context';
import { generateOverdueNotifications } from '../core/jobs';
import { addDays, istMidnightUtc, todayIst } from '../core/ist';
import { EngineError, type Engine } from '../types';
import { makeDocx, makePdf, makePng } from './files';

export interface SeedDemoOptions {
  /** "Today" for the demo (default: the engine clock). */
  now?: Date;
  /** Also set the advocate profile name/email/phone (default true). */
  profile?: boolean;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;

export const DEMO_COMPANY_IDS = [1, 2, 3, 4, 5, 6].map((n) => `c0000000-0000-4000-8000-00000000000${n}`);

const COMPANIES = [
  ['National Insurance Co. Ltd.', 'Hazratganj, Lucknow, Uttar Pradesh 226001', 'Sh. R. K. Srivastava', '+91 522 2234567', 'lucknow.ro@nic.co.in', 'Regional Office, Jeevan Bhawan, Hazratganj, Lucknow', 'Panel advocate since 2019', 190],
  ['The New India Assurance Co. Ltd.', 'Vidhan Sabha Marg, Lucknow 226001', 'Smt. Neha Saxena', '+91 522 2618899', 'legal.lko@newindia.co.in', 'Divisional Office II, Lucknow', null, 190],
  ['The Oriental Insurance Co. Ltd.', 'Civil Lines, Kanpur 208001', 'Sh. Amit Verma', '+91 512 2304411', 'kanpur.claims@orientalinsurance.co.in', 'Divisional Office, Mall Road, Kanpur', null, 185],
  ['United India Insurance Co. Ltd.', 'Sigra, Varanasi 221010', 'Sh. Pankaj Mishra', '+91 542 2223344', 'varanasi.legal@uiic.co.in', 'Divisional Office, Sigra, Varanasi', 'MACT matters for Varanasi & Prayagraj', 180],
  ['ICICI Lombard General Insurance Co. Ltd.', 'Gomti Nagar, Lucknow 226010', 'Ms. Priya Kapoor', '+91 98390 12345', 'motorclaims.legal@icicilombard.com', 'Legal Cell, Vibhuti Khand, Gomti Nagar, Lucknow', null, 175],
  ['Bajaj Allianz General Insurance Co. Ltd.', 'Ashok Marg, Lucknow 226001', 'Sh. Vivek Agarwal', '+91 99350 54321', 'legal.up@bajajallianz.co.in', 'Zonal Office, Ashok Marg, Lucknow', 'Panel discontinued – no new appointments', 175],
] as const;

type Scenario =
  | 'new' | 'vak_recv' | 'prepared' | 'prepared_vak_pending' | 'sent' | 'sent_vak_pending' | 'signed'
  | 'reg_sent' | 'reg_recv' | 'transferred' | 'assigned_other' | 'closed' | 'archived' | 'archived_closed';

const SCEN: Scenario[] = [
  'new', 'new', 'new', 'new', 'new', 'new',
  'vak_recv', 'vak_recv', 'vak_recv', 'vak_recv',
  'prepared', 'prepared', 'prepared',
  'prepared_vak_pending', 'prepared_vak_pending',
  'sent', 'sent', 'sent', 'sent', 'sent',
  'sent_vak_pending',
  'signed', 'signed', 'signed', 'signed',
  'reg_sent', 'reg_sent', 'reg_sent',
  'reg_recv', 'reg_recv',
  'transferred', 'transferred', 'transferred',
  'assigned_other', 'assigned_other',
  'closed', 'closed', 'closed',
  'archived', 'archived_closed',
];
const AGO = [3, 8, 12, 20, 35, 60, 5, 18, 40, 75, 9, 25, 50, 22, 30, 30, 45, 70, 90, 20, 28, 100, 120, 140, 160, 10, 40, 55, 70, 35, 90, 110, 130, 80, 150, 170, 175, 180, 60, 165];
const SENT_AGO = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 15, 25, 8, 12, 6, 80, 100, 120, 140, 10, 38, 50, 65, 33, 85, 105, 125, 75, 145, 160, 165, 170, 0, 150];
const COMPANY = [1, 2, 3, 4, 5, 1, 2, 3, 1, 4, 5, 1, 2, 3, 4, 1, 2, 5, 3, 4, 1, 2, 6, 3, 6, 1, 4, 5, 2, 3, 1, 4, 2, 5, 6, 6, 1, 3, 2, 4];
const CLAIMANTS = [
  'Ramesh Kumar Yadav', 'Sunita Devi', 'Mohd. Irfan', 'Rajendra Prasad Verma', 'Kamla Devi', 'Ajay Singh Chauhan',
  'Pooja Mishra', 'Shiv Narayan Tiwari', 'Rukhsana Begum', 'Vinod Kumar Gupta', 'Anita Pandey', 'Suresh Chandra Maurya',
  'Geeta Rani', 'Abdul Kalam Ansari', 'Manoj Kumar Rawat', 'Savitri Devi', 'Deepak Kumar Shukla', 'Rani Kushwaha',
  'Harish Chandra Pal', 'Nirmala Srivastava', 'Sanjay Kumar Nishad', 'Phoolmati Devi', 'Rakesh Kumar Dubey',
  'Shabnam Khatoon', 'Brijesh Kumar Patel', 'Usha Rani Saxena', 'Ram Milan Yadav', 'Kiran Bala', 'Naresh Chand Agarwal',
  'Meena Kumari', 'Iqbal Ahmad', 'Santosh Kumar Lodhi', 'Lakshmi Devi', 'Pradeep Kumar Jaiswal', 'Rekha Tripathi',
  'Om Prakash Sharma', 'Gulshan Ara', 'Dinesh Kumar Rajput', 'Sarita Singh', 'Jagdish Prasad Kanaujia',
];
const OPP = [
  'Shyam Lal (Driver)', 'M/s Shiv Shakti Roadways', 'Rajesh Transport Co.', 'Mukesh Kumar (Owner)', 'M/s Gupta Logistics',
  'Ravi Shankar (Driver)', 'UPSRTC (Bus Depot Charbagh)', 'M/s Bharat Carriers', 'Salim Khan (Owner)', 'M/s Ganga Travels',
];
const DISTRICTS = ['Lucknow', 'Kanpur Nagar', 'Varanasi', 'Prayagraj', 'Barabanki', 'Sitapur', 'Unnao', 'Rae Bareli', 'Hardoi', 'Ayodhya'];
const RTO = ['UP32', 'UP78', 'UP65', 'UP70', 'UP41', 'UP34', 'UP35', 'UP33', 'UP30', 'UP42'];
const SERIES = ['AB', 'CD', 'EF', 'GH', 'JK', 'LM', 'NP', 'QR', 'ST', 'UV'];
const INSURER = ['National Insurance', 'New India Assurance', 'Oriental Insurance', 'United India Insurance', 'ICICI Lombard', 'Bajaj Allianz'];
const PREFIX = ['NIC', 'NIA', 'OIC', 'UII', 'ICL', 'BAG'];

const catId = (code: string) => systemCategoryId(SYSTEM_DOCUMENT_CATEGORIES.findIndex((c) => c.code === code));

/** dd-mm-yyyy of a YYYY-MM-DD date */
function dmy(date: string): string {
  const [y, m, d] = date.split('-');
  return `${d}-${m}-${y}`;
}

export async function seedDemo(engine: Engine, opts: SeedDemoOptions = {}): Promise<void> {
  const { ctx } = engineInternal(engine);
  if ((ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM cases`)?.n ?? 0) > 0) {
    throw new EngineError('VALIDATION', 'Demo data can only be loaded into an empty database.');
  }
  const now = opts.now ?? ctx.now();
  const nowMs = now.getTime();
  const today = todayIst(now);
  const at = (ms: number) => new Date(ms);
  const iso = (ms: number) => new Date(ms).toISOString();

  try {
    // ---------- companies (fixed ids as in seed.sql) ----------
    ctx.setClock(now);
    ctx.write(() => {
      COMPANIES.forEach(([name, address, person, phone, email, office, remarks, daysAgo], i) => {
        const created = nowMs - daysAgo * DAY;
        ctx.db.run(
          `INSERT INTO companies (id, owner_id, name, address, contact_person, contact_number, email, office_address, remarks, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
          [DEMO_COMPANY_IDS[i]!, LOCAL_OWNER_ID, name, address, person, phone, email, office, remarks, iso(created), iso(created + DAY)],
        );
        // Email contacts: the company's address as To (and a claims desk in CC for the first two companies).
        const contact = (cName: string | null, cEmail: string, designation: string | null, field: string | null) =>
          ctx.db.run(
            `INSERT OR IGNORE INTO email_contacts (id, owner_id, company_id, name, email, designation, default_field, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [ctx.uuid(), LOCAL_OWNER_ID, DEMO_COMPANY_IDS[i]!, cName, cEmail, designation, field, iso(created), iso(created)],
          );
        contact(person, email, 'Legal / claims', 'to');
        if (i < 2) contact(null, `claims.desk${i + 1}@example.com`, 'Claims desk', 'cc');
      });
      if (opts.profile !== false) {
        ctx.db.run(
          `UPDATE profiles SET full_name = coalesce(full_name, ?), email = coalesce(email, ?), phone = coalesce(phone, ?) WHERE id = ?`,
          ['Adv. Demo Advocate', 'advocate@example.com', '+919876543210', LOCAL_OWNER_ID],
        );
      }
    });

    const upload = async (ms: number, caseId: string, code: string, file: string, caseCode: string, title: string) => {
      ctx.setClock(at(ms));
      const lines = [title, `Case: ${caseCode}`, `Document: ${file}`, 'Demo document generated by Case Diary.'];
      const bytes = file.endsWith('.pdf') ? makePdf(lines) : file.endsWith('.docx') ? makeDocx(lines) : makePng(120, 160, caseCode.length + file.length);
      await engine.addDocumentFromBytes({ case_id: caseId, category_id: catId(code), file_name: file, bytes });
    };

    // ---------- cases ----------
    for (let k = 0; k < SCEN.length; k++) {
      const i = k + 1; // 1-based like the SQL arrays
      const scenario = SCEN[k]!;
      const ago = AGO[k]!;
      const sentAgo = SENT_AGO[k]!;
      const ci = COMPANY[k]! - 1;
      const appt = addDays(today, -ago);
      const apptYear = Number(appt.slice(0, 4));
      const t0 = new Date(istMidnightUtc(appt)).getTime() + 11 * HOUR;
      const district = DISTRICTS[i % 10]!;
      const opp = OPP[i % 10]!;
      const reg = scenario === 'reg_sent' || scenario === 'reg_recv' || scenario === 'transferred' || scenario === 'assigned_other';
      const accident = addDays(appt, -(60 + i * 3));
      const title = `${CLAIMANTS[k]} vs. ${opp} & Ors.`;

      ctx.setClock(at(t0));
      const res = await engine.create_case({
        p_case: {
          company_id: DEMO_COMPANY_IDS[ci],
          appointment_ref_no: `${PREFIX[ci]}/MACT/${apptYear}/${String(1000 + i * 7).padStart(4, '0')}`,
          appointment_date: appt,
          case_number: `MACP No. ${100 + i * 13}/${apptYear - (i % 2)}`,
          case_type: i % 5 === 0 ? 'Injury (Grievous)' : i % 3 === 0 ? 'Death' : 'Injury',
          case_title: title,
          court_name: `Motor Accident Claims Tribunal, ${district}`,
          district,
          state: 'Uttar Pradesh',
          claimant_name: CLAIMANTS[k],
          opposite_party_name: opp,
          insurance_company: INSURER[ci],
          policy_number: `${PREFIX[ci]}${31000000 + i * 4111}P`,
          claim_number: `CLM/${PREFIX[ci]}/${500000 + i * 37}`,
          accident_date: accident,
          vehicle_reg_no: `${RTO[i % 10]} ${SERIES[(i * 3) % 10]} ${1000 + i * 211}`,
          claim_amount: String(250000 + i * 75000),
          description: `Road accident on ${dmy(accident)} near ${district}. Claimant seeks compensation under Sec. 166 M.V. Act.`,
          remarks: i % 4 === 0 ? 'Original appointment letter received by post' : null,
        },
        p_needs_registration: reg,
        p_allow_duplicate: false,
      });
      if (res.status !== 'created') throw new EngineError('UNKNOWN', `demo seed: case ${i} not created`);
      const id = res.case_id;
      const code = res.case_code;

      if (i % 3 === 0) await upload(t0 + 10 * 60_000, id, 'appointment_letter', 'Appointment Letter.pdf', code, title);
      if (i % 7 === 0) await upload(t0 + 20 * 60_000, id, 'fir', 'FIR Copy.png', code, title);

      let t = t0;
      // registration path
      if (reg) {
        t = nowMs - sentAgo * DAY;
        ctx.setClock(at(t0));
        ctx.write(() => {
          ctx.db.run(`UPDATE registration_tracking SET sent_at = ?, updated_at = ? WHERE case_id = ?`, [iso(t), iso(t), id]);
        });
        if (scenario !== 'reg_sent') {
          t += 5 * DAY;
          ctx.setClock(at(t));
          await engine.mark_registration_received({ p_case_id: id, p_at: iso(t), p_remarks: 'Registered copy received from company' });
        }
        if (scenario === 'transferred') {
          t += 2 * DAY;
          ctx.setClock(at(t));
          await engine.transfer_to_allocated({ p_case_id: id, p_remarks: 'Company confirmed appointment' });
        } else if (scenario === 'assigned_other') {
          t += 3 * DAY;
          ctx.setClock(at(t));
          await engine.assign_to_other_advocate({ p_case_id: id, p_reason: 'Company assigned the matter to its regional panel advocate' });
        }
      }

      // vakalatnama
      if (
        scenario === 'vak_recv' || scenario === 'prepared' || scenario === 'sent' || scenario === 'signed' ||
        scenario === 'closed' || scenario === 'archived_closed' || (scenario === 'transferred' && i % 2 === 0)
      ) {
        t = Math.min(t0 + Math.max(1, Math.min(7, Math.floor(ago / 2))) * DAY, nowMs - HOUR);
        if (scenario === 'transferred') t = nowMs - (sentAgo - 10) * DAY;
        ctx.setClock(at(t));
        await engine.mark_vakalatnama_received({
          p_case_id: id,
          p_at: iso(t),
          p_courier_name: i % 2 === 0 ? 'DTDC' : 'India Post (Speed Post)',
          p_courier_ref: `EZ${7000000 + i * 97}`,
          p_remarks: null,
        });
      }

      // jawabdawa preparation (draft upload auto-advances to prepared)
      if (scenario === 'prepared' || scenario === 'prepared_vak_pending') {
        t = Math.min(t0 + Math.max(2, Math.floor(ago / 2)) * DAY, nowMs - HOUR);
        await upload(t, id, 'jawabdawa_draft', 'Jawabdawa Draft.docx', code, title);
      }

      // jawabdawa sent / signed
      if (
        scenario === 'sent' || scenario === 'sent_vak_pending' || scenario === 'signed' || scenario === 'closed' ||
        scenario === 'archived_closed' || (scenario === 'transferred' && i % 3 === 0)
      ) {
        t = nowMs - (scenario === 'transferred' ? 3 : sentAgo) * DAY;
        if (i % 2 === 0) {
          ctx.setClock(at(t - 2 * DAY));
          await engine.mark_jawabdawa_prepared({ p_case_id: id, p_at: iso(t - 2 * DAY), p_remarks: 'Draft finalised' });
        }
        ctx.setClock(at(t));
        await engine.mark_jawabdawa_sent({ p_case_id: id, p_at: iso(t), p_courier_name: 'Blue Dart', p_courier_ref: `BD${9100000 + i * 53}`, p_remarks: null });
        if (scenario === 'signed' || scenario === 'closed' || scenario === 'archived_closed') {
          t += 9 * DAY;
          ctx.setClock(at(t));
          await engine.mark_jawabdawa_received({
            p_case_id: id,
            p_at: iso(t),
            p_courier_name: 'Blue Dart',
            p_courier_ref: `BD${9200000 + i * 59}`,
            p_remarks: 'Signed & stamped copy received',
          });
          await upload(t + HOUR, id, 'jawabdawa_signed', 'Jawabdawa Signed.pdf', code, title);
        }
      }

      // closing / archiving
      if (scenario === 'closed' || scenario === 'archived_closed') {
        t += 20 * DAY;
        ctx.setClock(at(t));
        const reasons = ['disposed', 'settled', 'withdrawn'] as const;
        await engine.close_case({ p_case_id: id, p_reason: reasons[i % 3]!, p_note: 'Award passed by the Tribunal' });
      }
      if (scenario === 'archived_closed') {
        t += 10 * DAY;
        ctx.setClock(at(t));
        await engine.archive_case({ p_case_id: id, p_reason: 'no_longer_required', p_note: 'File consigned to record room' });
      } else if (scenario === 'archived') {
        t = t0 + 15 * DAY;
        ctx.setClock(at(t));
        await engine.archive_case({ p_case_id: id, p_reason: 'other', p_note: 'Company withdrew the appointment' });
      }
    }

    // ---------- custom category, inactive company ----------
    ctx.setClock(now);
    ctx.write(() => {
      ctx.db.run(`INSERT OR IGNORE INTO document_categories (id, owner_id, code, name, sort_order, created_at) VALUES (?, ?, NULL, ?, 50, ?)`, [
        'c0000000-0000-4000-8001-0000000000a1',
        LOCAL_OWNER_ID,
        'Postmortem Report',
        iso(nowMs - 150 * DAY),
      ]);
      // Bajaj Allianz panel discontinued after its cases were allocated.
      ctx.db.run(`UPDATE companies SET status = 'inactive' WHERE id = ?`, [DEMO_COMPANY_IDS[5]!]);
    });

    // ---------- overdue alerts for today + older notifications read ----------
    generateOverdueNotifications(ctx, now);
    ctx.write(() => {
      const old = ctx.db.all<{ id: string; created_at: string }>(`SELECT id, created_at FROM notifications WHERE created_at < ?`, [
        iso(nowMs - 14 * DAY),
      ]);
      for (const n of old) ctx.db.run(`UPDATE notifications SET read_at = ? WHERE id = ?`, [iso(new Date(n.created_at).getTime() + HOUR), n.id]);
    });
  } finally {
    ctx.setClock(null);
  }
}

/**
 * Sample cases are recognised by the seed's fingerprint: a demo company id AND the generated description. Real cases
 * typed by the user never carry that exact description, so they are never removed, even under a demo company.
 */
const DEMO_DESCRIPTION_LIKE = 'Road accident on % near %. Claimant seeks compensation under Sec. 166 M.V. Act.';

function demoCaseIds(ctx: Ctx): string[] {
  const ph = DEMO_COMPANY_IDS.map(() => '?').join(', ');
  return ctx.db
    .all<{ id: string }>(`SELECT id FROM cases WHERE company_id IN (${ph}) AND description LIKE ?`, [...DEMO_COMPANY_IDS, DEMO_DESCRIPTION_LIKE])
    .map((r) => r.id);
}

export interface DemoDataSummary {
  cases: number;
  companies: number;
}

/** How much sample data there is (for the confirmation message). */
export function countDemoData(engine: Engine): DemoDataSummary {
  const { ctx } = engineInternal(engine);
  const ids = demoCaseIds(ctx);
  const ph = DEMO_COMPANY_IDS.map(() => '?').join(', ');
  const companies = ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM companies WHERE id IN (${ph})`, [...DEMO_COMPANY_IDS])?.n ?? 0;
  return { cases: ids.length, companies };
}

/**
 * Removes the sample cases (with their tracking, documents, activity and reminders) and the sample companies that no
 * longer have any case. Cases the user added are kept. When no case is left at all, the case-number counters restart.
 */
export async function removeDemoData(engine: Engine): Promise<DemoDataSummary & { files: number }> {
  const { ctx } = engineInternal(engine);
  const ids = demoCaseIds(ctx);
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 200) chunks.push(ids.slice(i, i + 200));
  const paths: string[] = [];
  for (const c of chunks) {
    const ph = c.map(() => '?').join(', ');
    paths.push(...ctx.db.all<{ storage_path: string }>(`SELECT storage_path FROM case_documents WHERE case_id IN (${ph})`, c).map((r) => r.storage_path));
  }
  let companies = 0;
  ctx.write(() => {
    for (const c of chunks) {
      const ph = c.map(() => '?').join(', ');
      ctx.db.run(`DELETE FROM notifications WHERE case_id IN (${ph})`, c);
      ctx.db.run(`DELETE FROM cases WHERE id IN (${ph})`, c); // tracking, documents, activity cascade
    }
    const ph = DEMO_COMPANY_IDS.map(() => '?').join(', ');
    companies = ctx.db.run(
      `DELETE FROM companies WHERE id IN (${ph}) AND NOT EXISTS (SELECT 1 FROM cases WHERE cases.company_id = companies.id)`,
      [...DEMO_COMPANY_IDS],
    ).changes;
    if ((ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM cases`)?.n ?? 0) === 0) ctx.db.run(`DELETE FROM case_code_counters`);
  });
  let files = 0;
  for (const p of paths) {
    try {
      await ctx.files.delete(p);
      files++;
    } catch {
      /* a missing file is fine; the daily orphan sweep catches leftovers */
    }
  }
  return { cases: ids.length, companies, files };
}
