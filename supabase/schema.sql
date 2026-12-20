-- ============================================================
-- Agenda de Ideias — schema do banco (Supabase / PostgreSQL)
-- Rode este arquivo inteiro no SQL Editor do Supabase.
-- É idempotente: pode rodar de novo sem duplicar nada.
--
-- Segurança: Row-Level Security (RLS) ATIVADO nas duas tabelas,
-- com policies apenas para o dono dos dados (auth.uid() = user_id).
-- Nenhuma policy pública/anon: sem login, ninguém lê nem escreve.
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- Assuntos (= categorias) ----------
create table if not exists public.categories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  name       text not null check (char_length(trim(name)) between 1 and 80),
  color      text,
  created_at timestamptz not null default now(),
  unique (user_id, name)
);

-- ---------- Ideias ----------
create table if not exists public.ideas (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  category_id        uuid not null references public.categories (id) on delete restrict,
  description        text not null check (char_length(trim(description)) between 1 and 2000),
  objective          text check (objective is null or char_length(objective) <= 300),
  due_date           date,
  due_date_suggested boolean not null default false,
  people             text[] not null default '{}',
  priority           text not null default 'media'
                     check (priority in ('baixa', 'media', 'critica')),
  status             text not null default 'pendente'
                     check (status in ('pendente', 'futuro', 'em_andamento', 'concluida')),
  alert              boolean not null default false,
  alert_days_before  integer not null default 1
                     check (alert_days_before between 0 and 30),
  completed_at       timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- Índices úteis para as listagens do app
create index if not exists categories_user_idx
  on public.categories (user_id);
create index if not exists ideas_user_status_idx
  on public.ideas (user_id, status);
create index if not exists ideas_user_due_date_idx
  on public.ideas (user_id, due_date);
create index if not exists ideas_category_idx
  on public.ideas (category_id);

-- updated_at automático
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists ideas_set_updated_at on public.ideas;
create trigger ideas_set_updated_at
  before update on public.ideas
  for each row execute function public.set_updated_at();

-- ---------- Row-Level Security ----------
alter table public.categories enable row level security;
alter table public.ideas      enable row level security;

-- categories: somente o dono
drop policy if exists "categories_select_own" on public.categories;
create policy "categories_select_own" on public.categories
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists "categories_insert_own" on public.categories;
create policy "categories_insert_own" on public.categories
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists "categories_update_own" on public.categories;
create policy "categories_update_own" on public.categories
  for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "categories_delete_own" on public.categories;
create policy "categories_delete_own" on public.categories
  for delete to authenticated using (auth.uid() = user_id);

-- ideas: somente o dono
drop policy if exists "ideas_select_own" on public.ideas;
create policy "ideas_select_own" on public.ideas
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists "ideas_insert_own" on public.ideas;
create policy "ideas_insert_own" on public.ideas
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists "ideas_update_own" on public.ideas;
create policy "ideas_update_own" on public.ideas
  for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "ideas_delete_own" on public.ideas;
create policy "ideas_delete_own" on public.ideas
  for delete to authenticated using (auth.uid() = user_id);

-- Conferência rápida (opcional): deve listar as duas tabelas com rls = true
-- select tablename, rowsecurity as rls from pg_tables
--  where schemaname = 'public' and tablename in ('categories', 'ideas');
