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

-- ============================================================
-- Evolução 31/12/2026 (32 ajustes) — migração idempotente.
-- Rode este arquivo inteiro de novo no SQL Editor: o que já
-- existe é mantido, só o novo entra. Nada é apagado, exceto
-- assuntos duplicados só por acento/caixa (as ideias deles são
-- movidas para o assunto mais antigo antes).
-- ============================================================

-- Lixeira de 30 dias e estado real do alerta enviado.
alter table public.ideas add column if not exists deleted_at timestamptz;
alter table public.ideas add column if not exists alert_sent_at timestamptz;

-- Assunto único sem acento nem caixa.
create extension if not exists unaccent;

create or replace function public.normalize_subject(value text)
returns text
language sql
immutable
as $$
  select lower(trim(public.unaccent(coalesce(value, ''))));
$$;

alter table public.categories
  add column if not exists name_normalized text;

update public.categories
   set name_normalized = public.normalize_subject(name)
 where name_normalized is distinct from public.normalize_subject(name);

-- Funde assuntos duplicados só por acento/caixa (mantém o mais
-- antigo, move as ideias, apaga o duplicado vazio).
do $$
declare
  dup record;
  keeper uuid;
begin
  for dup in
    select user_id, name_normalized
      from public.categories
     group by user_id, name_normalized
    having count(*) > 1
  loop
    select id into keeper
      from public.categories
     where user_id = dup.user_id
       and name_normalized = dup.name_normalized
     order by created_at, id
     limit 1;
    update public.ideas i
       set category_id = keeper
      from public.categories c
     where i.category_id = c.id
       and c.user_id = dup.user_id
       and c.name_normalized = dup.name_normalized
       and c.id <> keeper;
    delete from public.categories
     where user_id = dup.user_id
       and name_normalized = dup.name_normalized
       and id <> keeper;
  end loop;
end $$;

create or replace function public.set_category_normalized()
returns trigger
language plpgsql
as $$
begin
  new.name_normalized := public.normalize_subject(new.name);
  return new;
end;
$$;

drop trigger if exists categories_set_normalized on public.categories;
create trigger categories_set_normalized
  before insert or update of name on public.categories
  for each row execute function public.set_category_normalized();

create unique index if not exists categories_user_normalized_uidx
  on public.categories (user_id, name_normalized);

-- Regras alinhadas com o app (objetivo curto de até 80, datas e
-- estados coerentes). Objetivos antigos maiores são cortados em
-- 80, como o app já faz ao salvar.
update public.ideas
   set objective = left(objective, 80)
 where objective is not null and char_length(objective) > 80;

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conname = 'ideas_objective_short') then
    alter table public.ideas add constraint ideas_objective_short
      check (objective is null or char_length(objective) <= 80);
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'ideas_completed_coherent') then
    alter table public.ideas add constraint ideas_completed_coherent
      check ((status = 'concluida') = (completed_at is not null));
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'ideas_suggested_needs_date') then
    alter table public.ideas add constraint ideas_suggested_needs_date
      check (not due_date_suggested or due_date is not null);
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'ideas_people_limit') then
    alter table public.ideas add constraint ideas_people_limit
      check (coalesce(array_length(people, 1), 0) <= 10);
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'ideas_alert_sent_needs_alert') then
    alter table public.ideas add constraint ideas_alert_sent_needs_alert
      check (alert_sent_at is null or alert);
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'categories_color_format') then
    alter table public.categories add constraint categories_color_format
      check (color is null or color ~ '^#[0-9a-fA-F]{6}$');
  end if;
end $$;

-- Índices das telas reais (lista, visões rápidas e lixeira).
create index if not exists ideas_user_open_idx
  on public.ideas (user_id, status, priority, due_date)
  where deleted_at is null;
create index if not exists ideas_user_trash_idx
  on public.ideas (user_id, deleted_at)
  where deleted_at is not null;

-- Realtime entre telas (sincronização). Se a publicação não
-- existir neste projeto, o app segue atualizando ao voltar à aba.
do $$
begin
  if exists (select 1 from pg_publication
              where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime'
                      and schemaname = 'public' and tablename = 'ideas') then
      alter publication supabase_realtime add table public.ideas;
    end if;
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime'
                      and schemaname = 'public' and tablename = 'categories') then
      alter publication supabase_realtime add table public.categories;
    end if;
  end if;
end $$;

-- Conferência rápida (opcional), deve mostrar as colunas novas:
-- select column_name from information_schema.columns
--  where table_schema = 'public' and table_name = 'ideas'
--    and column_name in ('deleted_at', 'alert_sent_at');
