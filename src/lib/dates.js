// Datas da Agenda: formatação, prazo relativo, selo de alerta e
// mini-calendário. Sem rede, sem React — testável isolado.

export function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

// Data curta: sem ano quando é o ano atual ("fim 23/12").
export function fmtDateShort(iso, today = todayISO()) {
  if (!iso) return '';
  const full = fmtDate(iso);
  return iso.slice(0, 4) === today.slice(0, 4) ? full.slice(0, 5) : full;
}

export function todayISO(from = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${from.getFullYear()}-${pad(from.getMonth() + 1)}-${pad(from.getDate())}`;
}

export function addDaysISO(iso, days) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return todayISO(d);
}

export function relativeDueLabel(iso, today = todayISO()) {
  if (!iso) return null;
  const dayMs = 24 * 60 * 60 * 1000;
  const due = new Date(`${iso.slice(0, 10)}T12:00:00`);
  const base = new Date(`${today}T12:00:00`);
  const diff = Math.round((due - base) / dayMs);
  if (diff === 0) return { text: 'hoje', overdue: false, today: true };
  if (diff === 1) return { text: 'amanhã', overdue: false, today: false };
  if (diff > 1) return { text: `em ${diff} dias`, overdue: false, today: false };
  if (diff === -1) return { text: 'atrasada há 1 dia', overdue: true, today: false };
  return { text: `atrasada há ${-diff} dias`, overdue: true, today: false };
}

// Selo de alerta pedido: usa alert_sent_at real quando a coluna
// existe; sem a coluna (schema antigo), infere pela data do aviso.
export function alertBadge(idea, today = todayISO()) {
  if (!idea.alert || idea.status === 'concluida' || !idea.due_date) return null;
  const alertDate = addDaysISO(idea.due_date, -(idea.alert_days_before || 0));
  const sent = idea.alert_sent_at
    ? true
    : alertDate < today;
  if (sent) return { text: '🔔 enviado', sent: true, alertDate };
  return { text: `🔔 ${fmtDate(alertDate).slice(0, 5)}`, sent: false, alertDate };
}

export function alertIsDue(idea, today = todayISO()) {
  if (!idea.alert || idea.status === 'concluida' || !idea.due_date) return false;
  if (idea.alert_sent_at) return false;
  return addDaysISO(idea.due_date, -(idea.alert_days_before || 0)) <= today;
}

const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun',
  'jul', 'ago', 'set', 'out', 'nov', 'dez'];

// Mini-calendário iOS do selo de prazo: mês curto + dia.
export function miniCalendar(iso) {
  if (!iso) return null;
  const [, m, d] = iso.slice(0, 10).split('-');
  return { month: MONTHS_SHORT[Number(m) - 1] || '', day: String(Number(d)) };
}

export function lastCompletionLabel(completedAt, today = todayISO()) {
  if (!completedAt) return '';
  const dayMs = 24 * 60 * 60 * 1000;
  const done = new Date(completedAt);
  const doneDay = new Date(done.getFullYear(), done.getMonth(), done.getDate());
  const base = new Date(`${today}T00:00:00`);
  const diff = Math.round((base - doneDay) / dayMs);
  if (diff <= 0) return 'última hoje';
  if (diff === 1) return 'última ontem';
  if (diff < 30) return `última há ${diff} dias`;
  return `última em ${fmtDate(completedAt)}`;
}
