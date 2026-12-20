-- ============================================================
-- Agenda de Ideias — migração dos dados atuais (16/12/2026)
--
-- ANTES DE RODAR:
-- 1. Rode supabase/schema.sql.
-- 2. Crie o seu usuário em Authentication > Users (e-mail/senha)
--    e faça login no aplicativo pelo menos uma vez.
-- 3. Troque o e-mail abaixo pelo e-mail do seu usuário.
-- 4. Rode este arquivo no SQL Editor.
--
-- O script descobre o seu user_id pelo e-mail, então não precisa
-- copiar UUID nenhum. É idempotente por assunto e não duplica
-- ideias com a mesma descrição no mesmo assunto.
-- ============================================================

do $$
declare
  v_email   text := 'SEU-EMAIL@exemplo.com';  -- <<< TROQUE PELO SEU E-MAIL
  v_user_id uuid;
  v_trabalho uuid;
  v_viagem   uuid;
  v_escola   uuid;
begin
  select id into v_user_id from auth.users where email = v_email;
  if v_user_id is null then
    raise exception 'Usuário % não encontrado. Crie o usuário em Authentication > Users antes de rodar o seed.', v_email;
  end if;

  -- Assuntos (assunto = categoria), com cor fixa de cada um
  insert into public.categories (user_id, name, color) values
    (v_user_id, 'Trabalho', '#2563eb'),
    (v_user_id, 'Viagem',   '#059669'),
    (v_user_id, 'Escola',   '#d97706')
  on conflict (user_id, name) do nothing;

  select id into v_trabalho from public.categories where user_id = v_user_id and name = 'Trabalho';
  select id into v_viagem   from public.categories where user_id = v_user_id and name = 'Viagem';
  select id into v_escola   from public.categories where user_id = v_user_id and name = 'Escola';

  -- Ideias atuais
  insert into public.ideas
    (user_id, category_id, description, objective, due_date, due_date_suggested,
     people, priority, status, alert, alert_days_before, completed_at)
  select v_user_id, v_viagem,
         'Fazer uma viagem para Franca',
         'Viajar para Franca',
         date '2027-01-07', false,
         '{}', 'media', 'pendente', true, 1, null
  where not exists (
    select 1 from public.ideas
     where user_id = v_user_id and category_id = v_viagem
       and description = 'Fazer uma viagem para Franca');

  insert into public.ideas
    (user_id, category_id, description, objective, due_date, due_date_suggested,
     people, priority, status, alert, alert_days_before, completed_at)
  select v_user_id, v_trabalho,
         'Vamos ajustar o aplicativo agenda de ideias, a tela principal onde mostra todos os assuntos que estão pendentes, o histórico, retirar o objetivo, deixar a tela sem esse campo, não é necessário / Ajustar para gravar a data fim quando clicar em concluir outro ponto aqui é o campo objetivo ele tem que ser bastante reduzido bem conciso tá baseado no assunto conciso só uma frase Zinha bem curta',
         'Retirar o campo objetivo da tela principal do aplicativo agenda de ideias',
         date '2026-12-21', true,
         '{}', 'media', 'concluida', false, 1, timestamptz '2026-12-16 12:00:00-03'
  where not exists (
    select 1 from public.ideas
     where user_id = v_user_id and category_id = v_trabalho
       and description like 'Vamos ajustar o aplicativo agenda de ideias%');

  insert into public.ideas
    (user_id, category_id, description, objective, due_date, due_date_suggested,
     people, priority, status, alert, alert_days_before, completed_at)
  select v_user_id, v_trabalho,
         'Marcar uma reunião amanhã com o Vinícius sobre o Magalutex',
         'Reunião com Vinícius sobre o Magalutex',
         date '2026-12-15', false,
         array['Vinícius'], 'critica', 'concluida', false, 1,
         timestamptz '2026-12-16 12:00:00-03'
  where not exists (
    select 1 from public.ideas
     where user_id = v_user_id and category_id = v_trabalho
       and description = 'Marcar uma reunião amanhã com o Vinícius sobre o Magalutex');

  insert into public.ideas
    (user_id, category_id, description, objective, due_date, due_date_suggested,
     people, priority, status, alert, alert_days_before, completed_at)
  select v_user_id, v_trabalho,
         'Subir o aplicativo em produção amanhã às 10h00 da manhã e falar com Marcelo pra ele preparar tudo pra subir em produção',
         'Subir o aplicativo em produção amanhã às 10h00 da manhã',
         date '2026-12-15', false,
         array['Marcelo'], 'critica', 'concluida', false, 1,
         timestamptz '2026-12-16 12:00:00-03'
  where not exists (
    select 1 from public.ideas
     where user_id = v_user_id and category_id = v_trabalho
       and description like 'Subir o aplicativo em produção%');

  insert into public.ideas
    (user_id, category_id, description, objective, due_date, due_date_suggested,
     people, priority, status, alert, alert_days_before, completed_at)
  select v_user_id, v_trabalho,
         'Amanhã cedo vou ter agenda com a minha Squad',
         'Ter agenda com a minha Squad amanhã cedo',
         date '2026-12-15', false,
         '{}', 'media', 'concluida', false, 1,
         timestamptz '2026-12-14 12:00:00-03'
  where not exists (
    select 1 from public.ideas
     where user_id = v_user_id and category_id = v_trabalho
       and description = 'Amanhã cedo vou ter agenda com a minha Squad');

  insert into public.ideas
    (user_id, category_id, description, objective, due_date, due_date_suggested,
     people, priority, status, alert, alert_days_before, completed_at)
  select v_user_id, v_trabalho,
         'Deixar o suba funcionando no aplicativo, depois fazer o conector. Fazer uma revisão e melhoria no sistema de agenda pessoal, esse aplicativo que a gente está usando.',
         'Deixar o suba funcionando no aplicativo e melhorar o sistema de agenda pessoal',
         date '2026-12-21', true,
         '{}', 'media', 'concluida', false, 1,
         timestamptz '2026-12-14 12:00:00-03'
  where not exists (
    select 1 from public.ideas
     where user_id = v_user_id and category_id = v_trabalho
       and description like 'Deixar o suba funcionando%');

  insert into public.ideas
    (user_id, category_id, description, objective, due_date, due_date_suggested,
     people, priority, status, alert, alert_days_before, completed_at)
  select v_user_id, v_trabalho,
         'Ajustar o aplicativo de agenda de ideias, colocar mais cores e deixar simples. Tira excessos de teste e orientações',
         'Deixar o aplicativo de agenda de ideias simples e com mais cores, sem excessos de teste e orientações.',
         date '2026-12-21', true,
         '{}', 'baixa', 'concluida', false, 1,
         timestamptz '2026-12-14 12:00:00-03'
  where not exists (
    select 1 from public.ideas
     where user_id = v_user_id and category_id = v_trabalho
       and description like 'Ajustar o aplicativo de agenda de ideias%');

  raise notice 'Seed concluído para o usuário %.', v_email;
end $$;
