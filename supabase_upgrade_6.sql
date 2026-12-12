-- supabase_upgrade_6.sql  —  update 10: organisation banner photo and organisation Insights indices
-- Run ONCE in Supabase → SQL Editor, after supabase_upgrade_5.sql. Safe to run twice.
alter table ecoscope_orgs add column if not exists banner text;   -- storage path | picture type | version, set by organisation admins

-- composite indices an organisation builds (My tools → Composite → Send to Insights, or the Insights index builder)
create table if not exists ecoscope_org_indices (
  id          uuid primary key,
  org_id      text not null references ecoscope_orgs(id) on delete cascade,
  name        text not null,
  spec        jsonb not null,           -- dimensions, components, indicators, weights, method
  data        jsonb,                    -- values the organisation uploaded or brought from other sources: {code: {ISO3: {year: value}}}
  created_by  text,
  updated_by  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists ecoscope_org_indices_org on ecoscope_org_indices (org_id, updated_at desc);
alter table ecoscope_org_indices enable row level security;   -- only the server (service key) reads and writes it
