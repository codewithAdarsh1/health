create table doctor_profiles (
  doctor_id uuid primary key references profiles(id),
  registration_number text not null unique,
  status text not null default 'pending' check (status in ('pending','verified','rejected')),
  reviewed_by uuid references profiles(id),
  reviewed_at timestamptz,
  review_reason text
);

create table medicine_products (
  id uuid primary key default gen_random_uuid(),
  brand text not null,
  company text not null,
  generic_name text not null,
  ingredients text[] not null,
  strength text not null,
  release_type text not null,
  form text not null,
  source text not null,
  reviewed_by text,
  reviewed_at timestamptz,
  unique (brand, company, strength, release_type, form)
);

create table idempotency_keys (
  user_id uuid not null references profiles(id),
  key uuid not null,
  endpoint text not null,
  status_code int,
  response jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);

alter table summaries add column model_version text, add column prompt_version text;
alter table audit_logs add column reason text;

create unique index appointments_no_double_booking
  on appointments(doctor_id, starts_at) where status <> 'cancelled';

alter table doctor_profiles enable row level security;
alter table medicine_products enable row level security;
alter table idempotency_keys enable row level security;
