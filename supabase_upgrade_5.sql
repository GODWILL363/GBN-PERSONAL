-- supabase_upgrade_5.sql  —  plans (Free / Pro / Premium / Organisation), deputy administrators, approval queue, organisation accounts
-- Run ONCE in Supabase → SQL Editor. Safe to run twice. The app keeps working before it is run
-- (deputies and organisations then show "run supabase_upgrade_5.sql first").

-- 1. Plans: Enterprise is now called Premium
update ecoscope_users    set plan = 'premium'           where plan = 'enterprise';
update ecoscope_requests set requested_plan = 'premium' where requested_plan = 'enterprise';
update ecoscope_requests set current_plan   = 'premium' where current_plan   = 'enterprise';

-- 2. Deputy administrators: role 'deputy' plus the areas the owner grants, e.g. {"users":"view","news":"edit"}
alter table ecoscope_users add column if not exists admin_perms jsonb;

-- 3. Approval queue and audit trail of every deputy change
create table if not exists ecoscope_admin_approvals (
  id          text primary key,
  deputy      text not null,
  area        text not null,
  method      text not null,
  path        text not null,
  query       text,
  body        jsonb,
  summary     text,
  before      jsonb,
  revert      jsonb,
  status      text not null default 'pending',   -- pending | applying | approved | rejected | failed | published | reverted
  decided_by  text,
  decided_at  timestamptz,
  note        text,
  result      jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists ecoscope_admin_approvals_status on ecoscope_admin_approvals (status, created_at desc);
create index if not exists ecoscope_admin_approvals_deputy on ecoscope_admin_approvals (deputy, created_at desc);
alter table ecoscope_admin_approvals enable row level security;

-- 4. Premium organisations (the tables are shared with the IESGDI platform; created here if that SQL was never run)
create table if not exists ecoscope_orgs (
  id          text primary key,
  name        text not null,
  slug        text unique,
  country     text,
  kind        text,
  website     text,
  created_at  timestamptz not null default now(),
  created_by  text
);
alter table ecoscope_orgs add column if not exists seats integer not null default 10;
alter table ecoscope_orgs add column if not exists plan  text    not null default 'premium';
alter table ecoscope_orgs add column if not exists owner text;
create table if not exists ecoscope_org_members (
  org_id    text not null references ecoscope_orgs(id) on delete cascade,
  username  text not null,
  role      text not null check (role in ('admin','researcher','viewer')),
  added_at  timestamptz not null default now(),
  added_by  text,
  primary key (org_id, username)
);
create index if not exists ecoscope_org_members_user on ecoscope_org_members (username);
alter table ecoscope_orgs enable row level security;
alter table ecoscope_org_members enable row level security;

-- 5. Organisation accounts: organisations sign up with name, email and password; the EcoScope owner approves them.
--    account_type: individual (default) | org_owner (the account that signed the organisation up) | org_member (invited by the organisation) | org_removed
alter table ecoscope_users add column if not exists account_type text not null default 'individual';
alter table ecoscope_users add column if not exists org_id      text;
alter table ecoscope_users add column if not exists org_access  jsonb;   -- features the organisation lets this member use, e.g. {"finance":true,"ai":false}
alter table ecoscope_users add column if not exists org_title   text;    -- job title inside the organisation
create index if not exists ecoscope_users_org on ecoscope_users (org_id);
alter table ecoscope_orgs add column if not exists status     text not null default 'active';  -- pending | active | suspended | rejected
alter table ecoscope_orgs add column if not exists email      text;
alter table ecoscope_orgs add column if not exists team_size  text;
alter table ecoscope_orgs add column if not exists about      text;
alter table ecoscope_orgs add column if not exists approved_at timestamptz;
alter table ecoscope_orgs add column if not exists approved_by text;
