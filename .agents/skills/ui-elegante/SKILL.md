---
name: ui-elegante
description: Diretrizes de interface limpa, elegante e compacta para evoluir telas e componentes do Agenda de Ideias em React + Tailwind CSS (com TypeScript sempre que possível).
---

# Diretrizes de UI — Agenda de Ideias

Use esta skill ao criar, refatorar ou revisar telas e componentes do projeto.

## Princípios Visuais
- **Visual limpo e elegante:** priorize clareza, hierarquia visual bem definida e contraste adequado, sem poluição visual.
- **Layout compacto:** reduza espaçamentos e `padding` entre seções, cartões e campos de formulário, mantendo os elementos próximos e fáceis de escanear.
- **Consistência de cores:** reserve cores fortes apenas para prioridade (`critica` em vermelho, `media` em âmbar) e alertas; mantenha status e estrutura em tons neutros.

## Stack e Padrões de Código
- **React + Tailwind CSS:** prefira classes utilitárias do Tailwind para estilização.
- **TypeScript:** sempre que possível, escreva novos componentes e utilitários em `.tsx` / `.ts` com tipagem clara.
- **Componentização:** ao evoluir `src/App.jsx`, extraia novos blocos para componentes pequenos e focados em `src/components/`.
