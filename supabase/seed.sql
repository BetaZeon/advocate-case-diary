-- =============================================================================
-- Local demo seed. Runs after migrations on `supabase db reset`.
--   advocate@example.com / Password123!   (demo advocate, phone +919876543210)
--   other@example.com    / Password123!   (second tenant for RLS isolation checks)
-- Cases are created through the real RPCs (with request.jwt.claims set) so tracking rows,
-- activity and notifications are consistent; timestamps are then back-dated.
-- NOTE: seeded case_documents rows are inserted without storage objects; `pnpm db:reset` then runs
--       scripts/seed-files.mjs, which uploads a small sample file to every row's storage_path.
--       register_document requires the uploaded object to exist, so the seed inserts document rows
--       directly (pg_temp.seed_doc) with the same activity / jawabdawa auto-prepare side effects.
-- =============================================================================

-- ---------- auth users ----------
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, phone, phone_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, last_sign_in_at,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current,
  phone_change, phone_change_token, reauthentication_token, is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated',
   'advocate@example.com', extensions.crypt('Password123!', extensions.gen_salt('bf')), now() - interval '200 days',
   '+919876543210', now() - interval '200 days',
   '{"provider":"email","providers":["email"]}', '{"full_name":"Adv. Demo Advocate"}',
   now() - interval '200 days', now() - interval '200 days', null,
   '', '', '', '', '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated',
   'other@example.com', extensions.crypt('Password123!', extensions.gen_salt('bf')), now() - interval '100 days',
   null, null,
   '{"provider":"email","providers":["email"]}', '{"full_name":"Adv. Other User"}',
   now() - interval '100 days', now() - interval '100 days', null,
   '', '', '', '', '', '', '', '', false, false);

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
values
  ('11111111-1111-4111-8111-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111',
   '{"sub":"11111111-1111-4111-8111-111111111111","email":"advocate@example.com","email_verified":true,"phone_verified":false}',
   'email', now(), now() - interval '200 days', now() - interval '200 days'),
  ('22222222-2222-4222-8222-aaaaaaaaaaaa', '22222222-2222-4222-8222-222222222222', '22222222-2222-4222-8222-222222222222',
   '{"sub":"22222222-2222-4222-8222-222222222222","email":"other@example.com","email_verified":true,"phone_verified":false}',
   'email', now(), now() - interval '100 days', now() - interval '100 days');

-- ---------- companies ----------
insert into public.companies (id, owner_id, name, address, contact_person, contact_number, email, office_address, remarks, status, created_at)
values
  ('c0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'National Insurance Co. Ltd.',
   'Hazratganj, Lucknow, Uttar Pradesh 226001', 'Sh. R. K. Srivastava', '+91 522 2234567', 'lucknow.ro@nic.co.in',
   'Regional Office, Jeevan Bhawan, Hazratganj, Lucknow', 'Panel advocate since 2019', 'active', now() - interval '190 days'),
  ('c0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'The New India Assurance Co. Ltd.',
   'Vidhan Sabha Marg, Lucknow 226001', 'Smt. Neha Saxena', '+91 522 2618899', 'legal.lko@newindia.co.in',
   'Divisional Office II, Lucknow', null, 'active', now() - interval '190 days'),
  ('c0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', 'The Oriental Insurance Co. Ltd.',
   'Civil Lines, Kanpur 208001', 'Sh. Amit Verma', '+91 512 2304411', 'kanpur.claims@orientalinsurance.co.in',
   'Divisional Office, Mall Road, Kanpur', null, 'active', now() - interval '185 days'),
  ('c0000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'United India Insurance Co. Ltd.',
   'Sigra, Varanasi 221010', 'Sh. Pankaj Mishra', '+91 542 2223344', 'varanasi.legal@uiic.co.in',
   'Divisional Office, Sigra, Varanasi', 'MACT matters for Varanasi & Prayagraj', 'active', now() - interval '180 days'),
  ('c0000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111', 'ICICI Lombard General Insurance Co. Ltd.',
   'Gomti Nagar, Lucknow 226010', 'Ms. Priya Kapoor', '+91 98390 12345', 'motorclaims.legal@icicilombard.com',
   'Legal Cell, Vibhuti Khand, Gomti Nagar, Lucknow', null, 'active', now() - interval '175 days'),
  ('c0000000-0000-4000-8000-000000000006', '11111111-1111-4111-8111-111111111111', 'Bajaj Allianz General Insurance Co. Ltd.',
   'Ashok Marg, Lucknow 226001', 'Sh. Vivek Agarwal', '+91 99350 54321', 'legal.up@bajajallianz.co.in',
   'Zonal Office, Ashok Marg, Lucknow', 'Panel discontinued – no new appointments', 'active', now() - interval '175 days'),
  -- second tenant (same company name is allowed: uniqueness is per owner)
  ('c0000000-0000-4000-8000-0000000000f1', '22222222-2222-4222-8222-222222222222', 'National Insurance Co. Ltd.',
   'Kanpur', null, null, null, null, null, 'active', now() - interval '90 days');

-- helper: back-date everything the RPCs stamped with now() for one case
create function pg_temp.seed_stamp(p_case uuid, p_ts timestamptz)
returns void
language plpgsql
as $$
begin
  update public.case_activity set occurred_at = p_ts where case_id = p_case and occurred_at = now();
  update public.notifications set created_at = p_ts where case_id = p_case and created_at = now();
  update public.cases set closed_at = p_ts where id = p_case and closed_at = now();
  update public.cases set archived_at = p_ts where id = p_case and archived_at = now();
  update public.registration_tracking set decided_at = p_ts where case_id = p_case and decided_at = now();
  update public.registration_tracking set sent_at = p_ts where case_id = p_case and sent_at = now();
  update public.jawabdawa_tracking set prepared_at = p_ts where case_id = p_case and prepared_at = now();
  update public.case_documents set uploaded_at = p_ts where case_id = p_case and uploaded_at = now();
end;
$$;

-- helper: document row + activity as register_document would write them (no storage object)
create function pg_temp.seed_doc(p_case uuid, p_category uuid, p_file text, p_path text, p_mime text, p_size bigint)
returns uuid
language plpgsql
as $$
declare
  v_owner uuid;
  v_lifecycle public.case_lifecycle;
  v_stage public.jawabdawa_stage;
  v_cat_code text;
  v_cat_name text;
  v_id uuid;
begin
  select c.owner_id, c.lifecycle, j.stage into v_owner, v_lifecycle, v_stage
    from public.cases c join public.jawabdawa_tracking j on j.case_id = c.id where c.id = p_case;
  select code, name into v_cat_code, v_cat_name from public.document_categories where id = p_category;
  insert into public.case_documents (owner_id, case_id, category_id, file_name, storage_path, mime_type, size_bytes)
  values (v_owner, p_case, p_category, p_file, p_path, p_mime, p_size)
  returning id into v_id;
  perform private.log_activity(v_owner, p_case, 'document_uploaded',
    format('Document uploaded: %s (%s)', p_file, v_cat_name),
    jsonb_build_object('document_id', v_id, 'file_name', p_file, 'category_id', p_category,
                       'category_name', v_cat_name, 'mime_type', p_mime, 'size_bytes', p_size));
  if v_cat_code = 'jawabdawa_draft' and v_lifecycle = 'allocated' and v_stage = 'pending_preparation' then
    update public.jawabdawa_tracking set stage = 'prepared', prepared_at = now() where case_id = p_case;
    perform private.log_activity(v_owner, p_case, 'jawabdawa_prepared',
      format('Jawabdawa marked prepared (draft uploaded: %s)', p_file),
      jsonb_build_object('at', now(), 'auto', true, 'document_id', v_id, 'from', 'pending_preparation', 'to', 'prepared'));
  end if;
  return v_id;
end;
$$;

-- ---------- demo advocate's cases ----------
do $seed$
declare
  v_uid constant uuid := '11111111-1111-4111-8111-111111111111';
  -- scenario, days since appointment, company (1..6)
  v_scen text[] := array[
    'new','new','new','new','new','new',
    'vak_recv','vak_recv','vak_recv','vak_recv',
    'prepared','prepared','prepared',
    'prepared_vak_pending','prepared_vak_pending',
    'sent','sent','sent','sent','sent',
    'sent_vak_pending',
    'signed','signed','signed','signed',
    'reg_sent','reg_sent','reg_sent',
    'reg_recv','reg_recv',
    'transferred','transferred','transferred',
    'assigned_other','assigned_other',
    'closed','closed','closed',
    'archived','archived_closed'];
  v_ago int[] := array[
    3, 8, 12, 20, 35, 60,
    5, 18, 40, 75,
    9, 25, 50,
    22, 30,
    30, 45, 70, 90, 20,
    28,
    100, 120, 140, 160,
    10, 40, 55,
    70, 35,
    90, 110, 130,
    80, 150,
    170, 175, 180,
    60, 165];
  -- days ago the jawabdawa was sent (sent scenarios) / registration sent (reg scenarios)
  v_sent_ago int[] := array[
    0,0,0,0,0,0, 0,0,0,0, 0,0,0, 0,0,
    4, 15, 25, 8, 12,
    6,
    80, 100, 120, 140,
    10, 38, 50,
    65, 33,
    85, 105, 125,
    75, 145,
    160, 165, 170,
    0, 150];
  v_company int[] := array[
    1,2,3,4,5,1,
    2,3,1,4,
    5,1,2,
    3,4,
    1,2,5,3,4,
    1,
    2,6,3,6,
    1,4,5,
    2,3,
    1,4,2,
    5,6,
    6,1,3,
    2,4];
  v_claimants text[] := array[
    'Ramesh Kumar Yadav','Sunita Devi','Mohd. Irfan','Rajendra Prasad Verma','Kamla Devi','Ajay Singh Chauhan',
    'Pooja Mishra','Shiv Narayan Tiwari','Rukhsana Begum','Vinod Kumar Gupta','Anita Pandey','Suresh Chandra Maurya',
    'Geeta Rani','Abdul Kalam Ansari','Manoj Kumar Rawat','Savitri Devi','Deepak Kumar Shukla','Rani Kushwaha',
    'Harish Chandra Pal','Nirmala Srivastava','Sanjay Kumar Nishad','Phoolmati Devi','Rakesh Kumar Dubey',
    'Shabnam Khatoon','Brijesh Kumar Patel','Usha Rani Saxena','Ram Milan Yadav','Kiran Bala','Naresh Chand Agarwal',
    'Meena Kumari','Iqbal Ahmad','Santosh Kumar Lodhi','Lakshmi Devi','Pradeep Kumar Jaiswal','Rekha Tripathi',
    'Om Prakash Sharma','Gulshan Ara','Dinesh Kumar Rajput','Sarita Singh','Jagdish Prasad Kanaujia'];
  v_opp text[] := array[
    'Shyam Lal (Driver)','M/s Shiv Shakti Roadways','Rajesh Transport Co.','Mukesh Kumar (Owner)','M/s Gupta Logistics',
    'Ravi Shankar (Driver)','UPSRTC (Bus Depot Charbagh)','M/s Bharat Carriers','Salim Khan (Owner)','M/s Ganga Travels'];
  v_districts text[] := array['Lucknow','Kanpur Nagar','Varanasi','Prayagraj','Barabanki','Sitapur','Unnao','Rae Bareli','Hardoi','Ayodhya'];
  v_rto text[] := array['UP32','UP78','UP65','UP70','UP41','UP34','UP35','UP33','UP30','UP42'];
  v_series text[] := array['AB','CD','EF','GH','JK','LM','NP','QR','ST','UV'];
  v_insurer text[] := array['National Insurance','New India Assurance','Oriental Insurance','United India Insurance','ICICI Lombard','Bajaj Allianz'];
  v_prefix text[] := array['NIC','NIA','OIC','UII','ICL','BAG'];
  i int;
  v_res jsonb;
  v_case uuid;
  v_appt date;
  v_t0 timestamptz;
  v_t timestamptz;
  v_scenario text;
  v_district text;
  v_cat_draft uuid;
  v_cat_letter uuid;
  v_cat_signed uuid;
  v_cat_fir uuid;
  v_doc uuid;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  select id into v_cat_draft from public.document_categories where code = 'jawabdawa_draft';
  select id into v_cat_letter from public.document_categories where code = 'appointment_letter';
  select id into v_cat_signed from public.document_categories where code = 'jawabdawa_signed';
  select id into v_cat_fir from public.document_categories where code = 'fir';

  for i in 1 .. array_length(v_scen, 1) loop
    v_scenario := v_scen[i];
    v_appt := current_date - v_ago[i];
    v_t0 := (v_appt::timestamp + time '11:00') at time zone 'Asia/Kolkata';
    v_district := v_districts[1 + (i % 10)];

    v_res := public.create_case(
      jsonb_build_object(
        'company_id', 'c0000000-0000-4000-8000-00000000000' || v_company[i],
        'appointment_ref_no', format('%s/MACT/%s/%s', v_prefix[v_company[i]], extract(year from v_appt), lpad((1000 + i * 7)::text, 4, '0')),
        'appointment_date', v_appt::text,
        'case_number', format('MACP No. %s/%s', 100 + i * 13, extract(year from v_appt) - (i % 2)),
        'case_type', case when i % 5 = 0 then 'Injury (Grievous)' when i % 3 = 0 then 'Death' else 'Injury' end,
        'case_title', format('%s vs. %s & Ors.', v_claimants[i], v_opp[1 + (i % 10)]),
        'court_name', format('Motor Accident Claims Tribunal, %s', v_district),
        'district', v_district,
        'state', 'Uttar Pradesh',
        'claimant_name', v_claimants[i],
        'opposite_party_name', v_opp[1 + (i % 10)],
        'insurance_company', v_insurer[v_company[i]],
        'policy_number', format('%s%s%s', v_prefix[v_company[i]], 31000000 + i * 4111, 'P'),
        'claim_number', format('CLM/%s/%s', v_prefix[v_company[i]], 500000 + i * 37),
        'accident_date', (v_appt - (60 + i * 3))::text,
        'vehicle_reg_no', format('%s %s %s', v_rto[1 + (i % 10)], v_series[1 + ((i * 3) % 10)], 1000 + i * 211),
        'claim_amount', (250000 + i * 75000)::text,
        'description', format('Road accident on %s near %s. Claimant seeks compensation under Sec. 166 M.V. Act.',
                              to_char(v_appt - (60 + i * 3), 'DD-MM-YYYY'), v_district),
        'remarks', case when i % 4 = 0 then 'Original appointment letter received by post' end
      ),
      v_scenario in ('reg_sent', 'reg_recv', 'transferred', 'assigned_other'),
      false
    );
    v_case := (v_res ->> 'case_id')::uuid;
    update public.cases set created_at = v_t0 where id = v_case;
    perform pg_temp.seed_stamp(v_case, v_t0);

    -- appointment letter for a third of the cases
    if i % 3 = 0 then
      perform pg_temp.seed_doc(v_case, v_cat_letter, 'Appointment Letter.pdf',
        format('%s/%s/%s-appointment-letter.pdf', v_uid, v_case, gen_random_uuid()), 'application/pdf', 182340 + i);
      perform pg_temp.seed_stamp(v_case, v_t0 + interval '10 minutes');
    end if;
    if i % 7 = 0 then
      perform pg_temp.seed_doc(v_case, v_cat_fir, 'FIR Copy.jpg',
        format('%s/%s/%s-fir-copy.jpg', v_uid, v_case, gen_random_uuid()), 'image/jpeg', 845221 + i);
      perform pg_temp.seed_stamp(v_case, v_t0 + interval '20 minutes');
    end if;

    -- registration path
    if v_scenario in ('reg_sent', 'reg_recv', 'transferred', 'assigned_other') then
      v_t := now() - make_interval(days => v_sent_ago[i]);
      update public.registration_tracking set sent_at = v_t where case_id = v_case;
      perform pg_temp.seed_stamp(v_case, v_t0);
      if v_scenario <> 'reg_sent' then
        v_t := v_t + interval '5 days';
        perform public.mark_registration_received(v_case, v_t, 'Registered copy received from company');
        perform pg_temp.seed_stamp(v_case, v_t);
      end if;
      if v_scenario = 'transferred' then
        v_t := v_t + interval '2 days';
        perform public.transfer_to_allocated(v_case, 'Company confirmed appointment');
        perform pg_temp.seed_stamp(v_case, v_t);
      elsif v_scenario = 'assigned_other' then
        v_t := v_t + interval '3 days';
        perform public.assign_to_other_advocate(v_case, 'Company assigned the matter to its regional panel advocate');
        perform pg_temp.seed_stamp(v_case, v_t);
      end if;
    end if;

    -- vakalatnama
    if v_scenario in ('vak_recv', 'prepared', 'sent', 'signed', 'closed', 'archived_closed')
       or (v_scenario = 'transferred' and i % 2 = 0) then
      v_t := least(v_t0 + make_interval(days => greatest(1, least(7, v_ago[i] / 2))), now() - interval '1 hour');
      if v_scenario = 'transferred' then v_t := now() - make_interval(days => v_sent_ago[i] - 10); end if;
      perform public.mark_vakalatnama_received(v_case, v_t,
        case when i % 2 = 0 then 'DTDC' else 'India Post (Speed Post)' end,
        format('EZ%s', 7000000 + i * 97), null);
      perform pg_temp.seed_stamp(v_case, v_t);
    end if;

    -- jawabdawa preparation (draft upload auto-advances to prepared)
    if v_scenario in ('prepared', 'prepared_vak_pending') then
      v_t := least(v_t0 + make_interval(days => greatest(2, v_ago[i] / 2)), now() - interval '1 hour');
      perform pg_temp.seed_doc(v_case, v_cat_draft, 'Jawabdawa Draft.docx',
        format('%s/%s/%s-jawabdawa-draft.docx', v_uid, v_case, gen_random_uuid()),
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 48211 + i);
      perform pg_temp.seed_stamp(v_case, v_t);
    end if;

    -- jawabdawa sent / signed
    if v_scenario in ('sent', 'sent_vak_pending', 'signed', 'closed', 'archived_closed')
       or (v_scenario = 'transferred' and i % 3 = 0) then
      v_t := now() - make_interval(days => case when v_scenario = 'transferred' then 3 else v_sent_ago[i] end);
      if i % 2 = 0 then
        perform public.mark_jawabdawa_prepared(v_case, v_t - interval '2 days', 'Draft finalised');
        perform pg_temp.seed_stamp(v_case, v_t - interval '2 days');
      end if;
      perform public.mark_jawabdawa_sent(v_case, v_t, 'Blue Dart', format('BD%s', 9100000 + i * 53), null);
      perform pg_temp.seed_stamp(v_case, v_t);
      if v_scenario in ('signed', 'closed', 'archived_closed') then
        v_t := v_t + interval '9 days';
        perform public.mark_jawabdawa_received(v_case, v_t, 'Blue Dart', format('BD%s', 9200000 + i * 59), 'Signed & stamped copy received');
        perform pg_temp.seed_stamp(v_case, v_t);
        perform pg_temp.seed_doc(v_case, v_cat_signed, 'Jawabdawa Signed.pdf',
          format('%s/%s/%s-jawabdawa-signed.pdf', v_uid, v_case, gen_random_uuid()), 'application/pdf', 512004 + i);
        perform pg_temp.seed_stamp(v_case, v_t + interval '1 hour');
      end if;
    end if;

    -- closing / archiving
    if v_scenario in ('closed', 'archived_closed') then
      v_t := v_t + interval '20 days';
      perform public.close_case(v_case,
        (array['disposed', 'settled', 'withdrawn'])[1 + (i % 3)]::public.close_reason,
        'Award passed by the Tribunal');
      perform pg_temp.seed_stamp(v_case, v_t);
    end if;
    if v_scenario = 'archived_closed' then
      v_t := v_t + interval '10 days';
      perform public.archive_case(v_case, 'no_longer_required', 'File consigned to record room');
      perform pg_temp.seed_stamp(v_case, v_t);
    elsif v_scenario = 'archived' then
      v_t := v_t0 + interval '15 days';
      perform public.archive_case(v_case, 'other', 'Company withdrew the appointment');
      perform pg_temp.seed_stamp(v_case, v_t);
    end if;
  end loop;

  -- one custom document category
  insert into public.document_categories (owner_id, code, name, sort_order) values (v_uid, null, 'Postmortem Report', 50);
end;
$seed$;

-- ---------- second tenant ----------
do $seed2$
declare
  v_uid constant uuid := '22222222-2222-4222-8222-222222222222';
  v_res jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  v_res := public.create_case(
    jsonb_build_object(
      'company_id', 'c0000000-0000-4000-8000-0000000000f1',
      'appointment_ref_no', 'NIC/MACT/OTHER/0001',
      'appointment_date', (current_date - 20)::text,
      'case_title', 'Other Claimant vs. Other Owner',
      'claimant_name', 'Other Claimant',
      'claim_number', 'CLM/OTHER/1',
      'vehicle_reg_no', 'UP78 ZZ 9999'
    ), false, false);
  update public.cases set created_at = now() - interval '20 days' where id = (v_res ->> 'case_id')::uuid;
  perform pg_temp.seed_stamp((v_res ->> 'case_id')::uuid, now() - interval '20 days');
end;
$seed2$;

-- Bajaj Allianz panel discontinued after its cases were allocated.
update public.companies set status = 'inactive' where id = 'c0000000-0000-4000-8000-000000000006';

-- ---------- back-date updated_at columns to the last recorded activity ----------
alter table public.cases disable trigger set_updated_at;
alter table public.vakalatnama_tracking disable trigger set_updated_at;
alter table public.jawabdawa_tracking disable trigger set_updated_at;
alter table public.registration_tracking disable trigger set_updated_at;
alter table public.case_documents disable trigger set_updated_at;
alter table public.companies disable trigger set_updated_at;

with last as (
  select case_id, max(occurred_at) as ts from public.case_activity group by case_id
)
update public.cases c set updated_at = last.ts from last where last.case_id = c.id;

update public.vakalatnama_tracking t set updated_at = coalesce(t.received_at, c.created_at)
  from public.cases c where c.id = t.case_id;
update public.jawabdawa_tracking t set updated_at = coalesce(t.received_at, t.sent_at, t.prepared_at, c.created_at)
  from public.cases c where c.id = t.case_id;
update public.registration_tracking t set updated_at = coalesce(t.decided_at, t.received_at, t.sent_at, c.created_at)
  from public.cases c where c.id = t.case_id;
update public.case_documents set updated_at = uploaded_at;
update public.companies set updated_at = created_at + interval '1 day';

alter table public.cases enable trigger set_updated_at;
alter table public.vakalatnama_tracking enable trigger set_updated_at;
alter table public.jawabdawa_tracking enable trigger set_updated_at;
alter table public.registration_tracking enable trigger set_updated_at;
alter table public.case_documents enable trigger set_updated_at;
alter table public.companies enable trigger set_updated_at;

-- ---------- notifications: overdue alerts for today + mark older ones read ----------
select public.generate_overdue_notifications();
update public.notifications set read_at = created_at + interval '1 hour'
 where created_at < now() - interval '14 days';
