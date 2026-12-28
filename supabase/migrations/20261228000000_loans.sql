-- =====================================================================
--  Créditos (hipotecario, auto, personal) y plan para pagarlos antes
--  La tabla de amortización no se guarda: se calcula con estos datos.
-- =====================================================================
create table if not exists finanzas.loans (
  id                 uuid primary key default gen_random_uuid(),
  group_id           uuid not null references finanzas.groups(id) on delete cascade,
  name               text not null,
  kind               text not null default 'other' check (kind in ('mortgage', 'auto', 'personal', 'other')),
  institution        text,
  last4              text check (last4 ~ '^[0-9]{4}$'),
  balance            numeric(14,2) not null check (balance >= 0),               -- lo que se debe de capital
  balance_date       date not null,                                             -- fecha de ese saldo
  annual_rate        numeric(7,4) not null check (annual_rate between 0 and 200), -- % anual, sin IVA
  interest_tax       numeric(4,3) not null default 0 check (interest_tax between 0 and 1), -- IVA sobre intereses
  payment            numeric(14,2) not null check (payment > 0),                -- mensualidad completa
  fees               numeric(14,2) not null default 0 check (fees >= 0),        -- seguros y comisiones dentro de la mensualidad
  next_due_date      date not null,                                             -- primer pago después de ese saldo
  original_amount    numeric(14,2) check (original_amount > 0),
  remaining_payments integer check (remaining_payments between 1 and 600),      -- según el banco
  bill_id            uuid references finanzas.bills(id) on delete set null,     -- recordatorio de pago
  created_by         uuid references auth.users(id) default auth.uid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists loans_group_idx on finanzas.loans(group_id);

-- Un plan por grupo
create table if not exists finanzas.loan_plans (
  group_id      uuid primary key references finanzas.groups(id) on delete cascade,
  strategy      text not null default 'avalanche' check (strategy in ('avalanche', 'snowball')),
  extra_monthly numeric(14,2) not null default 0 check (extra_monthly >= 0),
  extra_yearly  numeric(14,2) not null default 0 check (extra_yearly >= 0),
  yearly_month  smallint not null default 12 check (yearly_month between 1 and 12),
  updated_at    timestamptz not null default now()
);

alter table finanzas.loans enable row level security;
alter table finanzas.loan_plans enable row level security;
drop policy if exists "loans member all" on finanzas.loans;
create policy "loans member all" on finanzas.loans for all
  using (finanzas.is_group_member(group_id)) with check (finanzas.is_group_member(group_id));
drop policy if exists "loan_plans member all" on finanzas.loan_plans;
create policy "loan_plans member all" on finanzas.loan_plans for all
  using (finanzas.is_group_member(group_id)) with check (finanzas.is_group_member(group_id));
grant select, insert, update, delete on finanzas.loans, finanzas.loan_plans to authenticated;
grant all on finanzas.loans, finanzas.loan_plans to service_role;
