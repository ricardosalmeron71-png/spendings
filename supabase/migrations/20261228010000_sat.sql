-- =====================================================================
--  SAT: facturas recibidas y datos del año para estimar la declaración anual
--  Son privados: cada persona ve solo los suyos, no los comparte con el grupo.
-- =====================================================================
create table if not exists finanzas.sat_invoices (
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  uuid         uuid not null,                         -- folio fiscal
  issuer_rfc   text not null,
  issuer_name  text not null default '',
  receiver_rfc text not null,
  issued_on    date not null,                         -- en nómina con XML, la fecha de pago
  total        numeric(14,2) not null default 0,
  effect       text not null check (effect in ('I', 'E', 'P', 'N', 'T')),
  active       boolean not null default true,         -- false = cancelada
  excluded     boolean not null default false,        -- la persona la quitó de sus deducciones
  payment_form text,                                  -- clave del SAT; 01 = efectivo (solo con XML)
  taxable      numeric(14,2),                         -- nómina con XML: percepciones gravadas
  exempt       numeric(14,2),
  withheld     numeric(14,2),                         -- ISR retenido
  created_at   timestamptz not null default now(),
  primary key (user_id, uuid)
);

-- ¿Lo que cobra este emisor es gasto médico deducible?
create table if not exists finanzas.sat_issuers (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  rfc     text not null,
  medical boolean not null,
  primary key (user_id, rfc)
);

-- Lo que no viene en la lista de facturas
create table if not exists finanzas.sat_years (
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year          smallint not null check (year between 2000 and 2100),
  income        numeric(14,2) check (income >= 0),        -- total de sueldos, con lo exento
  exempt        numeric(14,2) check (exempt >= 0),
  withheld      numeric(14,2) check (withheld >= 0),
  mortgage_paid numeric(14,2) check (mortgage_paid >= 0), -- interés nominal
  mortgage_real numeric(14,2) check (mortgage_real >= 0), -- el deducible
  other_capped  numeric(14,2) check (other_capped >= 0),
  uncapped      numeric(14,2) check (uncapped >= 0),      -- colegiaturas, donativos, retiro
  updated_at    timestamptz not null default now(),
  primary key (user_id, year)
);

do $$
declare t text;
begin
  foreach t in array array['sat_invoices', 'sat_issuers', 'sat_years'] loop
    execute format('alter table finanzas.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on finanzas.%I', t);
    execute format('create policy "own rows" on finanzas.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('grant select, insert, update, delete on finanzas.%I to authenticated', t);
    execute format('grant all on finanzas.%I to service_role', t);
  end loop;
end $$;
