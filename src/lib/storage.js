// Persistência local (localStorage): rascunho preservado, cache da
// última lista, fila offline, contexto da tela e lixeira local de
// reserva (quando o banco ainda não tem deleted_at).
// Tudo com storage injetável para teste; falha de storage nunca
// quebra o app (modo privado, cota cheia).

export const KEYS = {
  draft: 'agenda:draft:v1',
  cache: 'agenda:cache:v1',
  queue: 'agenda:queue:v1',
  context: 'agenda:context:v1',
  localTrash: 'agenda:local-trash:v1',
};

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function readJSON(key, fallback = null, storage = defaultStorage()) {
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function writeJSON(key, value, storage = defaultStorage()) {
  if (!storage) return false;
  try {
    if (value === null || value === undefined) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// --- Rascunho preservado ---
export function saveDraft(state, storage) {
  const hasContent = Boolean(
    state?.freeText?.trim()
    || state?.draft?.description?.trim()
    || state?.editingId,
  );
  if (!hasContent) {
    writeJSON(KEYS.draft, null, storage);
    return false;
  }
  return writeJSON(KEYS.draft, { ...state, savedAt: new Date().toISOString() }, storage);
}

export function loadDraft(storage) {
  const draft = readJSON(KEYS.draft, null, storage);
  if (!draft || typeof draft !== 'object' || !draft.draft) return null;
  return draft;
}

export function clearDraft(storage) {
  writeJSON(KEYS.draft, null, storage);
}

// --- Cache da última lista (por usuário) ---
export function saveCache(userId, categories, ideas, storage) {
  if (!userId) return false;
  return writeJSON(KEYS.cache, {
    userId, categories, ideas, savedAt: new Date().toISOString(),
  }, storage);
}

export function loadCache(userId, storage) {
  const cache = readJSON(KEYS.cache, null, storage);
  if (!cache || cache.userId !== userId) return null;
  if (!Array.isArray(cache.categories) || !Array.isArray(cache.ideas)) return null;
  return cache;
}

// --- Fila offline ---
// Operações: { id, type, payload, createdAt }. Tipos usados pelo app:
// save-idea, update-idea, trash-idea, restore-idea, create-subject.
export function loadQueue(storage) {
  const queue = readJSON(KEYS.queue, [], storage);
  return Array.isArray(queue) ? queue.filter((op) => op && op.id && op.type) : [];
}

export function enqueue(op, storage) {
  const queue = loadQueue(storage);
  const entry = {
    id: op.id || `op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    ...op,
  };
  queue.push(entry);
  writeJSON(KEYS.queue, queue, storage);
  return entry;
}

export function dequeue(id, storage) {
  const queue = loadQueue(storage).filter((op) => op.id !== id);
  writeJSON(KEYS.queue, queue, storage);
  return queue;
}

export function clearQueue(storage) {
  writeJSON(KEYS.queue, [], storage);
}

// --- Contexto da tela (filtros, busca, rolagem) ---
export function saveContext(context, storage) {
  return writeJSON(KEYS.context, context, storage);
}

export function loadContext(storage) {
  const context = readJSON(KEYS.context, null, storage);
  return context && typeof context === 'object' ? context : null;
}

// --- Lixeira local de reserva ---
// Quando o banco ainda não tem deleted_at, o registro apagado fica
// guardado aqui por 30 dias para poder restaurar.
export function loadLocalTrash(storage, now = new Date()) {
  const items = readJSON(KEYS.localTrash, [], storage);
  if (!Array.isArray(items)) return [];
  const limit = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  return items.filter((i) => i?.deleted_at
    && new Date(i.deleted_at).getTime() >= limit);
}

export function addLocalTrash(idea, storage) {
  const items = loadLocalTrash(storage)
    .filter((i) => i.id !== idea.id);
  items.unshift({ ...idea, deleted_at: idea.deleted_at || new Date().toISOString() });
  writeJSON(KEYS.localTrash, items, storage);
  return items;
}

export function removeLocalTrash(id, storage) {
  const items = loadLocalTrash(storage).filter((i) => i.id !== id);
  writeJSON(KEYS.localTrash, items, storage);
  return items;
}
