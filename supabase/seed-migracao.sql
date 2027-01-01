-- Agenda de Ideias — migração conferida em 31/12/2026 (rodar depois do schema.sql novo) (5 assuntos, 13 ideias: 3 em aberto, 10 concluídas)
-- Conferido no aplicativo em 27/12/2026: em aberto Franca 07/01/2027 (Trabalho, com Lucas),
-- 'Comprar ração para gato' (Casa) e 'Olá, tudo bem, gostaria de falar, tudo pronto aqui'
-- (Conversa), ambas criadas em 26/12/2026 com data sugerida 02/01/2027;
-- encanador concluído em 23/12/2026; item do Paulo Junior não consta mais.
-- Idempotente: não duplica.
-- Troque o e-mail abaixo pelo e-mail do seu usuário do Supabase e rode no SQL Editor.
do $$
declare
  v_email text := 'SEU-EMAIL@exemplo.com';  -- <<< TROQUE PELO SEU E-MAIL
  v_user_id uuid;
  v_cat uuid;
begin
  select id into v_user_id from auth.users where email = v_email;
  if v_user_id is null then raise exception 'Usuário % não encontrado.', v_email; end if;
  insert into public.categories (user_id, name, color) values
    (v_user_id,'Trabalho','#2563eb'),(v_user_id,'Escola','#d97706'),(v_user_id,'Viagem','#059669'),(v_user_id,'Casa','#7c3aed'),(v_user_id,'Conversa','#db2777')
  on conflict (user_id, name) do nothing;
  select id into v_cat from public.categories where user_id=v_user_id and name='Trabalho';
  insert into public.ideas (user_id,category_id,description,objective,due_date,due_date_suggested,people,priority,status,alert,alert_days_before,completed_at,created_at,updated_at)
  select v_user_id,v_cat,'Ajustar o aplicativo de agenda de ideias, colocar mais cores e deixar simples. Tira excessos de teste e orientações','Deixar o aplicativo de agenda de ideias simples e com mais cores, sem excessos de teste e orientações.',date '2026-12-21',true,{},'baixa','concluida',false,1,to_timestamp(1797289277974/1000.0),to_timestamp(1797288868376/1000.0),to_timestamp(1797289277974/1000.0)
  where not exists (select 1 from public.ideas where user_id=v_user_id and category_id=v_cat and description='Ajustar o aplicativo de agenda de ideias, colocar mais cores e deixar simples. Tira excessos de teste e orientações');
  select id into v_cat from public.categories where user_id=v_user_id and name='Trabalho';
  insert into public.ideas (user_id,category_id,description,objective,due_date,due_date_suggested,people,priority,status,alert,alert_days_before,completed_at,created_at,updated_at)
  select v_user_id,v_cat,'Deixar o suba funcionando no aplicativo, depois fazer o conector. Fazer uma revisão e melhoria no sistema de agenda pessoal, esse aplicativo que a gente está usando.','Deixar o suba funcionando no aplicativo e melhorar o sistema de agenda pessoal',date '2026-12-21',true,{},'media','concluida',false,1,to_timestamp(1797289535200/1000.0),to_timestamp(1797289407860/1000.0),to_timestamp(1797289535200/1000.0)
  where not exists (select 1 from public.ideas where user_id=v_user_id and category_id=v_cat and description='Deixar o suba funcionando no aplicativo, depois fazer o conector. Fazer uma revisão e melhoria no sistema de agenda pessoal, esse aplicativo que a gente está usando.');
  select id into v_cat from public.categories where user_id=v_user_id and name='Trabalho';
  insert into public.ideas (user_id,category_id,description,objective,due_date,due_date_suggested,people,priority,status,alert,alert_days_before,completed_at,created_at,updated_at)
  select v_user_id,v_cat,'Amanhã cedo vou ter agenda com a minha Squad','Ter agenda com a minha Squad amanhã cedo',date '2026-12-15',false,{},'media','concluida',false,1,to_timestamp(1797289536981/1000.0),to_timestamp(1797289490286/1000.0),to_timestamp(1797289536981/1000.0)
  where not exists (select 1 from public.ideas where user_id=v_user_id and category_id=v_cat and description='Amanhã cedo vou ter agenda com a minha Squad');
  select id into v_cat from public.categories where user_id=v_user_id and name='Trabalho';
  insert into public.ideas (user_id,category_id,description,objective,due_date,due_date_suggested,people,priority,status,alert,alert_days_before,completed_at,created_at,updated_at)
  select v_user_id,v_cat,'Viagem a trabalho para Franca para a Liquidação Fantastica da Magalu','Planejar a viagem a trabalho',date '2027-01-07',false,array['Lucas'],'media','pendente',true,1,null,to_timestamp(1797289901107/1000.0),to_timestamp(1798135695283/1000.0)
  where not exists (select 1 from public.ideas where user_id=v_user_id and description in ('Viagem a trabalho para Franca para a Liquidação Fantastica da Magalu','Fazer uma viagem para Franca'));
  -- Sincroniza a linha da Franca já migrada (descrição antiga ou atual,
  -- inclusive a pessoa citada, Lucas, registrada em 24/12/2026).
  update public.ideas
     set category_id=v_cat,
         description='Viagem a trabalho para Franca para a Liquidação Fantastica da Magalu',
         objective='Planejar a viagem a trabalho',
         due_date=date '2027-01-07', due_date_suggested=false,
         people=array['Lucas'], priority='media',
         status='pendente', alert=true, alert_days_before=1,
         completed_at=null,
         updated_at=greatest(updated_at, to_timestamp(1798135695283/1000.0))
   where user_id=v_user_id and description in
     ('Fazer uma viagem para Franca',
      'Viagem a trabalho para Franca para a Liquidação Fantastica da Magalu');
  select id into v_cat from public.categories where user_id=v_user_id and name='Trabalho';
  insert into public.ideas (user_id,category_id,description,objective,due_date,due_date_suggested,people,priority,status,alert,alert_days_before,completed_at,created_at,updated_at)
  select v_user_id,v_cat,'Subir o aplicativo em produção amanhã às 10h00 da manhã e falar com Marcelo pra ele preparar tudo pra subir em produção','Subir o aplicativo em produção amanhã às 10h00 da manhã',date '2026-12-15',false,array['Marcelo'],'critica','concluida',false,1,to_timestamp(1797440416696/1000.0),to_timestamp(1797290077267/1000.0),to_timestamp(1797440416696/1000.0)
  where not exists (select 1 from public.ideas where user_id=v_user_id and category_id=v_cat and description='Subir o aplicativo em produção amanhã às 10h00 da manhã e falar com Marcelo pra ele preparar tudo pra subir em produção');
  select id into v_cat from public.categories where user_id=v_user_id and name='Trabalho';
  insert into public.ideas (user_id,category_id,description,objective,due_date,due_date_suggested,people,priority,status,alert,alert_days_before,completed_at,created_at,updated_at)
  select v_user_id,v_cat,'Marcar uma reunião amanhã com o Vinícius sobre o Magalutex','Reunião com Vinícius sobre o Magalutex',date '2026-12-15',false,array['Vinícius'],'critica','concluida',false,1,to_timestamp(1797440410936/1000.0),to_timestamp(1797290152308/1000.0),to_timestamp(1797440410936/1000.0)
  where not exists (select 1 from public.ideas where user_id=v_user_id and category_id=v_cat and description='Marcar uma reunião amanhã com o Vinícius sobre o Magalutex');
  select id into v_cat from public.categories where user_id=v_user_id and name='Trabalho';
  insert into public.ideas (user_id,category_id,description,objective,due_date,due_date_suggested,people,priority,status,alert,alert_days_before,completed_at,created_at,updated_at)
  select v_user_id,v_cat,'Vamos ajustar o aplicativo agenda de ideias, a tela principal onde mostra todos os assuntos que estão pendentes, o histórico, retirar o objetivo, deixar a tela sem esse campo, não é necessário
Ajustar para gravar a data fim quando clicar em concluir outro ponto aqui é o campo objetivo ele tem que ser bastante reduzido bem conciso tá baseado no assunto conciso só uma frase Zinha bem curta','Retirar o campo objetivo da tela principal do aplicativo agenda de ideias',date '2026-12-21',true,{},'media','concluida',false,1,to_timestamp(1797440420551/1000.0),to_timestamp(1797303296187/1000.0),to_timestamp(1797440420551/1000.0)
  where not exists (select 1 from public.ideas where user_id=v_user_id and category_id=v_cat and description='Vamos ajustar o aplicativo agenda de ideias, a tela principal onde mostra todos os assuntos que estão pendentes, o histórico, retirar o objetivo, deixar a tela sem esse campo, não é necessário
Ajustar para gravar a data fim quando clicar em concluir outro ponto aqui é o campo objetivo ele tem que ser bastante reduzido bem conciso tá baseado no assunto conciso só uma frase Zinha bem curta');
  select id into v_cat from public.categories where user_id=v_user_id and name='Trabalho';
  insert into public.ideas (user_id,category_id,description,objective,due_date,due_date_suggested,people,priority,status,alert,alert_days_before,completed_at,created_at,updated_at)
  select v_user_id,v_cat,'Na tela de cadastro e edição de ideias vamos ajustar o layout o botão de revisar sempre tem que ser apresentado antes de salvar e ao revisar tem que já posicionar em cima de salvar uma forma simples com relação ao campo de data ele tá muito grande tá ocupando uma área muito grande na edição é pra reduzir o máximo que consiga possível mas que seja legível tem botões tem informações que você também pode tirar do tipo sugerir os campos de de objetivos esses pessoas datas prioridade status deve ser bastante reduzido tem que ser apresentado de uma forma bastante discreta os botões Zinho também cê pode transformar eles em em ícones igual foi feito na tela de consulta na tela principal tanto o campo e quando eu abria a tela de edição de de visualizar os registros deve sumir desaparecer e só aparecer quando salvar ou fechar a tela e volta a tela normal','Resolver pendência do trabalho',date '2026-12-17',false,{},'media','concluida',false,1,to_timestamp(1797687762726/1000.0),to_timestamp(1797464830788/1000.0),to_timestamp(1797687762726/1000.0)
  where not exists (select 1 from public.ideas where user_id=v_user_id and category_id=v_cat and description='Na tela de cadastro e edição de ideias vamos ajustar o layout o botão de revisar sempre tem que ser apresentado antes de salvar e ao revisar tem que já posicionar em cima de salvar uma forma simples com relação ao campo de data ele tá muito grande tá ocupando uma área muito grande na edição é pra reduzir o máximo que consiga possível mas que seja legível tem botões tem informações que você também pode tirar do tipo sugerir os campos de de objetivos esses pessoas datas prioridade status deve ser bastante reduzido tem que ser apresentado de uma forma bastante discreta os botões Zinho também cê pode transformar eles em em ícones igual foi feito na tela de consulta na tela principal tanto o campo e quando eu abria a tela de edição de de visualizar os registros deve sumir desaparecer e só aparecer quando salvar ou fechar a tela e volta a tela normal');
  select id into v_cat from public.categories where user_id=v_user_id and name='Casa';
  insert into public.ideas (user_id,category_id,description,objective,due_date,due_date_suggested,people,priority,status,alert,alert_days_before,completed_at,created_at,updated_at)
  select v_user_id,v_cat,'Contratar um encanador pra arrumar o registro do chuveiro. Aparentemente o chuveiro está vazando e pegando aos pisos do banheiro, inclusive do banheiro social da suíte. Então contratar alguém pra dar uma olhada e corrigir esse vazamento.','Resolver pendência da casa',date '2027-01-13',false,{},'media','concluida',false,1,to_timestamp(1798036958187/1000.0),to_timestamp(1797563763491/1000.0),to_timestamp(1798036958187/1000.0)
  where not exists (select 1 from public.ideas where user_id=v_user_id and category_id=v_cat and description='Contratar um encanador pra arrumar o registro do chuveiro. Aparentemente o chuveiro está vazando e pegando aos pisos do banheiro, inclusive do banheiro social da suíte. Então contratar alguém pra dar uma olhada e corrigir esse vazamento.');
  -- Se a migração anterior já rodou, o insert acima não altera a linha existente;
  -- esta atualização sincroniza a conclusão do encanador feita em 23/12/2026.
  update public.ideas
     set status='concluida', due_date=date '2027-01-13',
         completed_at=to_timestamp(1798036958187/1000.0),
         updated_at=greatest(updated_at, to_timestamp(1798036958187/1000.0))
   where user_id=v_user_id and category_id=v_cat
     and description='Contratar um encanador pra arrumar o registro do chuveiro. Aparentemente o chuveiro está vazando e pegando aos pisos do banheiro, inclusive do banheiro social da suíte. Então contratar alguém pra dar uma olhada e corrigir esse vazamento.';
  select id into v_cat from public.categories where user_id=v_user_id and name='Trabalho';
  insert into public.ideas (user_id,category_id,description,objective,due_date,due_date_suggested,people,priority,status,alert,alert_days_before,completed_at,created_at,updated_at)
  select v_user_id,v_cat,'Eu queria que você melhorasse o layout também da tela de cadastro de assuntos, algo bem sutil, pequenininha e discreto, e confirmar antes de','Resolver pendência do trabalho',date '2026-12-27',true,{},'media','concluida',false,1,to_timestamp(1797870861548/1000.0),to_timestamp(1797786841026/1000.0),to_timestamp(1797870861548/1000.0)
  where not exists (select 1 from public.ideas where user_id=v_user_id and category_id=v_cat and description='Eu queria que você melhorasse o layout também da tela de cadastro de assuntos, algo bem sutil, pequenininha e discreto, e confirmar antes de');
  select id into v_cat from public.categories where user_id=v_user_id and name='Trabalho';
  insert into public.ideas (user_id,category_id,description,objective,due_date,due_date_suggested,people,priority,status,alert,alert_days_before,completed_at,created_at,updated_at)
  select v_user_id,v_cat,'Segunda-feira vou ter uma agenda de todo o escopo do ano até o final de 2026.','Resolver pendência do trabalho',date '2026-12-21',false,{},'media','concluida',true,1,to_timestamp(1797905729564/1000.0),to_timestamp(1797787153518/1000.0),to_timestamp(1797905729564/1000.0)
  where not exists (select 1 from public.ideas where user_id=v_user_id and category_id=v_cat and description='Segunda-feira vou ter uma agenda de todo o escopo do ano até o final de 2026.');
  -- Item 'Falar amanhã com Paulo Junior' não consta mais no aplicativo em 24/12/2026;
  -- remove a linha se uma migração anterior a criou.
  delete from public.ideas where user_id=v_user_id and description='Falar amanhã com Paulo Junior';
  -- Ideias criadas em 26/12/2026, conferidas no empacotamento de 27/12/2026.
  select id into v_cat from public.categories where user_id=v_user_id and name='Conversa';
  insert into public.ideas (user_id,category_id,description,objective,due_date,due_date_suggested,people,priority,status,alert,alert_days_before,completed_at,created_at,updated_at)
  select v_user_id,v_cat,'Olá, tudo bem, gostaria de falar, tudo pronto aqui','Realizar a conversa',date '2027-01-02',true,{},'media','pendente',false,1,null,to_timestamp(1798285081986/1000.0),to_timestamp(1798285081986/1000.0)
  where not exists (select 1 from public.ideas where user_id=v_user_id and category_id=v_cat and description='Olá, tudo bem, gostaria de falar, tudo pronto aqui');
  select id into v_cat from public.categories where user_id=v_user_id and name='Casa';
  insert into public.ideas (user_id,category_id,description,objective,due_date,due_date_suggested,people,priority,status,alert,alert_days_before,completed_at,created_at,updated_at)
  select v_user_id,v_cat,'Comprar ração para gato','Resolver pendência de casa',date '2027-01-02',true,{},'media','pendente',false,1,null,to_timestamp(1798285166360/1000.0),to_timestamp(1798285166360/1000.0)
  where not exists (select 1 from public.ideas where user_id=v_user_id and category_id=v_cat and description='Comprar ração para gato');
  raise notice 'Seed atualizado concluído: 5 assuntos, 13 ideias (3 em aberto, 10 concluídas).';
end $$;
