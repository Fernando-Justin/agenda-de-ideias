import React from 'react';
import { renderToString } from 'react-dom/server';
import App from '../src/App.jsx';
import { IdeaCard } from '../src/components/IdeaCard.jsx';
import { DraftFields } from '../src/components/DraftFields.jsx';

const cats = [{ id: 'c1', name: 'Trabalho', color: '#2563eb' }];
const idea = {
  id: 'i1', category_id: 'c1', description: 'Viagem a trabalho para Franca',
  priority: 'critica', status: 'pendente', due_date: '2027-01-07',
  due_date_suggested: false, people: ['Lucas'], alert: true,
  alert_days_before: 1, alert_sent_at: null, completed_at: null,
};
const card = renderToString(React.createElement(IdeaCard, {
  idea, categories: cats, catById: { c1: cats[0] },
  priorityUpdating: new Set(), highlighted: false,
  onToggleComplete() {}, onEdit() {}, onDelete() {}, onCyclePriority() {},
  onConfirmSuggestedDate() {}, onPostpone() {},
}));
const fields = renderToString(React.createElement(DraftFields, {
  includeSubject: true, subjectField: React.createElement('div', null, 'Assunto'),
  draft: {
    categoryName: 'Trabalho', description: 'x', objective: '', people: 'Lucas',
    dueDate: '2027-01-07', dueDateSuggested: true, priority: 'media',
    status: 'pendente', alert: false, alertDaysBefore: 1,
  },
  updateDraft() {}, doubts: ['dueDate', 'people'],
  descriptionRef: { current: null }, statusLocked: false, shownStatus: 'pendente',
}));
const app = renderToString(React.createElement(App));
const checks = {
  app: app.includes('Agenda de Ideias'),
  // Clean extremo: prazo relativo curto, sem mini-calendário,
  // status Pendente omitido, alerta curto com sino.
  cardRelativeDue: !card.includes('mini-calendar'),
  cardNoPendingStatus: !card.includes('>Pendente<'),
  cardAlertShort: card.includes('🔔 06/01'),
  cardPriorityBars: card.includes('Crítica'),
  cardPeople: card.includes('com Lucas'),
  fieldsInset: fields.includes('inset-group'),
  fieldsDoubt: fields.includes('conferir'),
};
console.log(JSON.stringify(checks));
if (Object.values(checks).some((v) => !v)) process.exit(1);
console.log('render smoke OK');
