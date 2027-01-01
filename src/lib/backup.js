// Backup JSON da Agenda: exportar assuntos e ideias e validar uma
// importação antes de gravar qualquer coisa. Importar nunca apaga:
// só acrescenta o que ainda não existe (assunto sem acento/caixa,
// ideia por assunto + descritivo + data).
import { normalizeText } from './interpret.js';

export const BACKUP_VERSION = 1;

const PRIORITIES = ['baixa', 'media', 'critica'];
const STATUSES = ['pendente', 'futuro', 'em_andamento', 'concluida'];

export function buildBackup(categories, ideas, now = new Date()) {
  const catName = (id) => categories.find((c) => c.id === id)?.name || 'Geral';
  return {
    app: 'agenda-de-ideias',
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    categories: categories.map((c) => ({ name: c.name, color: c.color || null })),
    ideas: ideas
      .filter((i) => !i.deleted_at)
      .map((i) => ({
        categoryName: catName(i.category_id),
        description: i.description,
        objective: i.objective || null,
        dueDate: i.due_date || null,
        dueDateSuggested: Boolean(i.due_date_suggested),
        people: i.people || [],
        priority: i.priority,
        status: i.status,
        alert: Boolean(i.alert),
        alertDaysBefore: i.alert_days_before ?? 1,
        completedAt: i.completed_at || null,
        createdAt: i.created_at || null,
      })),
  };
}

function isISODate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(new Date(`${value}T12:00:00`).getTime());
}

// Valida e normaliza um backup importado. Retorna
// { ok, errors, categories, ideas } — nada é gravado aqui.
export function validateBackup(data) {
  const errors = [];
  if (!data || typeof data !== 'object') {
    return { ok: false, errors: ['Arquivo não é um backup da Agenda.'], categories: [], ideas: [] };
  }
  if (data.app !== 'agenda-de-ideias') errors.push('Arquivo não é um backup da Agenda de Ideias.');
  if (!Array.isArray(data.categories)) errors.push('Backup sem a lista de assuntos.');
  if (!Array.isArray(data.ideas)) errors.push('Backup sem a lista de ideias.');
  if (errors.length > 0) return { ok: false, errors, categories: [], ideas: [] };

  const categories = [];
  const seenSubjects = new Set();
  for (const raw of data.categories) {
    const name = String(raw?.name || '').trim().slice(0, 80);
    if (!name) continue;
    const key = normalizeText(name);
    if (seenSubjects.has(key)) continue;
    seenSubjects.add(key);
    categories.push({
      name,
      color: typeof raw.color === 'string' && /^#[0-9a-f]{6}$/i.test(raw.color)
        ? raw.color : null,
    });
  }

  const ideas = [];
  data.ideas.forEach((raw, index) => {
    const description = String(raw?.description || '').trim().slice(0, 2000);
    const categoryName = String(raw?.categoryName || 'Geral').trim().slice(0, 80) || 'Geral';
    if (!description) {
      errors.push(`Ideia ${index + 1} sem descritivo foi ignorada.`);
      return;
    }
    ideas.push({
      categoryName,
      description,
      objective: raw.objective ? String(raw.objective).slice(0, 80) : null,
      dueDate: isISODate(raw.dueDate) ? raw.dueDate : null,
      dueDateSuggested: Boolean(raw.dueDateSuggested && isISODate(raw.dueDate)),
      people: Array.isArray(raw.people)
        ? raw.people.map((p) => String(p).trim()).filter(Boolean).slice(0, 10) : [],
      priority: PRIORITIES.includes(raw.priority) ? raw.priority : 'media',
      status: STATUSES.includes(raw.status) ? raw.status : 'pendente',
      alert: Boolean(raw.alert),
      alertDaysBefore: Math.min(30, Math.max(0, Number(raw.alertDaysBefore) || 0)),
      completedAt: raw.status === 'concluida' && raw.completedAt
        && !Number.isNaN(new Date(raw.completedAt).getTime())
        ? new Date(raw.completedAt).toISOString() : null,
    });
    if (!seenSubjects.has(normalizeText(categoryName))) {
      seenSubjects.add(normalizeText(categoryName));
      categories.push({ name: categoryName, color: null });
    }
  });

  return { ok: true, errors, categories, ideas };
}

// O que a importação faria, sem gravar: assuntos novos, ideias novas
// e ideias que já existem (puladas).
export function planImport(backup, categories, ideas) {
  const existingSubjects = new Set(categories.map((c) => normalizeText(c.name)));
  const catName = (id) => categories.find((c) => c.id === id)?.name || '';
  const existingIdeas = new Set(ideas
    .filter((i) => !i.deleted_at)
    .map((i) => `${normalizeText(catName(i.category_id))}|${normalizeText(i.description)}|${i.due_date || ''}`));
  const newCategories = backup.categories
    .filter((c) => !existingSubjects.has(normalizeText(c.name)));
  const newIdeas = [];
  let skipped = 0;
  for (const idea of backup.ideas) {
    const key = `${normalizeText(idea.categoryName)}|${normalizeText(idea.description)}|${idea.dueDate || ''}`;
    if (existingIdeas.has(key)) skipped += 1;
    else { newIdeas.push(idea); existingIdeas.add(key); }
  }
  return { newCategories, newIdeas, skipped };
}
