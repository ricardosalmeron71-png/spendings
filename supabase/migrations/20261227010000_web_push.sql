-- =====================================================================
--  Notificaciones de la app web instalada (Web Push), sin Firebase.
--  Es seguro correrlo más de una vez. Solo toca el esquema finanzas.
-- =====================================================================

-- Un renglón por navegador/celular que activó los avisos
create table if not exists finanzas.web_push_subscriptions (
  endpoint    text primary key,
  user_id     uuid not null references finanzas.profiles(id) on delete cascade,
  p256dh      text not null,
  auth        text not null,
  updated_at  timestamptz not null default now()
);
create index if not exists web_push_user_idx on finanzas.web_push_subscriptions(user_id);
alter table finanzas.web_push_subscriptions enable row level security;
drop policy if exists "web push own" on finanzas.web_push_subscriptions;
create policy "web push own" on finanzas.web_push_subscriptions for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Llaves con que el servidor firma los avisos. Las crea el servidor la primera vez y nadie más las lee.
create table if not exists finanzas.web_push_keys (
  id          boolean primary key default true check (id),
  public_key  text not null,
  private_key text not null,
  created_at  timestamptz not null default now()
);
alter table finanzas.web_push_keys enable row level security; -- sin políticas
revoke all on finanzas.web_push_keys from anon, authenticated;
grant all on finanzas.web_push_keys to service_role;
grant select, insert, update, delete on finanzas.web_push_subscriptions to authenticated;
grant all on finanzas.web_push_subscriptions to service_role;

-- Guarda el dispositivo a nombre de quien tiene la sesión abierta (si antes era de otra persona, cambia de dueño)
create or replace function finanzas.save_web_push(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = finanzas, public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into web_push_subscriptions as s (endpoint, user_id, p256dh, auth)
  values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = auth.uid(), p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();
end $$;
revoke execute on function finanzas.save_web_push(text, text, text) from public, anon;
grant execute on function finanzas.save_web_push(text, text, text) to authenticated;
