-- FinanzasPro: esquema mínimo para sincronización entre dispositivos.
-- Ejecutar en Supabase → SQL Editor → New query → Paste → Run.

create table if not exists public.app_data (
    user_id uuid primary key references auth.users(id) on delete cascade,
    payload jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now()
);

alter table public.app_data enable row level security;

drop policy if exists "Los usuarios solo ven sus propios datos" on public.app_data;
create policy "Los usuarios solo ven sus propios datos"
    on public.app_data
    for all
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);
