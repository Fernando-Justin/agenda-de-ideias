// Regras puras da Agenda (sem React, sem rede): duplicado provável,
// lixeira de 30 dias, incerteza da revisão e visões rápidas.
// Testadas em tests/rules.test.mjs.
import { normalizeText } from './interpret.js';

function tokenSet(text) {
  return new Set(normalizeText(text).split(/[^a-z0-9]+/).filter((w) => w.length > 2));
}

// Similaridade de Jaccard entre os descritivos, sem acento/caixa.
export function descriptionSimilarity(a, b) {
  const ta = tokenSet(a);
  const tb = tokenSet(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let common = 0;
  for (const w of ta) if (tb.has(w)) common += 1;
  return common / (ta.size + tb.size - common);
}

// Duplicado provável: mesmo assunto (sem acento/caixa), descritivo
// igual ou muito parecido e data igual (ou uma das duas sem data).
// Item apagado (lixeira) e o próprio item em edição não contam.
export function findProbableDuplicate(candidate, ideas, categories, editingId = null) {
  const subject = normalizeText(candidate.categoryName);
  const catName = (idea) => categories.find((c) => c.id === idea.category_id)?.name || '';
  return ideas.find((idea) => {
    if (idea.deleted_at) return false;
    if (editingId && idea.id === editingId) return false;
    if (idea.status === 'concluida') return false;
    if (normalizeText(catName(idea)) !== subject) return false;
    const sameDate = !candidate.dueDate || !idea.due_date
      || candidate.dueDate === idea.due_date;
    if (!sameDate) return false;
    const sim = descriptionSimilarity(candidate.description, idea.description);
    return sim >= 0.72
      || normalizeText(candidate.description) === normalizeText(idea.description);
  }) || null;
}

export const TRASH_DAYS = 30;

// Lixeira: apagados há até 30 dias, mais recentes primeiro.
// deleted_at ausente = item vivo. Data inválida não entra.
export function trashItems(ideas, now = new Date()) {
  const limit = now.getTime() - TRASH_DAYS * 24 * 60 * 60 * 1000;
  return ideas
    .filter((i) => i.deleted_at && new Date(i.deleted_at).getTime() >= limit)
    .sort((a, b) => String(b.deleted_at).localeCompare(String(a.deleted_at)));
}

export function trashDaysLeft(deletedAt, now = new Date()) {
  const elapsed = now.getTime() - new Date(deletedAt).getTime();
  const left = TRASH_DAYS - Math.floor(elapsed / (24 * 60 * 60 * 1000));
  return Math.max(0, left);
}

// Campos que a revisão deve destacar como "conferir": assunto novo,
// data sugerida (não dita), pessoas detectadas e texto truncado.
// Prioridade/status/alerta sem sinal explícito são padrão, não dúvida.
export function reviewUncertainties(result, categories, { truncated = false } = {}) {
  const doubts = [];
  if (result.categoryName
    && !categories.some((c) => normalizeText(c.name) === normalizeText(result.categoryName))) {
    doubts.push('categoryName');
  }
  if (result.dueDateSuggested) doubts.push('dueDate');
  const people = Array.isArray(result.people)
    ? result.people
    : String(result.people || '').split(',').map((p) => p.trim()).filter(Boolean);
  if (people.length > 0) doubts.push('people');
  if (truncated) doubts.push('description');
  return doubts;
}

// Visões rápidas do topo: hoje, atrasadas e críticas (só em aberto).
export function quickViewCounts(ideas, today) {
  const open = ideas.filter((i) => !i.deleted_at && i.status !== 'concluida');
  return {
    hoje: open.filter((i) => i.due_date === today).length,
    atrasadas: open.filter((i) => i.due_date && i.due_date < today).length,
    criticas: open.filter((i) => i.priority === 'critica').length,
  };
}

export function matchesQuickView(idea, view, today) {
  if (!view) return true;
  if (idea.deleted_at || idea.status === 'concluida') return false;
  if (view === 'hoje') return idea.due_date === today;
  if (view === 'atrasadas') return Boolean(idea.due_date && idea.due_date < today);
  if (view === 'criticas') return idea.priority === 'critica';
  return true;
}

// Assunto único sem acento/caixa no cliente (o banco garante também).
export function findSubject(categories, name) {
  return categories.find((c) => normalizeText(c.name) === normalizeText(name)) || null;
}
