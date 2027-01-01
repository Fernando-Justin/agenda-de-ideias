// Suíte automatizada da Agenda standalone (node --test).
// Cobre voz simulada (gatilhos), interpretação, duplicado, assuntos,
// fila offline, rascunho/cache, backup/importação, lixeira, visões
// rápidas, correção por voz e regras de data/alerta.
import test from 'node:test';
import assert from 'node:assert/strict';

import { interpretText, normalizeText } from '../src/lib/interpret.js';
import {
  createVoiceTriggerWatcher, detectTrailingTrigger,
} from '../src/lib/voiceTrigger.js';
import {
  findProbableDuplicate, findSubject, matchesQuickView,
  quickViewCounts, reviewUncertainties, trashDaysLeft, trashItems,
} from '../src/lib/rules.js';
import { describeVoicePatch, parseVoiceCommand } from '../src/lib/voiceCommand.js';
import {
  addLocalTrash, clearDraft, dequeue, enqueue, loadCache, loadDraft,
  loadLocalTrash, loadQueue, saveCache, saveDraft,
} from '../src/lib/storage.js';
import { buildBackup, planImport, validateBackup } from '../src/lib/backup.js';
import { alertBadge, fmtDateShort, miniCalendar, relativeDueLabel } from '../src/lib/dates.js';

const CATS = [
  { id: 'c1', name: 'Trabalho', color: '#2563eb' },
  { id: 'c2', name: 'Casa', color: '#7c3aed' },
];

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

// --- Voz simulada: palavras-gatilho ---
test('gatilho no fim é detectado e removido, sem acento/caixa', () => {
  assert.deepEqual(detectTrailingTrigger('Casa, comprar ração, pronto.'),
    { trigger: 'pronto', textWithout: 'Casa, comprar ração' });
  assert.equal(detectTrailingTrigger('Trabalho, reunião PODE GRAVAR').trigger, 'pode gravar');
  assert.equal(detectTrailingTrigger('prontidão máxima'), null);
  assert.equal(detectTrailingTrigger('pronto para sair amanhã'), null);
  assert.deepEqual(detectTrailingTrigger('ok'), { trigger: 'ok', textWithout: '' });
});

test('watcher: pausa confirma, seguir falando cancela, confirmNow dispara', () => {
  let timerFn = null;
  let confirmed = null;
  const watcher = createVoiceTriggerWatcher({
    delayMs: 1800,
    setTimeoutFn: (fn) => { timerFn = fn; return 1; },
    clearTimeoutFn: () => { timerFn = null; },
    onConfirm: (p) => { confirmed = p; },
  });
  watcher.observe('Casa, comprar ração pronto');
  assert.ok(timerFn, 'gatilho arma a pausa');
  watcher.observe('Casa, comprar ração pronto e leite');
  assert.equal(timerFn, null, 'seguir falando cancela');
  watcher.observe('Casa, comprar ração pronto');
  timerFn();
  assert.equal(confirmed.textWithout, 'Casa, comprar ração');

  confirmed = null;
  watcher.observe('Trabalho, ligar para o Lucas feito');
  assert.equal(watcher.confirmNow(), true);
  assert.equal(confirmed.textWithout, 'Trabalho, ligar para o Lucas');
  assert.equal(watcher.confirmNow(), false);
});

// --- Interpretação ---
test('interpretText: assunto conhecido, data, pessoa, prioridade, alerta', () => {
  const r = interpretText('Trabalho, reunião crítica com Lucas amanhã, me alerta 1 dia antes', CATS);
  assert.equal(r.categoryName, 'Trabalho');
  assert.equal(r.priority, 'critica');
  assert.equal(r.alert, true);
  assert.equal(r.dueDateSuggested, false);
  assert.ok(r.people.includes('Lucas'));
});

test('interpretText: sem data vira sugestão; assunto casa sem acento', () => {
  const r = interpretText('casa, comprar ração para gato', CATS);
  assert.equal(r.categoryName, 'Casa');
  assert.equal(r.dueDateSuggested, true);
  assert.equal(normalizeText('Trábálho'), 'trabalho');
});

// --- Assuntos e duplicado ---
test('assunto único sem acento/caixa', () => {
  assert.equal(findSubject(CATS, 'TRABALHO').id, 'c1');
  assert.equal(findSubject(CATS, 'trábálho').id, 'c1');
  assert.equal(findSubject(CATS, 'Viagem'), null);
});

test('duplicado provável: mesmo assunto, texto parecido e data', () => {
  const ideas = [{
    id: 'i1', category_id: 'c2', description: 'Comprar ração para gato',
    due_date: '2027-01-02', status: 'pendente',
  }, {
    id: 'i2', category_id: 'c2', description: 'Comprar ração para gato',
    due_date: '2027-01-02', status: 'concluida',
  }, {
    id: 'i3', category_id: 'c2', description: 'Comprar ração para gato',
    due_date: '2027-01-02', status: 'pendente', deleted_at: '2026-12-31T00:00:00Z',
  }];
  const hit = findProbableDuplicate(
    { categoryName: 'casa', description: 'comprar racao do gato', dueDate: '2027-01-02' },
    ideas, CATS,
  );
  assert.equal(hit.id, 'i1');
  assert.equal(findProbableDuplicate(
    { categoryName: 'Casa', description: 'Trocar a lâmpada da sala', dueDate: '2027-01-02' },
    ideas, CATS,
  ), null);
  assert.equal(findProbableDuplicate(
    { categoryName: 'Casa', description: 'Comprar ração para gato', dueDate: '2027-01-02' },
    ideas, CATS, 'i1',
  ), null, 'edição do próprio item não é duplicado');
});

// --- Revisão: dúvida e correção por voz ---
test('revisão destaca assunto novo, data sugerida e pessoas', () => {
  const doubts = reviewUncertainties(
    { categoryName: 'Viagem', dueDateSuggested: true, people: ['Lucas'] }, CATS,
  );
  assert.deepEqual(doubts, ['categoryName', 'dueDate', 'people']);
  assert.deepEqual(reviewUncertainties(
    { categoryName: 'Casa', dueDateSuggested: false, people: [] }, CATS,
  ), []);
});

test('correção por voz na revisão', () => {
  assert.deepEqual(parseVoiceCommand('prioridade crítica', CATS), { priority: 'critica' });
  assert.deepEqual(parseVoiceCommand('assunto Casa', CATS), { categoryName: 'Casa' });
  assert.deepEqual(parseVoiceCommand('desliga o alerta', CATS), { alert: false });
  const datePatch = parseVoiceCommand('muda a data para amanhã', CATS);
  assert.equal(datePatch.dueDateSuggested, false);
  assert.ok(datePatch.dueDate);
  assert.equal(parseVoiceCommand('comprar ração para gato', CATS), null);
  assert.match(describeVoicePatch({ priority: 'critica' }), /prioridade/);
});

// --- Lixeira e visões rápidas ---
test('lixeira de 30 dias', () => {
  const now = new Date('2026-12-31T12:00:00Z');
  const ideas = [
    { id: 'a', deleted_at: '2026-12-30T12:00:00Z' },
    { id: 'b', deleted_at: '2026-11-01T12:00:00Z' },
    { id: 'c', deleted_at: null },
  ];
  assert.deepEqual(trashItems(ideas, now).map((i) => i.id), ['a']);
  assert.equal(trashDaysLeft('2026-12-30T12:00:00Z', now), 29);
});

test('visões Hoje, Atrasadas e Críticas', () => {
  const ideas = [
    { id: '1', status: 'pendente', priority: 'media', due_date: '2026-12-31' },
    { id: '2', status: 'pendente', priority: 'critica', due_date: '2026-12-30' },
    { id: '3', status: 'concluida', priority: 'critica', due_date: '2026-12-31' },
    { id: '4', status: 'pendente', priority: 'critica', due_date: null, deleted_at: '2026-12-31' },
  ];
  assert.deepEqual(quickViewCounts(ideas, '2026-12-31'),
    { hoje: 1, atrasadas: 1, criticas: 1 });
  assert.equal(matchesQuickView(ideas[1], 'atrasadas', '2026-12-31'), true);
  assert.equal(matchesQuickView(ideas[0], 'criticas', '2026-12-31'), false);
});

// --- Rascunho, cache, fila offline, lixeira local ---
test('rascunho preservado e limpo', () => {
  const storage = fakeStorage();
  assert.equal(saveDraft({ freeText: 'Casa, ração', draft: { description: '' } }, storage), true);
  assert.equal(loadDraft(storage).freeText, 'Casa, ração');
  clearDraft(storage);
  assert.equal(loadDraft(storage), null);
  assert.equal(saveDraft({ freeText: '', draft: { description: '' } }, storage), false);
});

test('cache da última lista é por usuário', () => {
  const storage = fakeStorage();
  saveCache('u1', CATS, [{ id: 'i1' }], storage);
  assert.equal(loadCache('u1', storage).ideas.length, 1);
  assert.equal(loadCache('u2', storage), null);
});

test('fila offline enfileira e remove por id', () => {
  const storage = fakeStorage();
  const a = enqueue({ type: 'save-idea', payload: { description: 'x' } }, storage);
  enqueue({ type: 'trash-idea', payload: { id: 'i1' } }, storage);
  assert.equal(loadQueue(storage).length, 2);
  dequeue(a.id, storage);
  assert.equal(loadQueue(storage)[0].type, 'trash-idea');
});

test('lixeira local de reserva expira em 30 dias', () => {
  const storage = fakeStorage();
  addLocalTrash({ id: 'i9', description: 'x' }, storage);
  assert.equal(loadLocalTrash(storage).length, 1);
  const later = new Date(Date.now() + 31 * 24 * 60 * 60 * 1000);
  assert.equal(loadLocalTrash(storage, later).length, 0);
});

// --- Backup e importação ---
test('backup exporta sem lixeira e importação valida sem duplicar', () => {
  const ideas = [{
    id: 'i1', category_id: 'c2', description: 'Comprar ração para gato',
    objective: 'Ração', due_date: '2027-01-02', due_date_suggested: true,
    people: [], priority: 'media', status: 'pendente', alert: false,
    alert_days_before: 1, completed_at: null, created_at: '2026-12-26T00:00:00Z',
  }, {
    id: 'i2', category_id: 'c2', description: 'Apagada', status: 'pendente',
    priority: 'media', deleted_at: '2026-12-31T00:00:00Z',
  }];
  const backup = buildBackup(CATS, ideas);
  assert.equal(backup.ideas.length, 1);
  const validated = validateBackup(backup);
  assert.equal(validated.ok, true);
  const plan = planImport(validated, CATS, ideas);
  assert.equal(plan.newIdeas.length, 0);
  assert.equal(plan.skipped, 1);
  assert.equal(plan.newCategories.length, 0);

  const foreign = validateBackup({ app: 'outro', categories: [], ideas: [] });
  assert.equal(foreign.ok, false);
  const dirty = validateBackup({
    app: 'agenda-de-ideias',
    categories: [{ name: 'Casa' }, { name: 'casa' }],
    ideas: [{ categoryName: 'Viagem', description: 'Praia', priority: 'x', status: 'y', dueDate: 'não' }],
  });
  assert.equal(dirty.ok, true);
  assert.equal(dirty.categories.length, 2, 'Casa deduplicada + Viagem criada');
  assert.equal(dirty.ideas[0].priority, 'media');
  assert.equal(dirty.ideas[0].dueDate, null);
});

// --- Datas, alerta real, mini-calendário ---
test('prazo relativo, alerta enviado real e mini-calendário', () => {
  assert.equal(relativeDueLabel('2026-12-31', '2026-12-31').text, 'hoje');
  assert.equal(relativeDueLabel('2026-12-29', '2026-12-31').overdue, true);
  assert.deepEqual(miniCalendar('2027-01-07'), { month: 'jan', day: '7' });
  const sent = alertBadge({
    alert: true, status: 'pendente', due_date: '2027-01-07',
    alert_days_before: 1, alert_sent_at: '2027-01-06T11:00:00Z',
  }, '2026-12-31');
  assert.equal(sent.sent, true, 'alert_sent_at manda, não a data');
  const pending = alertBadge({
    alert: true, status: 'pendente', due_date: '2027-01-07',
    alert_days_before: 1, alert_sent_at: null,
  }, '2026-12-31');
  assert.equal(pending.text, '🔔 06/01');
  assert.equal(sent.text, '🔔 enviado');
  assert.equal(fmtDateShort('2027-01-07', '2027-06-01'), '07/01');
  assert.equal(fmtDateShort('2026-12-23', '2027-01-01'), '23/12/2026');
});
