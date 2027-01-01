-- Agenda de Ideias — conferência de Row-Level Security (só leitura).
-- Rode no SQL Editor do Supabase depois do schema.sql.
-- Esperado: rls_ativo = true nas duas tabelas, 4 policies por
-- tabela (select/insert/update/delete), todas para authenticated
-- e nenhuma policy pública/anon.

select tablename, rowsecurity as rls_ativo
  from pg_tables
 where schemaname = 'public'
   and tablename in ('categories', 'ideas')
 order by tablename;

select tablename, policyname, cmd, roles, qual, with_check
  from pg_policies
 where schemaname = 'public'
   and tablename in ('categories', 'ideas')
 order by tablename, cmd;

-- Deve voltar 0 linhas: nenhuma policy para anon/public.
select tablename, policyname, roles
  from pg_policies
 where schemaname = 'public'
   and tablename in ('categories', 'ideas')
   and (roles @> array['anon']::name[]
        or roles @> array['public']::name[]);

-- Colunas da evolução de 31/12/2026 (devem aparecer as 3).
select table_name, column_name
  from information_schema.columns
 where table_schema = 'public'
   and ((table_name = 'ideas'
         and column_name in ('deleted_at', 'alert_sent_at'))
        or (table_name = 'categories'
            and column_name = 'name_normalized'))
 order by table_name, column_name;

-- Prova como três visitantes (manual, no app publicado):
-- 1. Dono logado: vê os próprios assuntos e ideias.
-- 2. Outra conta logada: não vê nenhum assunto/ideia do dono.
-- 3. Sem login (aba anônima): só a tela de entrar, nenhum dado.
-- O script tests/rls-check.mjs automatiza a parte anônima com a
-- chave anon pública, sem nenhuma credencial no código.
