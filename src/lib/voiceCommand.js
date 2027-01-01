// Correção por voz na revisão: comandos curtos ditados depois que a
// revisão abriu ("muda a data para sexta", "prioridade crítica",
// "assunto Casa", "liga o alerta"). Retorna um patch para o rascunho
// ou null quando o texto não é comando (aí vale o fluxo normal).
import { interpretText, normalizeText } from './interpret.js';

const PRIORITY_WORDS = [
  [/prioridade\s+(critica|alta|maxima)|muito importante|urgente/, 'critica'],
  [/prioridade\s+media/, 'media'],
  [/prioridade\s+baixa|sem pressa/, 'baixa'],
];

const STATUS_WORDS = [
  [/em andamento|ja comecei|estou fazendo/, 'em_andamento'],
  [/\bfuturo\b|mais pra frente/, 'futuro'],
  [/\bpendente\b/, 'pendente'],
  [/\bconcluida\b|ja terminei|ja fiz/, 'concluida'],
];

export function parseVoiceCommand(rawText, categories = []) {
  const text = (rawText || '').trim();
  if (!text) return null;
  const t = normalizeText(text);
  const patch = {};

  const subjectMatch = t.match(/(?:muda|troca|coloca|passa)?\s*(?:o\s+)?assunto\s+(?:para\s+)?(.+)$/);
  if (subjectMatch) {
    const wanted = subjectMatch[1].replace(/[.!?]+$/, '').trim();
    const known = categories.find((c) => normalizeText(c.name) === wanted);
    patch.categoryName = known ? known.name
      : wanted.charAt(0).toUpperCase() + wanted.slice(1);
  }

  if (/(muda|troca|passa|adia|coloca).*(data|prazo)|data para|para (hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo)/.test(t)) {
    const interpreted = interpretText(text, categories);
    if (interpreted && !interpreted.dueDateSuggested) {
      patch.dueDate = interpreted.dueDate;
      patch.dueDateSuggested = false;
    } else if (/sem data|tira a data|remove a data/.test(t)) {
      patch.dueDate = '';
      patch.dueDateSuggested = false;
    }
  }
  if (/sem data|tira a data|remove a data/.test(t)) {
    patch.dueDate = '';
    patch.dueDateSuggested = false;
  }

  for (const [re, value] of PRIORITY_WORDS) {
    if (re.test(t)) { patch.priority = value; break; }
  }
  if (/status|marca como|coloca como/.test(t)) {
    for (const [re, value] of STATUS_WORDS) {
      if (re.test(t)) { patch.status = value; break; }
    }
  }
  if (/liga o alerta|ativa o alerta|me alerta|me lembra/.test(t)) patch.alert = true;
  if (/desliga o alerta|tira o alerta|sem alerta/.test(t)) patch.alert = false;

  return Object.keys(patch).length > 0 ? patch : null;
}

export function describeVoicePatch(patch) {
  const parts = [];
  if (patch.categoryName) parts.push(`assunto ${patch.categoryName}`);
  if (patch.dueDate !== undefined) {
    parts.push(patch.dueDate ? `data ${patch.dueDate.split('-').reverse().join('/')}` : 'sem data');
  }
  if (patch.priority) parts.push(`prioridade ${patch.priority}`);
  if (patch.status) parts.push(`status ${patch.status.replace('_', ' ')}`);
  if (patch.alert !== undefined) parts.push(patch.alert ? 'alerta ligado' : 'alerta desligado');
  return parts.join(', ');
}
