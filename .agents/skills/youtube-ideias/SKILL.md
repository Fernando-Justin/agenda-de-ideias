---
name: youtube-ideias
description: Fluxo e padrões para extrair, resumir e transformar vídeos do YouTube em ideias estruturadas no Agenda de Ideias.
---

# Tratamento de Vídeos do YouTube — Agenda de Ideias

Use esta skill ao implementar ou executar fluxos que transformam links ou conteúdos de vídeos do YouTube em ideias no aplicativo.

## Objetivo
Converter vídeos do YouTube em registros estruturados compatíveis com o modelo de `ideas` do projeto (`src/App.jsx` e `supabase/schema.sql`).

## Mapeamento para o Modelo do App
Ao processar um vídeo, extraia e estruture os seguintes campos:
- **Assunto (`category_id` / nome):** tema principal do vídeo (normalizado sem acento/caixa para casar com assuntos existentes).
- **Descrição (`description`):** resumo objetivo do conteúdo ou ação principal derivada do vídeo (até 2000 caracteres).
- **Objetivo curto (`objective`):** meta prática ou resultado esperado em 1 frase (até 300 caracteres).
- **Prioridade (`priority`):** `baixa`, `media` ou `critica`.
- **Status (`status`):** `pendente`, `futuro`, `em_andamento` ou `concluida`.
- **Data (`due_date`) e Alerta (`alert`):** prazo sugerido quando aplicável.

## Boas Práticas
- Sempre incluir o link do vídeo na descrição ou referência para rastreabilidade.
- Manter o texto direto e acionável, evitando resumos longos demais.
- Passar os dados extraídos por revisão do usuário antes de salvar no Supabase, seguindo o fluxo já existente do app.
