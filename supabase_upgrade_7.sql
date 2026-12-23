-- supabase_upgrade_7.sql  —  update 11: paid plans (Stripe and Paystack), free trials and discount codes
-- Run ONCE in Supabase → SQL Editor, after supabase_upgrade_6.sql. Safe to run twice.

-- where each person's plan came from: 'paid', 'trial' or 'manual' (given by an admin; billing never changes it)
alter table ecoscope_users add column if not exists plan_source   text;
alter table ecoscope_users add column if not exists plan_until    timestamptz;   -- paid or trial access runs until (plus grace days)
alter table ecoscope_users add column if not exists trial_used_at timestamptz;   -- one free trial per account

-- organisations: 'trial', 'active' (paid), 'manual' (invoiced by EcoScope), 'expired'; empty = older organisations (not billed)
alter table ecoscope_orgs add column if not exists billing_status text;
alter table ecoscope_orgs add column if not exists billing_until  timestamptz;

-- prices and options (one row, id 'main'), edited in Admin → Billing
create table if not exists ecoscope_billing (
  id   text primary key,
  data jsonb not null default '{}'::jsonb
);

-- one subscription per payer: owner = 'u:<username>' or 'o:<organisation id>'
create table if not exists ecoscope_subscriptions (
  id                   uuid primary key,
  owner                text not null,
  kind                 text not null,            -- user | org
  username             text,
  org_id               text,
  plan                 text not null,            -- pro | premium | organisation
  interval             text not null,            -- month | year
  seats                integer not null default 1,
  provider             text not null,            -- stripe | paystack
  provider_customer    text,
  provider_sub         text,                     -- Stripe subscription id
  card_auth            jsonb,                    -- Paystack reusable card: code, last4, brand (never the card number)
  status               text not null,            -- active | past_due | canceled | expired
  current_period_end   timestamptz,
  cancel_at_period_end boolean not null default false,
  auto_renew           boolean not null default true,
  amount               numeric(12,2),            -- next renewal amount
  currency             text,
  discount_code        text,
  discount_percent     numeric(5,2),
  discount_forever     boolean default false,
  pending_plan         jsonb,                    -- Paystack changes that start at the next renewal
  email                text,
  reminded_at          timestamptz,
  failed_at            timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create unique index if not exists ecoscope_subscriptions_owner on ecoscope_subscriptions (owner);
create index if not exists ecoscope_subscriptions_status on ecoscope_subscriptions (status, current_period_end);
create index if not exists ecoscope_subscriptions_provider_sub on ecoscope_subscriptions (provider_sub);

-- every payment received (the reference is unique, so a payment is never counted twice)
create table if not exists ecoscope_payments (
  id         uuid primary key,
  sub_id     uuid,
  owner      text not null,
  username   text,
  org_id     text,
  provider   text not null,
  reference  text not null unique,
  amount     numeric(12,2),
  currency   text,
  status     text not null,
  plan       text,
  interval   text,
  seats      integer,
  period_end timestamptz,
  code       text,
  paid_at    timestamptz not null default now()
);
create index if not exists ecoscope_payments_owner on ecoscope_payments (owner, paid_at desc);

-- discount codes (work with Stripe and Paystack)
create table if not exists ecoscope_discounts (
  code          text primary key,
  percent       numeric(5,2) not null,
  duration      text not null default 'once',   -- once (first payment) | forever
  plans         jsonb not null default '[]'::jsonb, -- [] = every plan; else any of "pro", "premium", "org"
  max_uses      integer,
  used          integer not null default 0,
  expires_at    timestamptz,
  active        boolean not null default true,
  note          text,
  stripe_coupon text,
  created_at    timestamptz not null default now(),
  created_by    text
);

-- only the server (service key) reads and writes these
alter table ecoscope_billing       enable row level security;
alter table ecoscope_subscriptions enable row level security;
alter table ecoscope_payments      enable row level security;
alter table ecoscope_discounts     enable row level security;
