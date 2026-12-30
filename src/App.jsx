import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, supabaseConfigured } from './supabaseClient.js';
import { interpretText, normalizeText, suggestedDate } from './lib/interpret.js';
import {
  createVoiceTriggerWatcher, detectTrailingTrigger,
} from './lib/voiceTrigger.js';

const PALETTE = ['#2563eb', '#059669', '#d97706', '#db2777', '#7c3aed',
  '#0891b2', '#dc2626', '#65a30d', '#9333ea', '#0d9488'];

// Sugestões de primeiro assunto, quando ainda não há nenhum cadastrado.
const SUGGESTED_SUBJECTS = ['Trabalho', 'Pessoal', 'Família', 'Viagem',
  'Financeiro', 'Casa', 'Saúde', 'Estudos'];

// Cor forte só para prioridade/alerta. Ícone de barras de
// intensidade (especialista UX, 28/12/2026): crítica 3 barras
// cheias, média 2, baixa 1 — grau legível por contagem + cor,
// mesmo sem seleção e sem depender só de cor. iconColor vale no
// selecionado (pílula branca) e iconColorIdle no não selecionado
// (sobre o trilho #E9E9EB), sempre colorido.
const PRIORITIES = {
  critica: { label: 'Crítica', color: '#b91c1c', bg: '#fee2e2', border: '#fca5a5', rank: 0, bars: 3, iconColor: '#B91C1C', iconColorIdle: '#C2413B' },
  media: { label: 'Média', color: '#92400e', bg: '#fef3c7', border: '#fcd34d', rank: 1, bars: 2, iconColor: '#92400E', iconColorIdle: '#B45309' },
  baixa: { label: 'Baixa', color: '#475569', bg: '#f1f5f9', border: '#94a3b8', rank: 2, bars: 1, iconColor: '#475569', iconColorIdle: '#64748B' },
};

// Prioridade em um toque no cartão em aberto:
// baixa → média → crítica → baixa.
const PRIORITY_CYCLE = { baixa: 'media', media: 'critica', critica: 'baixa' };

// Status neutro no cartão (borda fina + texto escuro): a cor forte
// fica reservada para prioridade e alerta.
const STATUSES = {
  pendente: { label: 'Pendente', color: '#334155', bg: '#ffffff', border: '#94a3b8' },
  futuro: { label: 'Futuro', color: '#334155', bg: '#ffffff', border: '#94a3b8' },
  em_andamento: { label: 'Em andamento', color: '#334155', bg: '#ffffff', border: '#94a3b8' },
  concluida: { label: 'Concluída', color: '#334155', bg: '#ffffff', border: '#94a3b8' },
};

const emptyDraft = () => ({
  categoryName: '',
  description: '',
  objective: '',
  dueDate: suggestedDate(),
  dueDateSuggested: true,
  people: '',
  priority: 'media',
  status: 'pendente',
  alert: false,
  alertDaysBefore: 1,
});

function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function todayISO() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function addDaysISO(iso, days) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Prazo relativo discreto no cartão (só itens em aberto), ao lado da
// data, sem repeti-la: "hoje", "amanhã", "em 5 dias", "atrasada há 2 dias".
function relativeDueLabel(iso) {
  if (!iso) return null;
  const dayMs = 24 * 60 * 60 * 1000;
  const due = new Date(`${iso.slice(0, 10)}T12:00:00`);
  const today = new Date(`${todayISO()}T12:00:00`);
  const diff = Math.round((due - today) / dayMs);
  if (diff === 0) return { text: 'hoje', overdue: false };
  if (diff === 1) return { text: 'amanhã', overdue: false };
  if (diff > 1) return { text: `em ${diff} dias`, overdue: false };
  if (diff === -1) return { text: 'atrasada há 1 dia', overdue: true };
  return { text: `atrasada há ${-diff} dias`, overdue: true };
}

// Selo discreto de alerta pedido no cartão: data do aviso
// (vencimento menos os dias antes); depois que a data do aviso
// passa, vira "alerta enviado" em tom apagado. Sem alerta, nada.
function alertBadge(idea) {
  if (!idea.alert || idea.status === 'concluida' || !idea.due_date) return null;
  const alertDate = addDaysISO(idea.due_date, -(idea.alert_days_before || 0));
  if (alertDate < todayISO()) return { text: 'alerta enviado', sent: true };
  return { text: `alerta ${fmtDate(alertDate).slice(0, 5)}`, sent: false };
}

// Trava leve do Salvar direto: texto livre terminando em palavra de
// ligação ("de", "para", "e", "antes de"...) parece ditado cortado.
const TRUNCATED_ENDINGS = new Set([
  'de', 'para', 'pra', 'e', 'com', 'em', 'no', 'na', 'nos', 'nas',
  'do', 'da', 'dos', 'das', 'ao', 'a', 'que', 'ou', 'mas', 'por',
  'pelo', 'pela', 'sem', 'antes', 'depois', 'sobre', 'entre', 'ate',
]);
function looksTruncated(text) {
  const clean = normalizeText(text).replace(/[.!?;:\u2026]+$/, '').trim();
  if (!clean) return false;
  if (clean.endsWith(',')) return true;
  const words = clean.split(/\s+/);
  return TRUNCATED_ENDINGS.has(words[words.length - 1]);
}

// Pessoas citadas no cartão: chip discreto só com o primeiro nome da
// primeira pessoa; as demais viram "+1", "+2"... Sem pessoas, nada.
function peopleChipLabel(people) {
  const names = (people || []).map((p) => String(p).trim()).filter(Boolean);
  if (names.length === 0) return null;
  const firstName = names[0].split(/\s+/)[0];
  return names.length > 1 ? `com ${firstName} +${names.length - 1}` : `com ${firstName}`;
}

function categoryColor(cat, categories) {
  if (cat?.color) return cat.color;
  const idx = categories.findIndex((c) => c.id === cat?.id);
  return PALETTE[Math.abs(idx) % PALETTE.length];
}

const Icon = ({ d, size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const ICONS = {
  check: 'M20 6 9 17l-5-5',
  reopen: 'M3 12a9 9 0 1 0 3-6.7L3 8',
  pencil: 'M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z',
  trash: 'M3 6h18M8 6V4h8v2m1 0-1 14H8L7 6m5 5v6',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
  calendar: 'M5 5h14v16H5zM5 10h14M8 3v4M16 3v4',
  list: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8M10.3 21a2 2 0 0 0 3.4 0',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
  play: 'M6 4l14 8-14 8Z',
  plus: 'M12 5v14M5 12h14',
  x: 'M18 6 6 18M6 6l12 12',
  mic: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3ZM19 10v2a7 7 0 0 1-14 0v-2M12 19v3',
  chevronDown: 'm6 9 6 6 6-6',
};

// Rótulo curto da última conclusão, para a seção recolhida:
// "última hoje", "última ontem", "última há 3 dias" ou a data.
function lastCompletionLabel(completedAt) {
  if (!completedAt) return '';
  const dayMs = 24 * 60 * 60 * 1000;
  const done = new Date(completedAt);
  const doneDay = new Date(done.getFullYear(), done.getMonth(), done.getDate());
  const today = new Date(`${todayISO()}T00:00:00`);
  const diff = Math.round((today - doneDay) / dayMs);
  if (diff <= 0) return 'última hoje';
  if (diff === 1) return 'última ontem';
  if (diff < 30) return `última há ${diff} dias`;
  return `última em ${fmtDate(completedAt)}`;
}

// Barras ascendentes de intensidade: cheias em opacidade 1, as
// restantes "fantasma" (0,28) mantendo a silhueta da escala.
const PRIORITY_BARS = [
  { x: 3, y: 15, width: 4, height: 5 },
  { x: 10, y: 10.5, width: 4, height: 9.5 },
  { x: 17, y: 6, width: 4, height: 14 },
];
const PriorityIcon = ({ bars, size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor"
    aria-hidden="true">
    {PRIORITY_BARS.map((bar, i) => (
      <rect key={bar.x} {...bar} rx="1" opacity={i < bars ? 1 : 0.28} />
    ))}
  </svg>
);

const STATUS_ICONS = {
  pendente: ICONS.clock,
  futuro: ICONS.arrowRight,
  em_andamento: ICONS.play,
  concluida: ICONS.check,
};

// Sinais explícitos no texto: só eles podem trocar prioridade/status/alerta
// numa revisão que preserva edições manuais (ver handleReview).
const PRIORITY_SIGNAL = /cr[íi]tic|urgente|prioridade (alta|m[áa]xima|baixa)|muito importante|sem pressa|quando der|pouca import[âa]ncia/i;
const STATUS_SIGNAL = /em andamento|j[áa] comecei|estou fazendo|\bfuturo\b|mais pra frente|depois eu vejo/i;
const ALERT_SIGNAL = /me alerta|me lembra|alerta|lembrete|avisa(r)? (antes|na v[ée]spera)/i;

export default function App() {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [categories, setCategories] = useState([]);
  const [ideas, setIdeas] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('aberto');
  const [groupBy, setGroupBy] = useState('prioridade');
  const [categoryFilter, setCategoryFilter] = useState(null);
  // Consulta e cadastro de assunto: seção logo abaixo dos chips de
  // filtro, visível na primeira tela do iPhone (não no fim da lista).
  const [showSubjects, setShowSubjects] = useState(false);
  const [newSubjectName, setNewSubjectName] = useState('');
  const [subjectBusy, setSubjectBusy] = useState(false);
  const [renamingSubjectId, setRenamingSubjectId] = useState(null);
  const [renameSubjectName, setRenameSubjectName] = useState('');
  const [confirmDeleteSubjectId, setConfirmDeleteSubjectId] = useState(null);
  const newSubjectRef = useRef(null);
  // Selo "hoje/atrasadas" do cabeçalho: filtro tocável da listagem.
  const [dueSoonOnly, setDueSoonOnly] = useState(false);
  // Aviso de data já passada ao salvar (não bloqueia: manter ou hoje).
  const [pastDateDraft, setPastDateDraft] = useState(null);
  // Concluídas começam recolhidas; um toque expande/recolhe.
  const [doneOpen, setDoneOpen] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [tab, setTab] = useState('texto');
  const [freeText, setFreeText] = useState('');
  const [draft, setDraft] = useState(emptyDraft());
  const [fieldsEdited, setFieldsEdited] = useState(false);
  const [showNewSubject, setShowNewSubject] = useState(false);
  const subjectInputRef = useRef(null);
  const freeTextRef = useRef(null);
  const descriptionRef = useRef(null);
  const [editingId, setEditingId] = useState(null);
  // Aviso curto com Desfazer após concluir ou apagar pelo ícone.
  const [undo, setUndo] = useState(null);
  const undoTimer = useRef(null);
  // Apagar em action sheet iOS: confirmação antes de apagar,
  // mantendo o Desfazer depois como rede de segurança.
  const [deleteTarget, setDeleteTarget] = useState(null);
  const deleteCancelRef = useRef(null);
  const deleteTriggerRef = useRef(null);
  const [saving, setSaving] = useState(false);
  // Trava contra salvar duplicado: a trava síncrona (ref) barra o
  // segundo toque antes mesmo de o botão desabilitar na tela; se a
  // gravação falhar, saveFailed troca o Salvar por "Tentar de novo"
  // no mesmo lugar, repetindo exatamente a tentativa que falhou
  // (texto, data e demais campos ficam intactos).
  const [saveFailed, setSaveFailed] = useState(false);
  const savingRef = useRef(false);
  const lastSaveAttemptRef = useRef(null);
  // Prioridade em um toque: trava por cartão enquanto persiste.
  const [priorityUpdating, setPriorityUpdating] = useState(() => new Set());
  const priorityUpdatingRef = useRef(new Set());
  // Gravação pelo microfone (Web Speech API, pt-BR): botão inicia o
  // reconhecimento com resultados parciais ao vivo no campo; 6s sem
  // nenhuma fala encerram e disparam o Revisar (que revisa e grava).
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef(null);
  const listeningRef = useRef(false);
  const silenceTimerRef = useRef(null);
  const micBaseTextRef = useRef('');
  const micFinalTextRef = useRef('');
  const micLastTextRef = useRef('');
  const micStopReasonRef = useRef(null); // 'manual' | 'silencio' | 'gatilho' | 'fatal' | 'descartar'
  const reviewRef = useRef(null);
  const micGenerationRef = useRef(0); // guarda de sessão: ignora eventos tardios
  const micHeardRef = useRef(false); // houve fala nesta sessão?
  const micInterimRef = useRef('');
  const micRestartRef = useRef(0); // reinícios seguidos sem resultado
  const micAudioStartedRef = useRef(false);
  const micRestartTimerRef = useRef(null);
  const [micNotice, setMicNotice] = useState('');
  // Palavras-gatilho ("pronto", "pode gravar"...): observador vive
  // no app, não na sessão de reconhecimento, para a pausa de ~1,8s
  // não morrer quando o Safari encerra a sessão curta.
  const triggerWatcherRef = useRef(null);
  const triggerConfirmRef = useRef(null);

  useEffect(() => {
    if (!supabaseConfigured) { setAuthLoading(false); return; }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  async function loadData() {
    setLoading(true);
    setLoadFailed(false);
    try {
      const [cats, its] = await Promise.all([
        supabase.from('categories').select('*').order('name'),
        supabase.from('ideas').select('*').order('created_at', { ascending: false }),
      ]);
      // Uma consulta falhar não descarta a outra: assuntos e ideias
      // são aplicados separadamente, e a falha vira aviso em
      // português com "Tentar de novo" (nunca some em silêncio).
      if (!cats.error) setCategories(cats.data || []);
      if (!its.error) setIdeas(its.data || []);
      if (cats.error || its.error) setLoadFailed(true);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  // Ao abrir o cadastro (nova ideia ou edição), foco direto no campo
  // de digitar/ditar, com cursor no campo ao abrir pelo toque.
  useEffect(() => {
    if (!formOpen) return undefined;
    const raf = requestAnimationFrame(() => {
      const el = tab === 'texto' ? freeTextRef.current : descriptionRef.current;
      if (el) {
        el.focus({ preventScroll: false });
        const end = el.value.length;
        try { el.setSelectionRange(end, end); } catch { /* campo sem seleção */ }
      }
    });
    return () => cancelAnimationFrame(raf);
    // Só na abertura: trocar de aba à mão não rouba o foco de novo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formOpen]);

  useEffect(() => {
    if (session) loadData();
    else { setCategories([]); setIdeas([]); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id]);

  async function handleLogin(e) {
    e.preventDefault();
    setError('');
    const { error: err } = await supabase.auth.signInWithPassword({ email, password });
    if (err) setError('Não consegui entrar. Confira e-mail e senha.');
  }

  const catById = useMemo(
    () => Object.fromEntries(categories.map((c) => [c.id, c])),
    [categories],
  );

  const counters = useMemo(() => {
    const open = ideas.filter((i) => i.status !== 'concluida');
    const in7 = addDaysISO(todayISO(), 7);
    return {
      open: open.length,
      critical: open.filter((i) => i.priority === 'critica').length,
      next7: open.filter((i) => i.due_date && i.due_date <= in7).length,
      done: ideas.filter((i) => i.status === 'concluida').length,
      dueSoon: open.filter((i) => i.due_date && i.due_date <= todayISO()).length,
    };
  }, [ideas]);

  const visibleIdeas = useMemo(() => {
    const q = normalizeText(search);
    return ideas.filter((i) => {
      if (statusFilter === 'aberto' && i.status === 'concluida') return false;
      if (statusFilter === 'concluidas' && i.status !== 'concluida') return false;
      if (categoryFilter && i.category_id !== categoryFilter) return false;
      if (dueSoonOnly && (i.status === 'concluida' || !i.due_date
        || i.due_date > todayISO())) return false;
      if (q) {
        const hay = normalizeText(
          `${i.description} ${i.objective || ''} ${catById[i.category_id]?.name || ''} ${(i.people || []).join(' ')}`,
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [ideas, search, statusFilter, categoryFilter, dueSoonOnly, catById]);

  // Na visão "Todas", as concluídas saem das seções agrupadas e vão
  // para a seção recolhida no fim da listagem.
  const completedVisible = useMemo(
    () => (statusFilter === 'todas'
      ? visibleIdeas.filter((i) => i.status === 'concluida')
        .sort((a, b) => (b.completed_at || '').localeCompare(a.completed_at || ''))
      : []),
    [visibleIdeas, statusFilter],
  );

  const sections = useMemo(() => {
    const source = statusFilter === 'todas'
      ? visibleIdeas.filter((i) => i.status !== 'concluida')
      : visibleIdeas;
    const sorted = [...source].sort((a, b) => {
      const pa = PRIORITIES[a.priority].rank - PRIORITIES[b.priority].rank;
      if (pa !== 0) return pa;
      if (a.due_date && b.due_date) return a.due_date.localeCompare(b.due_date);
      if (a.due_date) return -1;
      if (b.due_date) return 1;
      return b.created_at.localeCompare(a.created_at);
    });
    const groups = new Map();
    const push = (title, idea) => {
      if (!groups.has(title)) groups.set(title, []);
      groups.get(title).push(idea);
    };
    if (groupBy === 'prioridade') {
      for (const key of ['critica', 'media', 'baixa']) {
        sorted.filter((i) => i.priority === key)
          .forEach((i) => push(PRIORITIES[key].label, i));
      }
    } else if (groupBy === 'assunto') {
      [...sorted].sort((a, b) =>
        (catById[a.category_id]?.name || '').localeCompare(catById[b.category_id]?.name || ''))
        .forEach((i) => push(catById[i.category_id]?.name || 'Sem assunto', i));
    } else if (groupBy === 'status') {
      for (const key of ['pendente', 'em_andamento', 'futuro', 'concluida']) {
        sorted.filter((i) => i.status === key)
          .forEach((i) => push(STATUSES[key].label, i));
      }
    } else {
      const today = todayISO();
      const tomorrow = addDaysISO(today, 1);
      const in7 = addDaysISO(today, 7);
      const bucket = (i) => {
        if (!i.due_date) return 'Sem data';
        if (i.due_date < today) return 'Atrasadas';
        if (i.due_date === today) return 'Hoje';
        if (i.due_date === tomorrow) return 'Amanhã';
        if (i.due_date <= in7) return 'Próximos 7 dias';
        return 'Depois';
      };
      for (const title of ['Atrasadas', 'Hoje', 'Amanhã', 'Próximos 7 dias', 'Depois', 'Sem data']) {
        sorted.filter((i) => bucket(i) === title).forEach((i) => push(title, i));
      }
    }
    return [...groups.entries()].map(([title, items]) => ({ title, items }));
  }, [visibleIdeas, groupBy, catById, statusFilter]);

  // Editar qualquer campo depois de uma falha encerra o estado
  // "Tentar de novo": o próximo Salvar grava os campos como estão.
  function clearSaveFailure() {
    setSaveFailed(false);
    lastSaveAttemptRef.current = null;
  }

  // Edição manual de qualquer campo: marca para o Revisar não sobrescrever.
  function updateDraft(patch) {
    setDraft((prev) => ({ ...prev, ...patch }));
    setFieldsEdited(true);
    clearSaveFailure();
    // Mexer na data invalida o aviso de data passada pendente; os
    // demais campos editados valem também para o "Manter data".
    if ('dueDate' in patch) setPastDateDraft(null);
    else setPastDateDraft((prev) => (prev ? { ...prev, ...patch } : prev));
  }

  function subjectIsKnown(name) {
    return categories.some(
      (c) => normalizeText(c.name) === normalizeText(name),
    );
  }

  // Revisão sem apagar edições manuais: preenche o que está vazio, une as
  // pessoas encontradas, troca a data só se ela ainda era a sugerida e a
  // nova leitura traz data explícita, e só mexe em prioridade/status/alerta
  // quando o texto traz o sinal explícito correspondente.
  function mergeReview(current, result, sourceText) {
    const statusLocked = !editingId && tab === 'formulario';
    const people = current.people.split(',').map((x) => x.trim()).filter(Boolean);
    for (const person of result.people) {
      if (!people.some((x) => normalizeText(x) === normalizeText(person))) {
        people.push(person);
      }
    }
    const takeResultDate = !current.dueDate
      || (current.dueDateSuggested && !result.dueDateSuggested);
    return {
      categoryName: current.categoryName.trim() ? current.categoryName : result.categoryName,
      description: current.description.trim() ? current.description : result.description,
      objective: current.objective.trim()
        ? current.objective : result.objective.slice(0, 80),
      dueDate: takeResultDate ? result.dueDate : current.dueDate,
      dueDateSuggested: takeResultDate ? result.dueDateSuggested : current.dueDateSuggested,
      people: people.join(', '),
      priority: PRIORITY_SIGNAL.test(sourceText) ? result.priority : current.priority,
      status: statusLocked
        ? 'pendente'
        : (STATUS_SIGNAL.test(sourceText) ? result.status : current.status),
      alert: ALERT_SIGNAL.test(sourceText) ? true : current.alert,
      alertDaysBefore: ALERT_SIGNAL.test(sourceText)
        ? result.alertDaysBefore : current.alertDaysBefore,
    };
  }

  // Botão Revisar (sempre ao lado do Salvar, sem sair da tela): faz as
  // 2 operações — revisa e grava automaticamente em seguida, sem um
  // segundo toque no Salvar.
  // - Falar/escrever com texto livre e sem edição manual nos campos (e fora
  //   da edição): reinterpreta o texto livre por completo.
  // - Formulário, edição, ou campos já editados à mão: reinterpreta a partir
  //   do texto livre (se houver) ou do assunto + descritivo, mesclando sem
  //   apagar as edições manuais (mergeReview).
  // Proteções mantidas: texto truncado ou interpretação que falha não
  // gravam no escuro — caem na revisão com aviso para conferir e salvar;
  // data já passada espera a escolha dele; a trava anti-duplicado e o
  // "Tentar de novo" são os do handleSave.
  async function handleReview(textOverride, opts = {}) {
    if (savingRef.current) return;
    // Revisar com o microfone aberto: encerra a gravação antes e usa o
    // texto já reconhecido (o estado pode estar um passo atrás).
    let override = typeof textOverride === 'string' ? textOverride : null;
    if (listeningRef.current) {
      if (override === null) override = spokenText();
      stopListening('manual');
    }
    const currentFreeText = override !== null ? override : freeText;
    const fromFreeText = tab === 'texto' && currentFreeText.trim();
    const sourceText = fromFreeText
      ? currentFreeText
      : `assunto ${draft.categoryName}, ${draft.description}`.trim();
    if (!fromFreeText && !draft.description.trim() && !draft.categoryName.trim()) {
      setError('Escreva ou dite a ideia começando pelo assunto.');
      return;
    }
    const result = interpretText(sourceText, categories);
    if (!result) {
      setError('Não consegui interpretar — confira os campos e salve.');
      return;
    }
    setError('');
    let next;
    if (fromFreeText && !editingId && !fieldsEdited) {
      next = { ...result, people: result.people.join(', ') };
    } else {
      next = mergeReview(draft, result, sourceText);
      // Ditando ao editar: o ditado substitui o descritivo (senão a
      // edição por voz salvava a ideia antiga e o ditado sumia).
      if (editingId && override !== null && result.description.trim()) {
        next = { ...next, description: result.description };
      }
    }
    setDraft(next);
    clearSaveFailure();
    setShowNewSubject(Boolean(next.categoryName.trim()) && !subjectIsKnown(next.categoryName));
    // Texto aparentemente truncado: só revisão, sem gravar direto.
    // Marcar como revisado para o Salvar gravar os campos conferidos.
    if (fromFreeText && looksTruncated(currentFreeText)) {
      setFieldsEdited(true);
      setNotice('O texto parece terminar incompleto — confira e salve.');
      return;
    }
    if (!next.categoryName.trim() || !next.description.trim()) {
      setFieldsEdited(true);
      setNotice('Confira o assunto e o descritivo e salve.');
      return;
    }
    // Caminho da palavra-gatilho: revisão para confirmar/editar
    // antes de gravar — NÃO grava direto. Marcar como revisado
    // para o Salvar gravar os campos conferidos.
    if (opts.reviewOnly) {
      setFieldsEdited(true);
      setNotice('Confira e salve.');
      return;
    }
    setFieldsEdited(false);
    setNotice('');
    await handleSave(next);
  }
  // O temporizador de silêncio do microfone chama sempre a versão mais
  // recente do Revisar (estado atual), com o texto reconhecido.
  reviewRef.current = handleReview;

  // --- Microfone: reconhecimento de fala no campo de texto livre ---
  // Robustez iOS (correção 25/12/2026): sessões curtas
  // (continuous=false, o Safari encerra a cada pausa de qualquer
  // forma), continuidade emulada pela aplicação com reinício
  // limitado, relógio de silêncio de 6s só depois da primeira fala,
  // guarda de geração contra resultados tardios e nenhum caminho
  // que mate a gravação em silêncio sem salvar/avisar.
  function clearSilenceTimer() {
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    silenceTimerRef.current = null;
  }

  function clearRestartTimer() {
    if (micRestartTimerRef.current) clearTimeout(micRestartTimerRef.current);
    micRestartTimerRef.current = null;
  }

  function joinSpoken(a, b) {
    const left = (a || '').trim();
    const right = (b || '').trim();
    if (!left) return right;
    if (!right) return left;
    if (right.includes(' ') && (left === right || left.endsWith(` ${right}`))) return left; // reentrega da última frase
    return `${left} ${right}`;
  }

  function spokenText() {
    return joinSpoken(micBaseTextRef.current,
      joinSpoken(micFinalTextRef.current, micInterimRef.current));
  }

  // Encerra a sessão. 'descartar' usa abort() e invalida a geração,
  // para nenhum resultado tardio gravar ideia descartada.
  function stopListening(reason) {
    micStopReasonRef.current = reason;
    triggerWatcherRef.current?.cancel();
    clearSilenceTimer();
    clearRestartTimer();
    listeningRef.current = false;
    setListening(false);
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (reason === 'descartar') micGenerationRef.current += 1;
    if (rec) {
      try {
        if (reason === 'descartar' && rec.abort) rec.abort();
        else rec.stop();
      } catch { /* já parado */ }
    }
  }

  // Fim da gravação com destino decidido: com fala ouvida, revisa e
  // grava; sem fala, avisa junto ao microfone e não grava nada.
  function finishListening(reason) {
    const rawText = spokenText();
    const dictated = joinSpoken(micFinalTextRef.current, micInterimRef.current);
    // Gatilho no fim nunca entra no texto salvo, mesmo na parada
    // manual ou nos 6s de silêncio (a pausa de 1,8s costuma vir
    // antes; isto é a rede de segurança).
    const hit = detectTrailingTrigger(rawText);
    const text = hit ? hit.textWithout : rawText;
    stopListening(reason);
    if (dictated.trim() && text.trim()) {
      setMicNotice('');
      if (hit) setFreeText(text);
      reviewRef.current?.(text);
    } else if (reason !== 'descartar') {
      if (hit && dictated.trim()) setFreeText('');
      setMicNotice(hit && dictated.trim()
        ? 'Ouvi só o comando de finalizar. Dite a ideia e termine '
          + 'com "pronto" para revisar.'
        : 'Não ouvi nenhuma fala. Toque no microfone e dite a ideia, '
          + 'começando pelo assunto — ou dite pelo microfone do teclado.');
    }
  }

  // Palavra-gatilho + pausa confirmada: encerra a gravação, tira o
  // gatilho do texto e abre a REVISÃO para confirmar/editar antes
  // de gravar (não grava direto, diferente dos 6s de silêncio).
  // Só o gatilho, sem conteúdo: não grava ideia vazia.
  function confirmVoiceTrigger(pending) {
    if (!listeningRef.current) return; // resultado tardio: nada a fazer
    const text = (pending?.textWithout || '').trim();
    stopListening('gatilho');
    if (!text) {
      setFreeText('');
      micBaseTextRef.current = '';
      micFinalTextRef.current = '';
      micInterimRef.current = '';
      setMicNotice('Ouvi só o comando de finalizar. Dite a ideia e '
        + 'termine com "pronto" para revisar.');
      return;
    }
    micFinalTextRef.current = text;
    micInterimRef.current = '';
    micLastTextRef.current = text;
    setFreeText(text);
    setMicNotice('');
    reviewRef.current?.(text, { reviewOnly: true });
  }
  triggerConfirmRef.current = confirmVoiceTrigger;

  function voiceTriggerWatcher() {
    if (!triggerWatcherRef.current) {
      triggerWatcherRef.current = createVoiceTriggerWatcher({
        delayMs: 1800,
        onConfirm: (pending) => triggerConfirmRef.current?.(pending),
      });
    }
    return triggerWatcherRef.current;
  }

  function handleSilenceTimeout() {
    if (!listeningRef.current) return;
    finishListening('silencio');
  }

  function armSilenceTimer(ms = 6000) {
    clearSilenceTimer();
    silenceTimerRef.current = setTimeout(handleSilenceTimeout, ms);
  }

  function startListening() {
    if (savingRef.current || listeningRef.current) return;
    const SpeechRecognition = window.SpeechRecognition
      || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setMicNotice('Este navegador não reconhece fala no app. '
        + 'Toque no campo e dite pelo microfone do teclado.');
      return;
    }
    micBaseTextRef.current = freeText.trim();
    micFinalTextRef.current = '';
    micInterimRef.current = '';
    micLastTextRef.current = freeText;
    micStopReasonRef.current = null;
    micHeardRef.current = false;
    micRestartRef.current = 0;
    micAudioStartedRef.current = false;
    voiceTriggerWatcher().cancel();
    const generation = micGenerationRef.current + 1;
    micGenerationRef.current = generation;
    listeningRef.current = true;
    setListening(true);
    setError('');
    setNotice('');
    setMicNotice('');

    const launch = () => {
      if (!listeningRef.current || micGenerationRef.current !== generation) return;
      const rec = new SpeechRecognition();
      rec.lang = 'pt-BR';
      rec.interimResults = true;
      rec.continuous = false; // sessões curtas: confiável no iOS
      rec.maxAlternatives = 1;
      const alive = () => listeningRef.current
        && micGenerationRef.current === generation
        && recognitionRef.current === rec;
      rec.onaudiostart = () => {
        if (!alive() || micAudioStartedRef.current) return;
        micAudioStartedRef.current = true;
        // Mic aberto de verdade: janela generosa até a primeira fala
        // (permissão e hesitação não consomem os 6s de silêncio).
        if (!micHeardRef.current) armSilenceTimer(12000);
      };
      rec.onspeechstart = () => {
        if (!alive() || micHeardRef.current) return;
        micHeardRef.current = true;
        armSilenceTimer(6000);
      };
      rec.onresult = (event) => {
        if (!alive()) return; // resultado tardio de sessão encerrada
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const transcript = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) {
            micFinalTextRef.current = joinSpoken(micFinalTextRef.current, transcript);
          } else interim = joinSpoken(interim, transcript);
        }
        micInterimRef.current = interim;
        const full = spokenText();
        if (!joinSpoken(micFinalTextRef.current, interim).trim()) {
          micLastTextRef.current = full;
          setFreeText(full);
          return;
        }
        micHeardRef.current = true;
        micRestartRef.current = 0;
        micLastTextRef.current = full;
        setFreeText(full);
        clearSaveFailure();
        setPastDateDraft(null);
        // Gatilho no fim arma o encerramento em ~1,8s de pausa;
        // seguir falando cancela (ver voiceTrigger.js).
        voiceTriggerWatcher().observe(full);
        armSilenceTimer(6000); // fala detectada reinicia os 6s
      };
      rec.onerror = (event) => {
        if (!alive()) return;
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          const hit = detectTrailingTrigger(spokenText());
          const text = hit ? hit.textWithout : spokenText();
          const dictated = joinSpoken(micFinalTextRef.current, micInterimRef.current);
          stopListening('fatal');
          if (dictated.trim() && text.trim()) {
            reviewRef.current?.(text);
          } else {
            setMicNotice('Microfone não autorizado. Libere o microfone nas '
              + 'permissões do Safari, confira Siri e Ditado ativados, ou dite '
              + 'pelo microfone do teclado.');
          }
        } else if (event.error === 'audio-capture') {
          const hit = detectTrailingTrigger(spokenText());
          const text = hit ? hit.textWithout : spokenText();
          const dictated = joinSpoken(micFinalTextRef.current, micInterimRef.current);
          stopListening('fatal');
          if (dictated.trim() && text.trim()) {
            reviewRef.current?.(text);
          } else {
            setMicNotice('Não consegui abrir o microfone. Feche e reabra o app '
              + 'ou dite pelo microfone do teclado.');
          }
        }
        // 'no-speech'/'aborted'/'network': quem decide é o onend, com
        // reinício limitado e destino garantido para o texto.
      };
      rec.onend = () => {
        if (micGenerationRef.current !== generation
          || recognitionRef.current !== rec) return;
        // Consolida o interim pendente: no iOS o final pode nunca vir.
        if (micInterimRef.current.trim()) {
          micFinalTextRef.current = joinSpoken(
            micFinalTextRef.current, micInterimRef.current);
          micInterimRef.current = '';
          micLastTextRef.current = spokenText();
          setFreeText(micLastTextRef.current);
        }
        if (!listeningRef.current || micStopReasonRef.current) return;
        // Gatilho dito e sessão encerrada sozinha (pausa natural do
        // Safari): pausa confirmada, abre a revisão sem esperar.
        voiceTriggerWatcher().observe(spokenText());
        if (voiceTriggerWatcher().confirmNow()) return;
        // Safari encerrou sozinho (pausa): retoma a sessão enquanto
        // ele quer gravar, com atraso e teto de tentativas sem fala.
        micRestartRef.current += 1;
        if (micRestartRef.current > 4) {
          finishListening('fatal');
          return;
        }
        clearRestartTimer();
        micRestartTimerRef.current = setTimeout(() => {
          if (!listeningRef.current || micGenerationRef.current !== generation) return;
          try {
            launch();
          } catch {
            // Reinício recusado: nunca morrer em silêncio — com texto,
            // revisa e grava; sem texto, avisa junto ao microfone.
            finishListening('fatal');
          }
        }, 350);
      };
      recognitionRef.current = rec;
      rec.start(); // síncrono no toque na primeira sessão
    };

    try {
      launch();
    } catch {
      stopListening('fatal');
      setMicNotice('Não consegui iniciar o microfone. Toque no campo e '
        + 'dite pelo microfone do teclado.');
      return;
    }
    // Janela inicial generosa: prompt de permissão e inicialização
    // não podem consumir os 6s de silêncio.
    armSilenceTimer(15000);
    // Sem foco durante a captura: teclado aberto disputa a sessão
    // de áudio no iOS. Baixa o teclado enquanto ouve.
    freeTextRef.current?.blur();
  }

  function toggleListening() {
    // Parada manual com fala: revisa e grava, igual ao silêncio.
    if (listeningRef.current) finishListening('manual');
    else startListening();
  }

  // Trocar de aba ouvindo: encerra decidindo o destino do ditado.
  function switchTab(next) {
    if (listeningRef.current) finishListening('manual');
    setTab(next);
  }

  // Fechar/desmontar com o microfone aberto: descarta sem gravar.
  useEffect(() => () => {
    triggerWatcherRef.current?.cancel();
    clearSilenceTimer();
    clearRestartTimer();
    micGenerationRef.current += 1;
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    listeningRef.current = false;
    if (rec) { try { rec.abort ? rec.abort() : rec.stop(); } catch { /* já parado */ } }
  }, []);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && listeningRef.current) finishListening('manual');
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openNew() {
    if (listeningRef.current) stopListening('descartar');
    setMicNotice('');
    setEditingId(null);
    setTab('texto');
    setFreeText('');
    setDraft(emptyDraft());
    setFieldsEdited(false);
    setShowNewSubject(false);
    setError('');
    setNotice('');
    setPastDateDraft(null);
    clearSaveFailure();
    setFormOpen(true);
  }

  // Entrada direta para cadastrar assunto a partir da consulta:
  // expande a seção Assuntos (logo abaixo dos chips) e foca o campo
  // de novo assunto, sem precisar rolar a lista no iPhone.
  function openNewSubject() {
    setShowSubjects(true);
    requestAnimationFrame(() => requestAnimationFrame(
      () => newSubjectRef.current?.focus({ preventScroll: false }),
    ));
  }

  async function createSubject(rawName) {
    const name = (rawName || '').trim();
    if (!name) { setNotice('Escreva o nome do assunto.'); return; }
    if (categories.some((c) => normalizeText(c.name) === normalizeText(name))) {
      setNotice(`Já existe um assunto chamado "${name}".`);
      return;
    }
    setSubjectBusy(true);
    try {
      const created = await ensureCategory(name);
      setNewSubjectName('');
      setNotice(`Assunto "${created.name}" criado.`);
    } catch {
      setError('Não consegui criar o assunto.');
    } finally {
      setSubjectBusy(false);
    }
  }

  async function renameSubject(category) {
    const name = renameSubjectName.trim();
    if (!name) return;
    const clash = categories.find(
      (c) => c.id !== category.id
        && normalizeText(c.name) === normalizeText(name),
    );
    if (clash) {
      setNotice(`Já existe um assunto chamado "${clash.name}".`);
      return;
    }
    setSubjectBusy(true);
    try {
      const { error: err } = await supabase.from('categories')
        .update({ name }).eq('id', category.id);
      if (err) throw err;
      setCategories((prev) => prev
        .map((c) => (c.id === category.id ? { ...c, name } : c))
        .sort((a, b) => a.name.localeCompare(b.name)));
      setRenamingSubjectId(null);
      setNotice('Assunto renomeado.');
    } catch {
      setError('Não consegui renomear o assunto.');
    } finally {
      setSubjectBusy(false);
    }
  }

  async function deleteSubject(category) {
    setSubjectBusy(true);
    try {
      const { error: err } = await supabase.from('categories')
        .delete().eq('id', category.id);
      if (err) throw err;
      setCategories((prev) => prev.filter((c) => c.id !== category.id));
      if (categoryFilter === category.id) setCategoryFilter(null);
      setConfirmDeleteSubjectId(null);
      setNotice('Assunto apagado.');
    } catch {
      setError('Não consegui apagar o assunto.');
    } finally {
      setSubjectBusy(false);
    }
  }

  function closeForm() {
    if (listeningRef.current) stopListening('descartar');
    setMicNotice('');
    setFormOpen(false);
    setEditingId(null);
    setFreeText('');
    setDraft(emptyDraft());
    setFieldsEdited(false);
    setShowNewSubject(false);
    setPastDateDraft(null);
    clearSaveFailure();
    setError('');
  }

  async function ensureCategory(name) {
    const existing = categories.find(
      (c) => normalizeText(c.name) === normalizeText(name),
    );
    if (existing) return existing;
    const color = PALETTE[categories.length % PALETTE.length];
    const { data, error: err } = await supabase
      .from('categories')
      .insert({ user_id: session.user.id, name: name.trim(), color })
      .select()
      .single();
    if (err) throw err;
    setCategories((prev) => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)));
    return data;
  }

  // Salvar no topo da tela de falar/escrever (nova ideia, texto livre sem
  // edição manual nos campos): interpreta e grava direto; se não der para
  // interpretar, cai na revisão para conferir/ajustar antes de salvar.
  async function handleSaveTop() {
    // Trava contra salvar duplicado: toque repetido durante a
    // gravação não dispara outra.
    if (savingRef.current) return;
    // "Tentar de novo": repete exatamente a tentativa que falhou,
    // sem reinterpretar o texto nem reperguntar a data passada.
    // Salvar com o microfone aberto: encerra e grava o já reconhecido.
    if (listeningRef.current) {
      await handleReview(spokenText());
      return;
    }
    if (saveFailed && lastSaveAttemptRef.current) {
      const attempt = lastSaveAttemptRef.current;
      await handleSave(attempt.draft, attempt.opts);
      return;
    }
    if (tab === 'texto' && !editingId && freeText.trim() && !fieldsEdited) {
      const result = interpretText(freeText, categories);
      // Texto aparentemente truncado: cai na revisão com aviso, em vez
      // de gravar direto. Marcar como revisado para o próximo Salvar
      // gravar os campos conferidos (sem travar de novo).
      if (looksTruncated(freeText) && result
        && result.categoryName.trim() && result.description.trim()) {
        setDraft({ ...result, people: result.people.join(', ') });
        setShowNewSubject(!subjectIsKnown(result.categoryName));
        setFieldsEdited(true);
        setError('');
        setNotice('O texto parece terminar incompleto — confira e salve.');
        return;
      }
      if (result && result.categoryName.trim() && result.description.trim()) {
        const interpreted = { ...result, people: result.people.join(', ') };
        setDraft(interpreted);
        await handleSave(interpreted);
        return;
      }
      handleReview();
      return;
    }
    await handleSave();
  }

  async function handleSave(draftOverride, opts = {}) {
    if (savingRef.current) return;
    const current = draftOverride || draft;
    // Na repetição ("Tentar de novo"), vale o contexto da tentativa
    // original, mesmo se a aba tiver mudado depois da falha.
    const attemptEditingId = 'editingId' in opts ? opts.editingId : editingId;
    const attemptTab = opts.tab || tab;
    if (!current.categoryName.trim() || !current.description.trim()) {
      setError('Informe o assunto e o descritivo da ideia.');
      return;
    }
    // Data já passada: avisa sem bloquear. "Manter data" salva como está;
    // "Mudar para hoje" ajusta e salva. Item concluído não dispara o aviso.
    const effectiveStatus = attemptEditingId ? current.status
      : (attemptTab === 'formulario' ? 'pendente' : current.status);
    if (!opts.skipPastDateCheck && current.dueDate
      && current.dueDate < todayISO() && effectiveStatus !== 'concluida') {
      setDraft(current);
      setPastDateDraft(current);
      clearSaveFailure();
      setError('');
      return;
    }
    // A partir daqui é gravação de verdade: trava síncrona contra
    // toque duplicado e botões em "Salvando…" até a confirmação.
    savingRef.current = true;
    setSaving(true);
    setSaveFailed(false);
    setError('');
    lastSaveAttemptRef.current = {
      draft: current,
      opts: {
        ...opts,
        skipPastDateCheck: true,
        editingId: attemptEditingId,
        tab: attemptTab,
      },
    };
    let saved = false;
    try {
      const category = await ensureCategory(current.categoryName);
      const payload = {
        user_id: session.user.id,
        category_id: category.id,
        description: current.description.trim(),
        objective: current.objective.trim().slice(0, 80) || null,
        due_date: current.dueDate || null,
        due_date_suggested: Boolean(current.dueDateSuggested && current.dueDate),
        people: current.people.split(',').map((p) => p.trim()).filter(Boolean),
        priority: current.priority,
        status: attemptEditingId ? current.status
          : (attemptTab === 'formulario' ? 'pendente' : current.status),
        alert: current.alert,
        alert_days_before: Number(current.alertDaysBefore) || 0,
      };
      const previous = attemptEditingId
        ? ideas.find((i) => i.id === attemptEditingId) : null;
      if (payload.status === 'concluida'
        && (!previous || previous.status !== 'concluida' || !previous.completed_at)) {
        payload.completed_at = new Date().toISOString();
      } else if (payload.status !== 'concluida' && previous?.status === 'concluida') {
        payload.completed_at = null;
      }
      const query = attemptEditingId
        ? supabase.from('ideas').update(payload).eq('id', attemptEditingId)
        : supabase.from('ideas').insert(payload);
      const { error: err } = await query;
      if (err) throw err;
      saved = true;
      clearSaveFailure();
      setPastDateDraft(null);
      setNotice(attemptEditingId ? 'Ideia atualizada.' : 'Ideia salva.');
      setDraft(emptyDraft());
      setFreeText('');
      setEditingId(null);
      setFieldsEdited(false);
      setShowNewSubject(false);
      setFormOpen(false);
    } catch (err) {
      // Falhou: nada é limpo — texto livre, data e demais campos
      // ficam intactos e o Salvar vira "Tentar de novo" no mesmo
      // lugar (o aviso de data passada, se aberto, também fica).
      setSaveFailed(true);
      setError(`Não consegui salvar${err.message ? ` (${err.message})` : ''}. `
        + 'Toque em Tentar de novo — o texto, a data e os demais campos ficaram como estavam.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
    // Recarregar fora da trava: se a leitura falhar depois de gravar,
    // não vira "Tentar de novo" (repetir duplicaria a ideia).
    if (saved) await loadData();
  }

  // Desfazer fica poucos segundos; uma ação nova substitui o aviso.
  function showUndo(state) {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    // shownAt reinicia a barrinha dos ~7s a cada aviso novo.
    setUndo({ ...state, shownAt: Date.now() });
    setNotice('');
    undoTimer.current = setTimeout(() => setUndo(null), 7000);
  }
  function dismissUndo() {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndo(null);
  }
  useEffect(() => () => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
  }, []);

  async function toggleComplete(idea) {
    const done = idea.status === 'concluida';
    const { error: err } = await supabase.from('ideas').update({
      status: done ? 'pendente' : 'concluida',
      completed_at: done ? null : new Date().toISOString(),
    }).eq('id', idea.id);
    if (err) { setError(err.message); return; }
    if (done) {
      // Reabrir em um toque: aviso curto com Desfazer (restaura o
      // estado concluído com a data fim anterior).
      showUndo({ kind: 'reaberta', idea, prevCompletedAt: idea.completed_at });
    } else {
      // Concluir pelo ícone: aviso curto com Desfazer (volta ao
      // status anterior, não só a pendente).
      showUndo({ kind: 'concluida', idea, prevStatus: idea.status });
    }
    await loadData();
  }

  // Selo "data sugerida" no cartão: um toque confirma a data,
  // sem abrir a edição.
  async function confirmSuggestedDate(idea) {
    const { error: err } = await supabase.from('ideas')
      .update({ due_date_suggested: false }).eq('id', idea.id);
    if (err) { setError(err.message); return; }
    setNotice(`Data confirmada · ${fmtDate(idea.due_date)}.`);
    await loadData();
  }

  // Adiar em um toque: item de hoje/atrasado passa para amanhã sem
  // abrir a edição, com Desfazer restaurando a data anterior.
  async function postponeIdea(idea) {
    const tomorrow = addDaysISO(todayISO(), 1);
    const { error: err } = await supabase.from('ideas')
      .update({ due_date: tomorrow, due_date_suggested: false })
      .eq('id', idea.id);
    if (err) { setError(err.message); return; }
    showUndo({
      kind: 'adiada', idea,
      prevDueDate: idea.due_date,
      prevSuggested: idea.due_date_suggested,
    });
    await loadData();
  }

  // Prioridade em um toque: tocar no selo do cartão em aberto alterna
  // baixa → média → crítica → baixa sem abrir a edição, persiste no
  // Supabase e mostra "Prioridade: … · Desfazer" por ~7 segundos.
  // Cartão concluído não alterna (o selo dele nem é botão).
  async function cyclePriority(idea) {
    if (idea.status === 'concluida') return;
    if (priorityUpdatingRef.current.has(idea.id)) return;
    const prevPriority = idea.priority;
    const nextPriority = PRIORITY_CYCLE[prevPriority];
    if (!nextPriority) return;
    priorityUpdatingRef.current.add(idea.id);
    setPriorityUpdating(new Set(priorityUpdatingRef.current));
    setError('');
    try {
      const { error: err } = await supabase.from('ideas')
        .update({ priority: nextPriority }).eq('id', idea.id);
      if (err) throw err;
      setIdeas((prev) => prev.map(
        (i) => (i.id === idea.id ? { ...i, priority: nextPriority } : i),
      ));
      showUndo({
        kind: 'prioridade',
        idea: { ...idea, priority: nextPriority },
        prevPriority,
        nextPriority,
      });
    } catch {
      setError('Não consegui mudar a prioridade. Toque no selo de novo.');
    } finally {
      priorityUpdatingRef.current.delete(idea.id);
      setPriorityUpdating(new Set(priorityUpdatingRef.current));
    }
  }

  async function handleUndo() {
    if (!undo) return;
    const state = undo;
    let err = null;
    if (state.kind === 'concluida') {
      ({ error: err } = await supabase.from('ideas').update({
        status: state.prevStatus,
        completed_at: null,
      }).eq('id', state.idea.id));
    } else if (state.kind === 'reaberta') {
      ({ error: err } = await supabase.from('ideas').update({
        status: 'concluida',
        completed_at: state.prevCompletedAt,
      }).eq('id', state.idea.id));
    } else if (state.kind === 'adiada') {
      ({ error: err } = await supabase.from('ideas').update({
        due_date: state.prevDueDate,
        due_date_suggested: state.prevSuggested,
      }).eq('id', state.idea.id));
    } else if (state.kind === 'prioridade') {
      ({ error: err } = await supabase.from('ideas').update({
        priority: state.prevPriority,
      }).eq('id', state.idea.id));
    } else {
      // Restaura o registro apagado com o mesmo id e as mesmas datas.
      const idea = state.idea;
      ({ error: err } = await supabase.from('ideas').insert({
        id: idea.id,
        user_id: session.user.id,
        category_id: idea.category_id,
        description: idea.description,
        objective: idea.objective,
        due_date: idea.due_date,
        due_date_suggested: idea.due_date_suggested,
        people: idea.people || [],
        priority: idea.priority,
        status: idea.status,
        alert: idea.alert,
        alert_days_before: idea.alert_days_before,
        completed_at: idea.completed_at,
        created_at: idea.created_at,
      }));
    }
    if (err) {
      // Mantém o aviso para tentar de novo.
      showUndo(state);
      setError('Não consegui desfazer. Toque em Desfazer de novo.');
      return;
    }
    dismissUndo();
    if (state.kind === 'prioridade') {
      setIdeas((prev) => prev.map(
        (i) => (i.id === state.idea.id ? { ...i, priority: state.prevPriority } : i),
      ));
      setNotice(`Prioridade: ${PRIORITIES[state.prevPriority].label.toLowerCase()}.`);
      return;
    }
    setNotice(state.kind === 'concluida' ? 'Conclusão desfeita.'
      : state.kind === 'reaberta' ? 'Reabertura desfeita.'
        : state.kind === 'adiada' ? 'Adiamento desfeito.' : 'Ideia restaurada.');
    await loadData();
  }

  function startEdit(idea) {
    setEditingId(idea.id);
    setTab('formulario');
    setFreeText('');
    setFieldsEdited(false);
    setShowNewSubject(!catById[idea.category_id]);
    setError('');
    setNotice('');
    setPastDateDraft(null);
    clearSaveFailure();
    setFormOpen(true);
    setDraft({
      categoryName: catById[idea.category_id]?.name || '',
      description: idea.description,
      objective: idea.objective || '',
      dueDate: idea.due_date || '',
      dueDateSuggested: idea.due_date_suggested,
      people: (idea.people || []).join(', '),
      priority: idea.priority,
      status: idea.status,
      alert: idea.alert,
      alertDaysBefore: idea.alert_days_before,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleDelete(idea) {
    const { error: err } = await supabase.from('ideas').delete().eq('id', idea.id);
    if (err) { setError(err.message); return; }
    // Confirmado na action sheet; Desfazer por ~7s continua valendo.
    showUndo({ kind: 'apagada', idea });
    await loadData();
  }

  function openDeleteSheet(idea, trigger) {
    deleteTriggerRef.current = trigger || null;
    setDeleteTarget(idea);
  }
  function closeDeleteSheet() {
    setDeleteTarget(null);
    // Devolve o foco ao botão Excluir que abriu a folha.
    if (deleteTriggerRef.current) deleteTriggerRef.current.focus();
  }
  async function confirmDelete() {
    const idea = deleteTarget;
    setDeleteTarget(null);
    if (idea) await handleDelete(idea);
  }
  // Action sheet: foco inicial seguro em Cancelar e Esc fecha.
  useEffect(() => {
    if (!deleteTarget) return undefined;
    if (deleteCancelRef.current) deleteCancelRef.current.focus();
    const onKey = (e) => { if (e.key === 'Escape') closeDeleteSheet(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deleteTarget]);

  const headerDate = new Date().toLocaleDateString('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });

  if (!supabaseConfigured) {
    return (
      <main className="center-page">
        <div className="card">
          <h1>Agenda de Ideias</h1>
          <p>Faltam as variáveis de ambiente do Supabase
            (<code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_ANON_KEY</code>).
            Veja o passo a passo no README do projeto.</p>
        </div>
      </main>
    );
  }

  if (authLoading) return <main className="center-page"><p>Carregando...</p></main>;

  if (!session) {
    return (
      <main className="center-page">
        <form className="card login" onSubmit={handleLogin}>
          <div className="login-head">
            <span>{headerDate}</span>
            <span className="by-justin">By Justin</span>
          </div>
          <h1>Agenda de Ideias</h1>
          <label>E-mail
            <input type="email" value={email} required autoComplete="email"
              onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label>Senha
            <input type="password" value={password} required autoComplete="current-password"
              onChange={(e) => setPassword(e.target.value)} />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="primary" type="submit">Entrar</button>
        </form>
      </main>
    );
  }

  const alertDue = (idea) => idea.alert && idea.status !== 'concluida' && idea.due_date
    && addDaysISO(idea.due_date, -idea.alert_days_before) <= todayISO();

  const statusLocked = !editingId && tab === 'formulario';
  const shownStatus = statusLocked ? 'pendente' : draft.status;
  const showSubjectInput = showNewSubject || categories.length === 0
    || (Boolean(draft.categoryName.trim()) && !subjectIsKnown(draft.categoryName));

  const subjectField = (
      <div className="field wide subject-field">
        <span className="field-label">Assunto</span>
        <div className="subject-row">
          {categories.map((c) => (
            <button key={c.id} type="button"
              title={`Assunto: ${c.name}`} aria-label={`Assunto: ${c.name}`}
              aria-pressed={normalizeText(draft.categoryName) === normalizeText(c.name)}
              className={normalizeText(draft.categoryName) === normalizeText(c.name) ? 'chip-btn subject-chip active' : 'chip-btn subject-chip'}
              onClick={() => { updateDraft({ categoryName: c.name }); setShowNewSubject(false); }}>
              <span className="dot" style={{ background: categoryColor(c, categories) }} />
              {c.name}
            </button>
          ))}
          <button type="button" title="Novo assunto" aria-label="Novo assunto"
            className="chip-btn subject-chip new-subject-btn"
            onClick={() => {
              setShowNewSubject(true);
              updateDraft({ categoryName: '' });
              requestAnimationFrame(() => subjectInputRef.current?.focus());
            }}>
            <Icon d={ICONS.plus} size={15} /> Novo assunto
          </button>
        </div>
        {showSubjectInput && (
          <>
            <input ref={subjectInputRef} list="assuntos" className="subject-input"
              value={draft.categoryName} placeholder="Novo assunto"
              aria-label="Novo assunto"
              onChange={(e) => updateDraft({ categoryName: e.target.value })} />
            <datalist id="assuntos">
              {categories.map((c) => <option key={c.id} value={c.name} />)}
            </datalist>
          </>
        )}
      </div>
  );

  const renderDraftFields = (includeSubject = true) => (
    <div className="fields">
      {includeSubject && subjectField}
      <label className="wide">Ideia
        <textarea ref={descriptionRef} rows={5} value={draft.description} placeholder="Descritivo da ideia"
          onChange={(e) => updateDraft({ description: e.target.value })} />
      </label>
      <label>Objetivo
        <input value={draft.objective} maxLength={80}
          onChange={(e) => updateDraft({ objective: e.target.value })} />
      </label>
      <label>Pessoas
        <input value={draft.people}
          onChange={(e) => updateDraft({ people: e.target.value })} />
      </label>
      <div className="compact-row wide">
        <label className="date-field">Data
          <input type="date" className="date-input" value={draft.dueDate || ''}
            onChange={(e) => updateDraft({ dueDate: e.target.value, dueDateSuggested: false })} />
        </label>
        <div className="date-chips" role="group" aria-label="Datas rápidas">
          {[['Hoje', 0], ['Amanhã', 1], ['+7 dias', 7]].map(([label, offset]) => {
            const target = addDaysISO(todayISO(), offset);
            const active = draft.dueDate === target && !draft.dueDateSuggested;
            return (
              <button key={label} type="button" aria-pressed={active}
                title={active ? `Limpar data (${label.toLowerCase()})` : `Data: ${label.toLowerCase()}`}
                aria-label={active ? `Limpar data ${label.toLowerCase()}` : `Definir data para ${label.toLowerCase()}`}
                className={active ? 'chip-btn date-chip active' : 'chip-btn date-chip'}
                onClick={() => updateDraft(active
                  ? { dueDate: '', dueDateSuggested: false }
                  : { dueDate: target, dueDateSuggested: false })}>
                {label}
              </button>
            );
          })}
        </div>
        <div className="icon-group">
          <span className="field-label">Prioridade</span>
          <div className="btn-row segmented">
            {Object.entries(PRIORITIES).map(([value, meta]) => (
              <button key={value} type="button"
                title={`Prioridade: ${meta.label}`}
                aria-label={`Prioridade: ${meta.label}`}
                aria-pressed={draft.priority === value}
                className={draft.priority === value ? 'icon-btn choice-btn active' : 'icon-btn choice-btn'}
                style={{ color: draft.priority === value
                  ? meta.iconColor
                  : meta.iconColorIdle }}
                onClick={() => updateDraft({ priority: value })}>
                <PriorityIcon bars={meta.bars} size={20} />
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="compact-row wide">
        <div className="icon-group">
          <span className="field-label">Status</span>
          <div className="btn-row segmented">
            {Object.entries(STATUSES).map(([value, meta]) => (
              <button key={value} type="button" disabled={statusLocked}
                title={`Status: ${meta.label}`}
                aria-label={`Status: ${meta.label}`}
                aria-pressed={shownStatus === value}
                className={shownStatus === value ? 'icon-btn choice-btn active' : 'icon-btn choice-btn'}
                style={shownStatus === value
                  ? { color: meta.color }
                  : undefined}
                onClick={() => updateDraft({ status: value })}>
                <Icon d={STATUS_ICONS[value]} />
              </button>
            ))}
          </div>
        </div>
        <div className="icon-group">
          <span className="field-label">Alerta</span>
          <div className="btn-row alert-row">
            <button type="button"
              title={draft.alert ? 'Alerta ligado' : 'Alerta desligado'}
              aria-label={draft.alert ? 'Desligar alerta' : 'Ligar alerta'}
              aria-pressed={draft.alert}
              className={draft.alert ? 'icon-btn choice-btn active' : 'icon-btn choice-btn'}
              onClick={() => updateDraft({ alert: !draft.alert })}>
              <Icon d={ICONS.bell} />
            </button>
            {draft.alert && (
              <>
                <input type="number" min="0" max="30" value={draft.alertDaysBefore}
                  className="days" aria-label="Dias antes do alerta"
                  onChange={(e) => updateDraft({ alertDaysBefore: e.target.value })} />
                <span className="days-label">d antes</span>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  const renderIdea = (idea) => {
    const cat = catById[idea.category_id];
    const color = categoryColor(cat, categories);
    const done = idea.status === 'concluida';
    const nextPriority = PRIORITY_CYCLE[idea.priority];
    const peopleLabel = peopleChipLabel(idea.people);
    return (
  <article key={idea.id}
    className={`idea-card${done ? ' done' : ''}${alertDue(idea) ? ' alert-due' : ''}`}
    style={{ borderLeftColor: color }}>
    {/* Só Concluir à esquerda, círculo estilo checklist (44×44):
        vazado e neutro em item aberto, verde só no concluído. */}
    <button title={done ? 'Reabrir' : 'Concluir'}
      aria-label={`${done ? 'Reabrir' : 'Concluir'} ideia: ${idea.description}`}
      className={done ? 'conclude-btn done' : 'conclude-btn'}
      onClick={() => toggleComplete(idea)}>
      <span className="conclude-circle">
        {done && <Icon d={ICONS.check} size={15} />}
      </span>
    </button>
    <div className="card-body">
      <div className="card-head">
        <p className="description">{idea.description}</p>
        {/* Editar/Excluir separados do Concluir, no canto superior
            direito, 44×44 cada; Excluir cinza visível, vermelho
            no toque/foco (iPhone não tem hover). */}
        <div className="card-top-actions">
          <button title="Editar" aria-label={`Editar ideia: ${idea.description}`} className="mini-btn"
            onClick={() => startEdit(idea)}>
            <Icon d={ICONS.pencil} size={17} />
          </button>
          <button title="Apagar" aria-label={`Apagar ideia: ${idea.description}`} className="mini-btn danger"
            onClick={(e) => openDeleteSheet(idea, e.currentTarget)}>
            <Icon d={ICONS.trash} size={17} />
          </button>
        </div>
      </div>
      <div className="meta">
        <span className="tag tag-neutral">
          <span className="dot" style={{ background: color }} />
          {cat?.name || 'Sem assunto'}
        </span>
        {done ? (
          <span className="tag" style={{
            background: PRIORITIES[idea.priority].bg,
            color: PRIORITIES[idea.priority].color,
            border: `1px solid ${PRIORITIES[idea.priority].border}`,
          }}>
            <PriorityIcon bars={PRIORITIES[idea.priority].bars} size={12} />
            {PRIORITIES[idea.priority].label}
          </span>
        ) : (
          <button type="button" className="tag priority-btn"
            style={{
              background: PRIORITIES[idea.priority].bg,
              color: PRIORITIES[idea.priority].color,
              border: `1px solid ${PRIORITIES[idea.priority].border}`,
            }}
            disabled={priorityUpdating.has(idea.id)}
            title={`Prioridade ${PRIORITIES[idea.priority].label} — tocar para ${PRIORITIES[nextPriority].label}`}
            aria-label={`Mudar prioridade de ${PRIORITIES[idea.priority].label} para ${PRIORITIES[nextPriority].label}: ${idea.description}`}
            onClick={() => cyclePriority(idea)}>
            <PriorityIcon bars={PRIORITIES[idea.priority].bars} size={12} />
            {PRIORITIES[idea.priority].label}
          </button>
        )}
        <span className="tag tag-neutral">{STATUSES[idea.status].label}</span>
        {idea.due_date && (
          <span className="meta-text">
            {fmtDate(idea.due_date)}
          </span>
        )}
        {idea.due_date && !done && (() => {
          const rel = relativeDueLabel(idea.due_date);
          return rel ? (
            <span className={`relative-due${rel.overdue ? ' overdue' : ''}`}>
              {rel.text}
            </span>
          ) : null;
        })()}
        {idea.due_date && idea.due_date_suggested && !done && (
          <button type="button" className="suggested-badge"
            title="Confirmar esta data"
            aria-label={`Confirmar data sugerida ${fmtDate(idea.due_date)}: ${idea.description}`}
            onClick={() => confirmSuggestedDate(idea)}>
            <Icon d={ICONS.check} size={11} />
            data sugerida · confirmar
          </button>
        )}
        {!done && idea.due_date && idea.due_date <= todayISO() && (
          <button type="button" className="postpone-btn"
            title="Adiar para amanhã"
            aria-label={`Adiar para amanhã: ${idea.description}`}
            onClick={() => postponeIdea(idea)}>
            <Icon d={ICONS.clock} size={11} />
            adiar para amanhã
          </button>
        )}
        {peopleLabel && (
          <span className="people-chip" title={(idea.people || []).join(', ')}>
            {peopleLabel}
          </span>
        )}
        {(() => {
          const badge = alertBadge(idea);
          return badge ? (
            <span className={`alert-badge${badge.sent ? ' sent' : ''}${alertDue(idea) && !badge.sent ? ' due' : ''}`}
              title={badge.sent ? 'Alerta já enviado' : `Alerta em ${badge.text.slice(7)}`}>
              <Icon d={ICONS.bell} size={11} /> {badge.text}
            </span>
          ) : null;
        })()}
        {done && (
          <button type="button" className="reopen-btn"
            title="Reabrir"
            aria-label={`Reabrir ideia: ${idea.description}`}
            onClick={() => toggleComplete(idea)}>
            <Icon d={ICONS.reopen} size={11} />
            reabrir
          </button>
        )}
        {done && idea.completed_at && (
          <span className="meta-text">fim {fmtDate(idea.completed_at)}</span>
        )}
      </div>
    </div>
  </article>
);
  };

  return (
    <div className="page">
      <header className="hero">
        <div className="hero-top">
          <span className="hero-date">{headerDate}</span>
          <span className="hero-top-right">
            <span className="by-justin">By Justin</span>
            <button type="button" className="logout" title="Sair" aria-label="Sair"
              onClick={() => supabase.auth.signOut()}>Sair</button>
          </span>
        </div>
        <h1>Agenda de Ideias</h1>
        <div className="counters">
          <span><strong>{counters.open}</strong> em aberto</span>
          {counters.critical > 0 && (
            <span className="counter-critical">
              <strong>{counters.critical}</strong> críticas
            </span>
          )}
          {counters.next7 > 0 && (
            <span><strong>{counters.next7}</strong> em 7 dias</span>
          )}
          <span className="counter-muted">
            <strong>{counters.done}</strong> concluídas
          </span>
          {counters.dueSoon > 0 && (
            <button type="button"
              className={dueSoonOnly ? 'due-soon-badge active' : 'due-soon-badge'}
              aria-pressed={dueSoonOnly}
              aria-label={dueSoonOnly
                ? 'Limpar filtro de hoje e atrasadas'
                : `Filtrar ${counters.dueSoon} ideia(s) de hoje ou atrasadas`}
              onClick={() => setDueSoonOnly((v) => !v)}>
              hoje/atrasadas: <strong>{counters.dueSoon}</strong>
            </button>
          )}
        </div>
      </header>

      {formOpen && (
        <section className="panel">
        {/* Durante a gravação o formulário inteiro trava (abas, fechar,
            campos e botões), para o toque duplicado não duplicar a ideia
            nem uma edição no meio do caminho ser apagada na confirmação. */}
        <fieldset className="form-lock" disabled={saving}>
          <div className="panel-head">
            <div className="tabs">
              <button type="button" className={tab === 'texto' ? 'tab active' : 'tab'}
                title="Falar / escrever" aria-label="Falar / escrever"
                aria-pressed={tab === 'texto'}
                onClick={() => switchTab('texto')}>
                <Icon d={ICONS.mic} size={15} /><Icon d={ICONS.pencil} size={15} />
              </button>
              <button type="button" className={tab === 'formulario' ? 'tab active' : 'tab'}
                title="Formulário" aria-label="Formulário"
                aria-pressed={tab === 'formulario'}
                onClick={() => switchTab('formulario')}>
                <Icon d={ICONS.list} size={16} />
              </button>
            </div>
            <button type="button" title="Fechar" aria-label="Fechar"
              className="icon-btn choice-btn" onClick={closeForm}>
              <Icon d={ICONS.x} />
            </button>
          </div>
          <div className="action-row top">
            <button className="secondary review-btn" onClick={() => handleReview()}
              disabled={saving}>
              {saving ? 'Salvando…' : 'Revisar'}
            </button>
            <button className="primary save" onClick={handleSaveTop} disabled={saving}>
              {saving ? 'Salvando…'
                : saveFailed ? 'Tentar de novo'
                  : editingId ? 'Salvar alterações' : 'Salvar ideia'}
            </button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          {notice && <p className="notice">{notice}</p>}
          {pastDateDraft && (
            <div className="past-date-prompt" role="alert">
              <span>Essa data já passou ({fmtDate(pastDateDraft.dueDate)}), manter?</span>
              <button type="button" className="secondary" disabled={saving}
                onClick={() => handleSave(pastDateDraft,
                  { skipPastDateCheck: true, pastChoice: 'manter' })}>
                {saving && lastSaveAttemptRef.current?.opts?.pastChoice === 'manter'
                  ? 'Salvando…'
                  : saveFailed && lastSaveAttemptRef.current?.opts?.pastChoice === 'manter'
                    ? 'Tentar de novo' : 'Manter data'}
              </button>
              <button type="button" className="secondary" disabled={saving}
                onClick={() => handleSave(
                  { ...pastDateDraft, dueDate: todayISO(), dueDateSuggested: false },
                  { skipPastDateCheck: true, pastChoice: 'hoje' },
                )}>
                {saving && lastSaveAttemptRef.current?.opts?.pastChoice === 'hoje'
                  ? 'Salvando…'
                  : saveFailed && lastSaveAttemptRef.current?.opts?.pastChoice === 'hoje'
                    ? 'Tentar de novo' : 'Mudar para hoje'}
              </button>
            </div>
          )}
          {tab === 'texto' && (
            <>
              {/* Assuntos antes do campo de ditar: no iPhone o teclado
                  aberto escondia os chips abaixo da dobra. */}
              <div className="fields subject-first">{subjectField}</div>
              <div className={freeText.trim() ? 'free-text-wrap has-text' : 'free-text-wrap'}>
                <span className="mic-bg" aria-hidden="true">
                  <Icon d={ICONS.mic} size={110} />
                </span>
                <textarea ref={freeTextRef} className="free-text" rows={6} value={freeText} readOnly={listening}
                  aria-label="Dite ou escreva a ideia, começando pelo assunto"
                  placeholder="Assunto · dite ou escreva a ideia"
                  onChange={(e) => {
                    setFreeText(e.target.value);
                    micLastTextRef.current = e.target.value;
                    clearSaveFailure();
                    setPastDateDraft(null);
                  }} />
                <button type="button"
                  className={listening ? 'mic-btn listening' : 'mic-btn'}
                  title={listening ? 'Parar gravação' : 'Gravar pelo microfone'}
                  aria-label={listening
                    ? 'Ouvindo. Toque para parar a gravação'
                    : 'Gravar ideia pelo microfone'}
                  aria-pressed={listening}
                  onClick={toggleListening}>
                  <Icon d={ICONS.mic} size={20} />
                </button>
              </div>
              <p className="mic-status" role="status" aria-live="polite">
                {listening
                  ? 'Ouvindo… dite a ideia e diga "pronto" para revisar.'
                  : micNotice}
              </p>
              {!listening && micNotice && (
                <button type="button" className="link mic-fallback"
                  onClick={() => freeTextRef.current?.focus()}>
                  Ditar pelo microfone do teclado
                </button>
              )}
            </>
          )}
          {renderDraftFields(tab !== 'texto')}
        </fieldset>
        </section>
      )}

      {!formOpen && error && <p className="error">{error}</p>}
      {!formOpen && notice && <p className="notice">{notice}</p>}
      {loadFailed && (
        <div className="load-error" role="alert">
          <span>Não consegui carregar os assuntos e as ideias.</span>
          <button type="button" className="secondary" onClick={loadData}>
            Tentar de novo
          </button>
        </div>
      )}

      {!formOpen && (
      <>
      <section className="toolbar">
        <div className="search-row">
          <input className="search" type="search" placeholder="Buscar ideia, assunto, pessoa..."
            aria-label="Buscar ideia, assunto ou pessoa"
            value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="controls-row">
          <div className="control-group">
            <span className="control-label">Status</span>
            <div className="btn-row segmented">
              {[['aberto', 'Em aberto', ICONS.clock],
                ['concluidas', 'Concluídas', ICONS.check],
                ['todas', 'Todas', ICONS.list]]
                .map(([value, label, icon]) => (
                  <button key={value} type="button" title={label}
                    aria-label={`Status: ${label}`}
                    aria-pressed={statusFilter === value}
                    className={statusFilter === value ? 'icon-btn status-filter-btn active' : 'icon-btn status-filter-btn'}
                    onClick={() => setStatusFilter(value)}>
                    <Icon d={icon} />
                  </button>
                ))}
            </div>
          </div>
          <div className="control-group right">
            <label className="control-label" htmlFor="ordem-lista">Ordem</label>
            <select id="ordem-lista" className="order-select" value={groupBy}
              aria-label="Ordenar e agrupar a lista"
              onChange={(e) => setGroupBy(e.target.value)}>
              <option value="prioridade">Ordem: Prioridade</option>
              <option value="assunto">Ordem: Assunto</option>
              <option value="data">Ordem: Data</option>
              <option value="status">Ordem: Status</option>
            </select>
          </div>
        </div>
        <div className="subjects-row">
          <span className="control-label">Assunto</span>
          <button aria-pressed={categoryFilter === null}
            className={categoryFilter === null ? 'chip-btn subject-chip active' : 'chip-btn subject-chip'}
            onClick={() => setCategoryFilter(null)}>Todos</button>
          {loading && categories.length === 0 && (
            <span className="subjects-empty">Carregando assuntos…</span>
          )}
          {!loading && !loadFailed && categories.length === 0 && (
            <span className="subjects-empty">Nenhum assunto ainda</span>
          )}
          {categories.map((c) => {
            const openCount = ideas.filter(
              (i) => i.category_id === c.id && i.status !== 'concluida',
            ).length;
            const selected = categoryFilter === c.id;
            return (
              <button key={c.id} aria-pressed={selected}
                aria-label={`Filtrar assunto ${c.name}, ${openCount} em aberto`}
                className={`chip-btn subject-chip${selected ? ' active' : ''}${openCount === 0 ? ' zero' : ''}`}
                onClick={() => setCategoryFilter(selected ? null : c.id)}>
                <span className="dot" style={{ background: categoryColor(c, categories) }} />
                {c.name} ({openCount})
              </button>
            );
          })}
          <button type="button" aria-label="Novo assunto"
            className="chip-btn subject-chip new-subject-btn"
            onClick={openNewSubject}>
            <Icon d={ICONS.plus} size={15} /> Novo assunto
          </button>
        </div>
      </section>

      <section className="subjects-section" aria-label="Assuntos">
        <button type="button" className="subjects-toggle"
          aria-expanded={showSubjects}
          aria-label={showSubjects
            ? 'Recolher assuntos'
            : 'Assuntos: consultar e cadastrar'}
          onClick={() => setShowSubjects((v) => !v)}>
          <span className="subjects-toggle-label">
            Assuntos
            <span className="subjects-toggle-hint">
              {categories.length}{' '}
              {categories.length === 1 ? 'assunto' : 'assuntos'} · consultar
              e cadastrar
            </span>
          </span>
          <span className={showSubjects
            ? 'done-chevron open' : 'done-chevron'}>
            <Icon d={ICONS.chevronDown} size={17} />
          </span>
        </button>
        {showSubjects && (
          <div className="subjects-card">
            <form className="new-subject-form"
              onSubmit={(e) => {
                e.preventDefault();
                createSubject(newSubjectName);
              }}>
              <input ref={newSubjectRef} value={newSubjectName}
                maxLength={80} placeholder="Novo assunto"
                aria-label="Nome do novo assunto"
                onChange={(e) => setNewSubjectName(e.target.value)} />
              <button type="submit" className="primary create-subject-btn"
                disabled={subjectBusy}>
                <Icon d={ICONS.plus} size={14} /> Criar
              </button>
            </form>
            {categories.length === 0 ? (
              <div className="subject-row subjects-suggested">
                {SUGGESTED_SUBJECTS.map((name, index) => (
                  <button key={name} type="button"
                    className="chip-btn subject-chip"
                    disabled={subjectBusy}
                    onClick={() => createSubject(name)}>
                    <span className="dot"
                      style={{ background: PALETTE[index % PALETTE.length] }} />
                    + {name}
                  </button>
                ))}
              </div>
            ) : (
              <ul className="subjects-list">
                {categories.map((c) => {
                  const openCount = ideas.filter(
                    (i) => i.category_id === c.id && i.status !== 'concluida',
                  ).length;
                  const totalCount = ideas.filter(
                    (i) => i.category_id === c.id,
                  ).length;
                  if (renamingSubjectId === c.id) {
                    return (
                      <li key={c.id} className="subject-item">
                        <input value={renameSubjectName} maxLength={80}
                          aria-label={`Novo nome para ${c.name}`}
                          onChange={(e) => setRenameSubjectName(e.target.value)} />
                        <button type="button" className="secondary"
                          disabled={subjectBusy}
                          onClick={() => renameSubject(c)}>Salvar</button>
                        <button type="button" className="secondary"
                          onClick={() => setRenamingSubjectId(null)}>
                          Cancelar
                        </button>
                      </li>
                    );
                  }
                  return (
                    <li key={c.id} className="subject-item">
                      <span className="dot subject-dot"
                        style={{ background: categoryColor(c, categories) }} />
                      <span className="subject-item-text">
                        <span className="subject-item-name">{c.name}</span>
                        <span className="subject-item-counts">
                          {openCount} em aberto · {totalCount} no total
                        </span>
                      </span>
                      {confirmDeleteSubjectId === c.id ? (
                        <>
                          <span className="subject-confirm">Apagar?</span>
                          <button type="button"
                            className="secondary danger-btn"
                            disabled={subjectBusy}
                            onClick={() => deleteSubject(c)}>Apagar</button>
                          <button type="button" className="secondary"
                            onClick={() => setConfirmDeleteSubjectId(null)}>
                            Cancelar
                          </button>
                        </>
                      ) : (
                        <>
                          <button type="button" className="mini-btn"
                            title="Renomear"
                            aria-label={`Renomear assunto ${c.name}`}
                            onClick={() => {
                              setRenameSubjectName(c.name);
                              setRenamingSubjectId(c.id);
                            }}>
                            <Icon d={ICONS.pencil} size={13} />
                          </button>
                          <button type="button" className="mini-btn danger"
                            title="Apagar" disabled={totalCount > 0}
                            aria-label={`Apagar assunto ${c.name}`}
                            onClick={() => setConfirmDeleteSubjectId(c.id)}>
                            <Icon d={ICONS.trash} size={13} />
                          </button>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </section>

      <h2 className="list-title">
        Ideias <span className="list-count">({visibleIdeas.length})</span>
      </h2>
      {loading ? <p>Carregando ideias...</p> : sections.length === 0 ? (
        <p className="empty">Nenhuma ideia aqui ainda.</p>
      ) : sections.map((section) => (
        <section key={section.title} className="group">
          <h2>{section.title}</h2>
          {section.items.map(renderIdea)}
        </section>
      ))}
      {completedVisible.length > 0 && (
        <section className="group done-group">
          <button type="button" className="done-toggle"
            aria-expanded={doneOpen || Boolean(search.trim())}
            onClick={() => setDoneOpen((v) => !v)}>
            <span>Concluídas ({completedVisible.length}){completedVisible[0]?.completed_at
              ? ` · ${lastCompletionLabel(completedVisible[0].completed_at)}` : ''}</span>
            <span className={(doneOpen || search.trim()) ? 'done-chevron open' : 'done-chevron'}>
              <Icon d={ICONS.chevronDown} size={15} />
            </span>
          </button>
          {(doneOpen || search.trim()) && completedVisible.map(renderIdea)}
        </section>
      )}
      </>
      )}

      {!formOpen && (
        <nav className="bottom-bar" aria-label="Ação principal">
          <div className="bottom-bar-inner">
            <button type="button" className="new-idea-btn" onClick={openNew}>
              <Icon d={ICONS.plus} size={18} /> Nova ideia
            </button>
          </div>
        </nav>
      )}

      {deleteTarget && (
        <div className="sheet-overlay" onClick={closeDeleteSheet}>
          <div className="action-sheet" role="alertdialog" aria-modal="true"
            aria-label="Confirmar exclusão da ideia"
            aria-describedby="delete-sheet-title"
            onClick={(e) => e.stopPropagation()}>
            <div className="sheet-card">
              <p className="sheet-title" id="delete-sheet-title">
                Apagar ideia de {catById[deleteTarget.category_id]?.name || 'Sem assunto'}?
              </p>
              <p className="sheet-desc">
                {deleteTarget.description.length > 90
                  ? `${deleteTarget.description.slice(0, 90)}…`
                  : deleteTarget.description}
              </p>
              <button type="button" className="sheet-btn destructive"
                onClick={confirmDelete}>
                Apagar
              </button>
            </div>
            <button type="button" className="sheet-btn sheet-cancel"
              ref={deleteCancelRef} onClick={closeDeleteSheet}>
              Cancelar
            </button>
          </div>
        </div>
      )}

      {undo && (
        <div className="undo-toast" role="status">
          <p className="undo-text">
            <strong>{undo.kind === 'concluida' ? 'Concluída.'
              : undo.kind === 'reaberta' ? 'Reaberta.'
                : undo.kind === 'adiada' ? 'Adiado para amanhã.'
                  : undo.kind === 'prioridade'
                    ? `Prioridade: ${PRIORITIES[undo.nextPriority].label.toLowerCase()}`
                    : 'Ideia apagada.'}</strong>{' '}
            <span>{undo.idea.description}</span>
          </p>
          <button type="button" className="undo-btn" onClick={handleUndo}>
            Desfazer
          </button>
          <button type="button" className="undo-close" title="Fechar"
            aria-label="Fechar aviso" onClick={dismissUndo}>
            <Icon d={ICONS.x} size={14} />
          </button>
          <span key={undo.shownAt} className="undo-progress" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}
