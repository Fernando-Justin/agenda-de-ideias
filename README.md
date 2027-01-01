# Agenda de Ideias — versão Vercel + Supabase

Aplicativo web pessoal para registrar ideias e tarefas por **assunto**
(assunto = categoria), com prioridade (baixa/média/crítica), status
(pendente, futuro, em andamento, concluída), data, pessoas e alerta
opcional. Registro falando/escrevendo em texto livre (com revisão
antes de salvar) ou pelo formulário.

- **Front-end:** React + Vite (SPA), hospedado na **Vercel**.
- **Banco e login:** **Supabase** (PostgreSQL + Auth e-mail/senha).
- **Segurança:** Row-Level Security ativado; cada usuário só enxerga
  os próprios dados. No navegador vai só a chave **anon/public** —
  nunca a `service_role`.

## Passo a passo

### 1. Criar o projeto no Supabase

1. Entre em [supabase.com](https://supabase.com) e clique em **New project**.
2. Dê um nome (ex.: `agenda-de-ideias`), escolha uma senha forte para
   o banco e a região mais perto (ex.: South America / São Paulo).
3. Aguarde o projeto ficar pronto. Recomendado: projeto **novo e
   separado** dos outros que você já tem.

### 2. Criar as tabelas

1. No painel do projeto, abra **SQL Editor**.
2. Cole todo o conteúdo de [`supabase/schema.sql`](supabase/schema.sql)
   e clique em **Run**.
3. Isso cria as tabelas `categories` e `ideas`, já com RLS ativado e
   policies somente para o dono dos dados (nenhum acesso público).

### 3. Criar o seu usuário e fechar o cadastro público

1. Vá em **Authentication → Users → Add user** e crie o seu usuário
   com e-mail e senha (marque *Auto Confirm User*, se aparecer).
2. Depois, em **Authentication → Providers → Email**, **desative**
   a opção de permitir novos cadastros (*Allow new users to sign up*).
   Assim ninguém mais cria conta: só você entra.

### 4. Pegar a URL e a chave pública

1. Vá em **Project Settings → API**.
2. Copie **Project URL** (algo como `https://abcdefgh.supabase.co`)
   e a chave **anon / public**.
3. **Não** use a chave `service_role` neste aplicativo.

### 5. Publicar na Vercel

Opção A — pelo GitHub (recomendado para atualizar depois):

1. Crie um repositório no GitHub e envie esta pasta para ele
   (`git init`, `git add .`, `git commit`, `git push`).
   O `.gitignore` já protege `node_modules`, `dist` e arquivos `.env`.
2. Na [Vercel](https://vercel.com), clique em **Add New → Project**
   e importe o repositório. O framework **Vite** é detectado
   automaticamente (build `npm run build`, saída `dist`).

Opção B — pela CLI da Vercel, direto desta pasta:

```bash
npm i -g vercel
vercel        # primeira vez: responde as perguntas e cria o projeto
vercel --prod # publica em produção
```

### 6. Cadastrar as variáveis de ambiente na Vercel

No projeto da Vercel, em **Settings → Environment Variables**, adicione:

| Nome | Valor |
|---|---|
| `VITE_SUPABASE_URL` | a Project URL do passo 4 |
| `VITE_SUPABASE_ANON_KEY` | a chave anon/public do passo 4 |

Depois faça um novo deploy (**Deployments → ⋯ → Redeploy**, ou
`vercel --prod`) para as variáveis entrarem em vigor.

### 7. Migrar suas ideias atuais

1. Abra o aplicativo publicado e faça login com o usuário do passo 3.
2. No Supabase, abra o **SQL Editor**, cole
   [`supabase/seed-migracao.sql`](supabase/seed-migracao.sql),
   troque `SEU-EMAIL@exemplo.com` pelo seu e-mail e clique em **Run**.
3. Recarregue o aplicativo: assuntos e ideias devem aparecer.

## Rodar localmente (opcional)

```bash
npm install
cp .env.example .env.local   # preencha URL e chave anon
npm run dev
```

## Como atualizar depois

- **Código:** altere, faça commit e push no GitHub — a Vercel publica
  sozinha. Pela CLI: `vercel --prod`.
- **Banco:** rode o SQL novo no SQL Editor do Supabase. O
  `schema.sql` é idempotente (pode rodar de novo sem duplicar).

## Estrutura

```
agenda-de-ideias-vercel/
├── index.html
├── package.json
├── vite.config.js
├── .env.example          # modelo das variáveis de ambiente
├── supabase/
│   ├── schema.sql        # tabelas + RLS (rodar primeiro)
│   └── seed-migracao.sql # suas ideias atuais (rodar depois do login)
└── src/
    ├── main.jsx
    ├── App.jsx           # tela, login, listagens e formulário
    ├── styles.css
    ├── supabaseClient.js # conexão com o Supabase (chave anon)
    └── lib/
        └── interpret.js  # interpretação do texto livre
```

## Observações

- O **alerta** nesta versão é visual: itens com alerta vencendo ficam
  destacados na lista. Não há envio de e-mail/push.
- A interpretação do texto livre roda no navegador e é simples de
  propósito — por isso sempre há revisão dos campos antes de salvar.

## Atualização de 31/12/2026 — 32 ajustes

Ordem para o Fernando atualizar (um passo de cada vez):

1. **Banco:** no SQL Editor do Supabase, rode o `supabase/schema.sql`
   inteiro de novo. Ele é idempotente e acrescenta lixeira
   (`deleted_at`), alerta enviado real (`alert_sent_at`), assunto
   único sem acento/caixa e realtime. Sem rodar, o app avisa em
   português e a lixeira fica guardada no aparelho.
2. **Conferir RLS (opcional):** rode `supabase/verificar-rls.sql`
   (só leitura) e, se quiser, `node tests/rls-check.mjs` com a
   chave anon pública nas variáveis. Nunca use a service_role.
3. **Publicar:** conteúdo do ZIP na raiz do repositório
   (`package.json` na raiz), confira o `git status` (parar se
   aparecer `.env`, `node_modules` ou `dist`), commit e push.
   A Vercel publica sozinha.
4. **Instalar no iPhone:** abra o site no Safari, Compartilhar →
   Adicionar à Tela de Início. Abre em tela cheia e sem rede.
5. **Provar a voz:** dite uma ideia terminando com "pronto" e
   pause; a revisão deve abrir sem o gatilho no texto.

Novidades: rascunho preservado, fila offline, cache da última
lista, sincronização entre telas, proteção contra sobrescrever e
duplicado, lixeira de 30 dias, backup JSON exportar/importar,
confirmação com os campos, estado de gravação iOS, revisão que
destaca a dúvida, correção por voz na revisão, visões Hoje/
Atrasadas/Críticas, busca iOS, modo escuro, Dynamic Type e
acessibilidade completa. Testes: `npm test`.

## Atualização de 01/01/2027 — tela principal clean ao extremo

Registrar primeiro: faixa superior fina sem data/contadores, linha
de atenção só quando há atrasada/crítica/hoje, assuntos visíveis
com contagem e "+ Novo assunto" sempre rotulado, lista em aberto
direto abaixo e concluídas recolhidas no fim. Busca e filtros
abrem pelos ícones da barra inferior; lixeira e backup ficam no
menu "···". A barra inferior tem busca, filtros, "+ Nova ideia" e
microfone que abre a captura já ouvindo, sem levantar o teclado.
No cadastro, os campos de revisão ficam recolhidos em "Detalhes ›"
até Revisar/gatilho abrir preenchidos. Nada dos 32 ajustes foi
removido: rascunho, fila offline, lixeira, backup, gatilhos de
voz, visões, busca iOS, modo escuro e Dynamic Type seguem iguais.

Para atualizar: o `supabase/schema.sql` continua pendente se ainda
não foi rodado (passo 1 da atualização de 31/12/2026, sem presumir
que rodou); depois publique o conteúdo do ZIP na raiz do
repositório, confira o `git status`, commit e push — a Vercel
publica sozinha. Prove no iPhone: microfone da barra inferior
ditando uma ideia terminando com "pronto" e pausa.
