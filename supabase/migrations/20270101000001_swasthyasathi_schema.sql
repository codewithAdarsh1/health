-- SwasthyaSathi Streamlined Schema (Direct Supabase + Strict RLS)
-- Preserves original reference migrations under "about the app/supabase/migrations/" untouched.
-- Security rules enforced:
--  1. RLS enabled on EVERY table in public.
--  2. Uses TO authenticated + ownership predicate (select auth.uid()) = user_id (never deprecated auth.role()).
--  3. Never references user_metadata in RLS authorization.
--  4. UPDATE policies include BOTH USING and WITH CHECK, paired with SELECT policies.
--  5. All foreign key & ownership columns indexed for RLS initPlan performance.
--  6. Trigger function uses fixed search_path and revokes public EXECUTE.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text not null default '',
  phone text not null default '',
  birth_year int check (birth_year is null or (birth_year between 1900 and 2027)),
  language text not null default 'ne' check (language in ('ne', 'en')),
  onboarding_completed boolean not null default false,
  doctor jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.allergies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  substance text not null check (char_length(substance) between 1 and 120),
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists idx_allergies_user_id on public.allergies(user_id);

create table if not exists public.consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('voice', 'recording', 'whatsapp', 'pharmacy_share')),
  granted boolean not null default false,
  version text not null default '1.0',
  updated_at timestamptz not null default now(),
  unique (user_id, type)
);
create index if not exists idx_consents_user_id on public.consents(user_id);

create table if not exists public.high_risk_medicines (
  generic_name text primary key,
  risk_note_en text not null,
  risk_note_ne text not null,
  weekly_only_warning boolean not null default false,
  reviewed_by text,
  reviewed_at timestamptz
);

create table if not exists public.visits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  doctor_name text,
  consent_given boolean not null default false,
  transcript text not null default '',
  plain_summary text,
  warning_signs text[] not null default '{}',
  follow_up text,
  extracted_medicines jsonb not null default '[]'::jsonb,
  extraction_mode text not null default 'offline_rules' check (extraction_mode in ('offline_rules', 'manual')),
  status text not null default 'draft' check (status in ('draft', 'saved')),
  created_at timestamptz not null default now(),
  saved_at timestamptz
);
create index if not exists idx_visits_user_id on public.visits(user_id);

create table if not exists public.medicines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  visit_id uuid references public.visits(id) on delete set null,
  generic_name text not null,
  strength text not null,
  release_type text not null default 'immediate' check (release_type in ('immediate', 'sustained', 'extended', 'delayed', 'unknown')),
  form text not null default 'tablet',
  brand text,
  company text,
  purpose text,
  dose text not null,
  schedule jsonb not null,
  duration_days int check (duration_days is null or duration_days > 0),
  side_effects text[] not null default '{}',
  ingredients text[] not null default '{}',
  source text not null default 'manual_entry' check (source in ('visit_confirmed', 'prescription_confirmed', 'manual_entry')),
  needs_doctor_check boolean not null default false,
  status text not null default 'active' check (status in ('active', 'stopped')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_medicines_user_active on public.medicines(user_id) where status = 'active';
create index if not exists idx_medicines_visit_id on public.medicines(visit_id);

create table if not exists public.reminder_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  medicine_id uuid not null references public.medicines(id) on delete cascade,
  slot_key text not null,
  due_at timestamptz not null,
  status text not null check (status in ('taken', 'skipped', 'missed')),
  responded_at timestamptz not null default now(),
  idempotency_key text not null,
  unique (user_id, medicine_id, slot_key)
);
create index if not exists idx_reminder_events_user_due on public.reminder_events(user_id, due_at);
create index if not exists idx_reminder_events_medicine_id on public.reminder_events(medicine_id);

create table if not exists public.pack_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  medicine_id uuid not null references public.medicines(id) on delete cascade,
  medicine_name text not null,
  pack jsonb not null,
  result text not null check (result in ('match', 'check_company', 'do_not_take', 'different_medicine', 'not_checked')),
  allergy_check text not null check (allergy_check in ('conflict', 'no_match_found', 'could_not_check')),
  matched_allergies text[] not null default '{}',
  same_medicine_different_company boolean not null default false,
  is_high_risk boolean not null default false,
  rule_version text not null,
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);
create index if not exists idx_pack_checks_user_id on public.pack_checks(user_id);
create index if not exists idx_pack_checks_medicine_id on public.pack_checks(medicine_id);

create table if not exists public.prescription_scans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  file_name text not null,
  raw_text text not null default '',
  overall_confidence int not null check (overall_confidence between 0 and 100),
  medicines jsonb not null default '[]'::jsonb,
  warning_signs text[] not null default '{}',
  follow_up text,
  status text not null default 'draft' check (status in ('draft', 'confirmed_with_flag', 'sent_to_doctor')),
  created_at timestamptz not null default now()
);
create index if not exists idx_prescription_scans_user_id on public.prescription_scans(user_id);

create table if not exists public.whatsapp_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  doctor_phone text not null,
  doctor_name text not null,
  reason text not null check (reason in ('verify_doctor', 'low_confidence_ocr', 'pack_warning', 'allergy_conflict', 'visit_clarification', 'manual_question')),
  short_summary text not null check (char_length(short_summary) <= 400),
  reference_code text not null,
  delivery_method text not null check (delivery_method in ('wa_me_handoff', 'cloud_api')),
  status text not null check (status in ('opened_whatsapp', 'sent', 'failed')),
  consent_confirmed boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_whatsapp_alerts_user_id on public.whatsapp_alerts(user_id);

-- Auto-create profile row on new signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, coalesce(new.email, ''), coalesce(new.raw_user_meta_data->>'full_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Enable RLS everywhere
alter table public.profiles enable row level security;
alter table public.allergies enable row level security;
alter table public.consents enable row level security;
alter table public.high_risk_medicines enable row level security;
alter table public.visits enable row level security;
alter table public.medicines enable row level security;
alter table public.reminder_events enable row level security;
alter table public.pack_checks enable row level security;
alter table public.prescription_scans enable row level security;
alter table public.whatsapp_alerts enable row level security;

-- Explicit Data API grants (paired with strict RLS below)
grant select, insert, update on public.profiles to authenticated;
grant select on public.high_risk_medicines to anon, authenticated;
grant select, insert, update, delete on
  public.allergies,
  public.consents,
  public.visits,
  public.medicines,
  public.reminder_events,
  public.pack_checks,
  public.prescription_scans,
  public.whatsapp_alerts
to authenticated;

-- profiles policies
create policy "profiles_select_own" on public.profiles for select
  to authenticated using ((select auth.uid()) = id);
create policy "profiles_insert_own" on public.profiles for insert
  to authenticated with check ((select auth.uid()) = id);
create policy "profiles_update_own" on public.profiles for update
  to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

-- high_risk_medicines is read-only reference data
create policy "high_risk_select_all" on public.high_risk_medicines for select
  to anon, authenticated using (true);

-- Owner-scoped policies for user medical tables
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'allergies',
    'consents',
    'visits',
    'medicines',
    'reminder_events',
    'pack_checks',
    'prescription_scans',
    'whatsapp_alerts'
  ] loop
    execute format('create policy "%I_select_own" on public.%I for select to authenticated using ((select auth.uid()) = user_id)', tbl, tbl);
    execute format('create policy "%I_insert_own" on public.%I for insert to authenticated with check ((select auth.uid()) = user_id)', tbl, tbl);
    execute format('create policy "%I_update_own" on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', tbl, tbl);
    execute format('create policy "%I_delete_own" on public.%I for delete to authenticated using ((select auth.uid()) = user_id)', tbl, tbl);
  end loop;
end $$;

-- Private prescription image storage bucket scoped per user folder (<uid>/<file>)
insert into storage.buckets (id, name, public)
values ('prescriptions', 'prescriptions', false)
on conflict (id) do nothing;

create policy "prescriptions_select_own" on storage.objects for select
  to authenticated using (bucket_id = 'prescriptions' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "prescriptions_insert_own" on storage.objects for insert
  to authenticated with check (bucket_id = 'prescriptions' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "prescriptions_update_own" on storage.objects for update
  to authenticated using (bucket_id = 'prescriptions' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'prescriptions' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "prescriptions_delete_own" on storage.objects for delete
  to authenticated using (bucket_id = 'prescriptions' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Seed DRAFT 18 high-risk medicines (requires clinician & pharmacist review before real clinical use)
insert into public.high_risk_medicines (generic_name, risk_note_en, risk_note_ne, weekly_only_warning) values
  ('carbamazepine', 'Seizures return or toxicity', 'छारेरोग फर्कन सक्छ वा विषाक्त हुन सक्छ', false),
  ('phenytoin', 'Seizures return or toxicity', 'छारेरोग फर्कन सक्छ वा विषाक्त हुन सक्छ', false),
  ('phenobarbital', 'Seizures return or toxicity', 'छारेरोग फर्कन सक्छ वा विषाक्त हुन सक्छ', false),
  ('primidone', 'Seizures return or toxicity', 'छारेरोग फर्कन सक्छ वा विषाक्त हुन सक्छ', false),
  ('lithium', 'Toxicity or illness returns', 'विषाक्तता वा रोग फर्कन सक्छ', false),
  ('ciclosporin', 'Organ rejection or toxicity', 'अंग अस्वीकार वा विषाक्तता हुन सक्छ', false),
  ('tacrolimus', 'Organ rejection or toxicity', 'अंग अस्वीकार वा विषाक्तता हुन सक्छ', false),
  ('insulin', 'Wrong type or strength', 'गलत प्रकार वा मात्रा खतरनाक हुन्छ', false),
  ('warfarin', 'Bleeding or clots', 'रक्तस्राव वा रगत जम्ने जोखिम', false),
  ('digoxin', 'Heart rhythm problems', 'मुटुको चालमा समस्या', false),
  ('theophylline', 'Toxicity or breathing worsens', 'विषाक्तता वा सास फेर्न गाह्रो', false),
  ('aminophylline', 'Toxicity or breathing worsens', 'विषाक्तता वा सास फेर्न गाह्रो', false),
  ('diltiazem', 'Release speed differs', 'शरीरमा औषधि घुलिने गति फरक हुन्छ', false),
  ('nifedipine', 'Release speed differs', 'शरीरमा औषधि घुलिने गति फरक हुन्छ', false),
  ('morphine', 'Overdose; release types differ', 'ओभरडोजको जोखिम; प्रकार फरक हुन्छ', false),
  ('methotrexate', 'Weekly dose taken daily can be fatal', 'हप्ताको औषधि दिनहुँ खाँदा ज्यान जान सक्छ', true),
  ('clozapine', 'Same brand & blood monitoring needed', 'उही ब्रान्ड र रगत जाँच आवश्यक', false),
  ('levothyroxine', 'Dose effect may shift with brand', 'कम्पनी फेरिँदा असर बदलिन सक्छ', false)
on conflict (generic_name) do nothing;
