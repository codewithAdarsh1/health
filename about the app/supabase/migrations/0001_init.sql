create type user_role as enum ('patient','doctor','pharmacist','admin');
create type care_kind as enum ('doctor','pharmacist');
create type consent_type as enum ('voice','recording','pharmacy_share','whatsapp');
create type summary_status as enum ('draft','approved','rejected');
create type pack_result as enum ('match','check_company','do_not_take','different_medicine','not_checked');

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role user_role not null default 'patient',
  full_name text not null default '',
  language text not null default 'ne' check (language in ('ne','en')),
  phone text,
  created_at timestamptz not null default now()
);

create table care_links (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references profiles(id),
  member_id uuid not null references profiles(id),
  kind care_kind not null,
  consented_at timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index care_links_active on care_links(patient_id, member_id, kind) where revoked_at is null;

create table consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id),
  type consent_type not null,
  version text not null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table allergies (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references profiles(id),
  substance text not null,
  note text
);

create table documents (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references profiles(id),
  storage_path text not null,
  extracted jsonb,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

create table visits (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references profiles(id),
  doctor_id uuid not null references profiles(id),
  status text not null default 'open' check (status in ('open','closed')),
  transcript text,
  pre_visit jsonb,
  created_at timestamptz not null default now()
);

create table summaries (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references visits(id),
  content jsonb not null,
  status summary_status not null default 'draft',
  approved_by uuid references profiles(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  check (status <> 'approved' or (approved_by is not null and approved_at is not null))
);

create table medicines (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references profiles(id),
  summary_id uuid references summaries(id),
  generic_name text not null,
  strength text not null,
  release_type text not null default 'unknown',
  form text not null,
  brand text,
  company text,
  purpose text,
  dose text not null,
  schedule jsonb not null,
  side_effects text[] not null default '{}',
  duration_days int,
  source text not null check (source in ('doctor_approved','patient_confirmed')),
  status text not null default 'active' check (status in ('active','stopped')),
  created_at timestamptz not null default now()
);

create table reminder_events (
  id uuid primary key default gen_random_uuid(),
  medicine_id uuid not null references medicines(id),
  patient_id uuid not null references profiles(id),
  due_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending','taken','missed','skipped')),
  responded_at timestamptz,
  unique (medicine_id, due_at)
);

create table high_risk_medicines (
  generic_name text primary key,
  risk_note text not null,
  reviewed_by text,
  reviewed_at timestamptz
);

create table pack_checks (
  id uuid primary key default gen_random_uuid(),
  medicine_id uuid not null references medicines(id),
  patient_id uuid not null references profiles(id),
  pack jsonb not null,
  result pack_result not null,
  rule_version text not null,
  created_at timestamptz not null default now()
);

create table appointments (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references profiles(id),
  doctor_id uuid not null references profiles(id),
  starts_at timestamptz not null,
  status text not null default 'requested' check (status in ('requested','confirmed','cancelled'))
);

create table questions (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references profiles(id),
  doctor_id uuid not null references profiles(id),
  body text not null check (char_length(body) between 1 and 1000),
  status text not null default 'open' check (status in ('open','answered')),
  answer text,
  answered_at timestamptz,
  created_at timestamptz not null default now()
);

create table alerts (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references profiles(id),
  patient_id uuid not null references profiles(id),
  kind text not null,
  status text not null default 'queued' check (status in ('queued','sent','delivered','failed')),
  wa_message_id text,
  created_at timestamptz not null default now()
);

create table safety_events (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references profiles(id),
  rule_id text not null,
  source text not null check (source in ('voice','text','button')),
  created_at timestamptz not null default now()
);

create table audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid,
  action text not null,
  target_type text not null,
  target_id uuid,
  created_at timestamptz not null default now()
);

create index on visits(patient_id);
create index on visits(doctor_id);
create index on medicines(patient_id) where status = 'active';
create index on reminder_events(patient_id, due_at);
create index on questions(doctor_id, status);

create function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, full_name) values (new.id, coalesce(new.raw_user_meta_data->>'full_name',''));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

do $$ declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- DRAFT list from the product plan. A doctor and pharmacist must review before any real use.
insert into high_risk_medicines (generic_name, risk_note) values
 ('carbamazepine','fits return or poisoning'),('phenytoin','fits return or poisoning'),
 ('phenobarbital','fits return or poisoning'),('primidone','fits return or poisoning'),
 ('lithium','poisoning or illness returns'),('ciclosporin','organ rejection or poisoning'),
 ('tacrolimus','organ rejection or poisoning'),('insulin','wrong type or strength'),
 ('warfarin','bleeding or clots'),('digoxin','heart rhythm problems'),
 ('theophylline','poisoning or breathing worse'),('aminophylline','poisoning or breathing worse'),
 ('diltiazem','release speed differs'),('nifedipine','release speed differs'),
 ('morphine','overdose, release types differ'),('methotrexate','weekly dose taken daily can kill'),
 ('clozapine','same brand and blood monitoring'),('levothyroxine','dose effect may change');
