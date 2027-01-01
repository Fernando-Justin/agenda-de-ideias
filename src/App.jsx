import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, supabaseConfigured } from './supabaseClient.js';
import { interpretText, normalizeText, suggestedDate } from './lib/interpret.js';
import {
  createVoiceTriggerWatcher, detectTrailingTrigger,
} from './lib/voiceTrigger.js';
import {
  PALETTE, PRIORITIES, PRIORITY_CYCLE, STATUSES, SUGGESTED_SUBJECTS,
  categoryColor,
} from './lib/constants.js';
import {
  addDaysISO, fmtDate, fmtDateShort, todayISO,
} from './lib/dates.js';
import {
  findProbableDuplicate, findSubject, matchesQuickView,
  quickViewCounts, reviewUncertainties, trashDaysLeft, trashItems,
} from './lib/rules.js';
import { describeVoicePatch, parseVoiceCommand } from './lib/voiceCommand.js';
import {
  addLocalTrash, clearDraft, dequeue, enqueue, loadCache, loadContext,
  loadDraft, loadLocalTrash, loadQueue, removeLocalTrash, saveCache,
  saveContext, saveDraft,
} from './lib/storage.js';
import { buildBackup, planImport, validateBackup } from './lib/backup.js';
import { ICONS, Icon, PriorityIcon, STATUS_ICONS } from './components/icons.jsx';
import { IdeaCard } from './components/IdeaCard.jsx';
import { DraftFields } from './components/DraftFields.jsx';
import { DataSection } from './components/DataSection.jsx';
import { useOnlineStatus } from './hooks/useOnlineStatus.js';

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
// Plural de verdade, sem "(s)"/"(ões)" na tela.
const plural = (n, singular, pluralForm) => (n === 1 ? singular : pluralForm);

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
  // Visões rápidas do topo: hoje, atrasadas ou críticas.
  const [quickView, setQuickView] = useState(null);
  const online = useOnlineStatus();
  const [queue, setQueue] = useState(() => loadQueue());
  const [schemaReady, setSchemaReady] = useState(null); // null=conferindo
  const [savedSummary, setSavedSummary] = useState(null);
  const [highlightId, setHighlightId] = useState(null);
  const [duplicatePrompt, setDuplicatePrompt] = useState(null);
  const [conflictPrompt, setConflictPrompt] = useState(null);
  const [doubts, setDoubts] = useState([]);
  const [reviewMode, setReviewMode] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [localTrash, setLocalTrash] = useState(() => loadLocalTrash());
  const [importPlan, setImportPlan] = useState(null);
  const [dataBusy, setDataBusy] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [micPhase, setMicPhase] = useState('idle'); // idle|gravando|quase
  const [micLevel, setMicLevel] = useState(0);
  const [silenceLeft, setSilenceLeft] = useState(null);
  const editingBaseRef = useRef(null); // updated_at ao abrir a edição
  const syncingRef = useRef(false);
  const contextRestoredRef = useRef(false);
  // Aviso de data já passada ao salvar (não bloqueia: manter ou hoje).
  const [pastDateDraft, setPastDateDraft] = useState(null);
  // Concluídas começam recolhidas; um toque expande/recolhe.
  const [doneOpen, setDoneOpen] = useState(false);
  // Clean extremo (01/01/2027): busca, filtros e lixeira/backup só
  // sob demanda; a tela principal é registrar + lista em aberto.
  const [searchOpen, setSearchOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // Campos de revisão recolhidos em "Detalhes ›" na aba voz/texto
  // até Revisar/gatilho abrir preenchidos para conferir.
  const [detailsOpen, setDetailsOpen] = useState(false);
  const searchInputRef = useRef(null);
  const searchToggleRef = useRef(null);
  const filtersToggleRef = useRef(null);
  const newIdeaRef = useRef(null);
  // Abrir pelo microfone da barra inferior: sem foco no campo,
  // para o teclado não subir disputando a sessão de áudio.
  const skipFormFocusRef = useRef(false);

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
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      // Sessão expirada: o rascunho fica guardado localmente e
      // volta depois do re-login (nada se perde).
      if (!s && event === 'SIGNED_OUT') setSessionExpired(true);
      if (s) setSessionExpired(false);
      setSession(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Confere se o schema novo (deleted_at, alert_sent_at) já foi
  // rodado no painel. Sem ele, o app degrada com aviso em português
  // e lixeira local de reserva, sem travar a lista.
  async function probeSchema() {
    try {
      const { error: err } = await supabase.from('ideas')
        .select('id,deleted_at,alert_sent_at').limit(1);
      setSchemaReady(!err);
      return !err;
    } catch {
      setSchemaReady(false);
      return false;
    }
  }

  async function loadData() {
    setLoading(true);
    setLoadFailed(false);
    try {
      const [cats, its] = await Promise.all([
        supabase.from('categories').select('*').order('name'),
        supabase.from('ideas').select('*').order('created_at', { ascending: false }),
      ]);
      if (!cats.error) setCategories(cats.data || []);
      if (!its.error) setIdeas(its.data || []);
      if (cats.error || its.error) setLoadFailed(true);
      if (!cats.error && !its.error && session?.user?.id) {
        saveCache(session.user.id, cats.data || [], its.data || []);
      }
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }
  const loadDataRef = useRef(loadData);
  loadDataRef.current = loadData;

  // Ao abrir o cadastro (nova ideia ou edição), foco direto no campo
  // de digitar/ditar, com cursor no campo ao abrir pelo toque.
  useEffect(() => {
    if (!formOpen) return undefined;
    if (skipFormFocusRef.current || listeningRef.current) {
      skipFormFocusRef.current = false;
      return undefined;
    }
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

  // Ao entrar: cache da última lista na hora, contexto e rascunho
  // restaurados, depois atualização, schema, fila e realtime.
  useEffect(() => {
    if (!session?.user?.id) return undefined;
    const userId = session.user.id;
    const cache = loadCache(userId);
    if (cache) { setCategories(cache.categories); setIdeas(cache.ideas); }
    if (!contextRestoredRef.current) {
      contextRestoredRef.current = true;
      // Abertura fria limpa: busca/filtro/visão NÃO voltam
      // escondendo itens; só a ordem persiste. Rascunho, sempre.
      const ctx = loadContext();
      if (ctx?.groupBy) setGroupBy(ctx.groupBy);
      const saved = loadDraft();
      if (saved) {
        setFreeText(saved.freeText || '');
        setDraft({ ...emptyDraft(), ...saved.draft });
        setTab(saved.tab || 'texto');
        setEditingId(saved.editingId || null);
        setFieldsEdited(Boolean(saved.fieldsEdited));
        setDetailsOpen(Boolean(saved.fieldsEdited));
        setFormOpen(true);
        setNotice('Rascunho recuperado — confira e salve.');
      }
    }
    probeSchema();
    loadDataRef.current();
    // Realtime: outra tela mudou, esta atualiza (se a publicação
    // estiver ativa no Supabase; o schema novo a prepara).
    const channel = supabase.channel(`agenda-${userId}`)
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'ideas', filter: `user_id=eq.${userId}` },
        () => loadDataRef.current())
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'categories', filter: `user_id=eq.${userId}` },
        () => loadDataRef.current())
      .subscribe();
    // Voltar para a aba/app também atualiza.
    const onVisible = () => {
      if (!document.hidden) loadDataRef.current();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      supabase.removeChannel(channel);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id]);

  // Contexto da tela guardado para sessão expirada e reabertura.
  useEffect(() => {
    if (!session) return undefined;
    saveContext({ groupBy });
    return undefined;
  }, [session, groupBy]);

  // Rascunho preservado: ditado e formulário sobrevivem a fechar,
  // sessão expirada e falta de rede. Salvar ou fechar limpa.
  useEffect(() => {
    if (!formOpen) return;
    saveDraft({ freeText, draft, tab, editingId, fieldsEdited });
  }, [formOpen, freeText, draft, tab, editingId, fieldsEdited]);

  async function handleLogin(e) {
    e.preventDefault();
    setError('');
    const { error: err } = await supabase.auth.signInWithPassword({ email, password });
    if (err) setError('Não consegui entrar. Confira e-mail e senha.');
  }

  function isNetworkError(err) {
    return !navigator.onLine
      || /fetch|network|failed to fetch|load failed/i.test(err?.message || '');
  }

  function queueOp(op) {
    const entry = enqueue(op);
    setQueue(loadQueue());
    return entry;
  }

  async function applyQueueOp(op) {
    const { payload } = op;
    if (op.type === 'create-subject') {
      await ensureCategory(payload.name);
    } else if (op.type === 'save-idea') {
      const category = await ensureCategory(payload.categoryName);
      const row = { ...payload.row, user_id: session.user.id, category_id: category.id };
      const query = payload.editingId
        ? supabase.from('ideas').update(row).eq('id', payload.editingId)
        : supabase.from('ideas').insert(row);
      const { error: err } = await query;
      if (err) throw err;
    } else if (op.type === 'update-idea') {
      const { error: err } = await supabase.from('ideas')
        .update(payload.patch).eq('id', payload.id);
      if (err) throw err;
    } else if (op.type === 'trash-idea') {
      const query = schemaReady
        ? supabase.from('ideas')
          .update({ deleted_at: payload.deletedAt }).eq('id', payload.id)
        : supabase.from('ideas').delete().eq('id', payload.id);
      const { error: err } = await query;
      if (err) throw err;
    } else if (op.type === 'restore-idea') {
      if (schemaReady) {
        const { error: err } = await supabase.from('ideas')
          .update({ deleted_at: null }).eq('id', payload.idea.id);
        if (err) throw err;
      } else {
        const idea = payload.idea;
        const { error: err } = await supabase.from('ideas').insert({
          id: idea.id, user_id: session.user.id,
          category_id: idea.category_id, description: idea.description,
          objective: idea.objective, due_date: idea.due_date,
          due_date_suggested: idea.due_date_suggested,
          people: idea.people || [], priority: idea.priority,
          status: idea.status, alert: idea.alert,
          alert_days_before: idea.alert_days_before,
          completed_at: idea.completed_at, created_at: idea.created_at,
        });
        if (err && !/duplicate|already exists/i.test(err.message || '')) throw err;
        removeLocalTrash(idea.id);
        setLocalTrash(loadLocalTrash());
      }
    }
  }

  async function syncQueue() {
    if (!online || !session || syncingRef.current) return;
    const pending = loadQueue();
    if (pending.length === 0) return;
    syncingRef.current = true;
    try {
      for (const op of pending) {
        await applyQueueOp(op);
        dequeue(op.id);
        setQueue(loadQueue());
      }
      setNotice('Tudo sincronizado.');
      await loadDataRef.current();
    } catch {
      // Fica na fila para a próxima volta da rede; nada se perde.
      setQueue(loadQueue());
    } finally {
      syncingRef.current = false;
    }
  }
  const syncQueueRef = useRef(syncQueue);
  syncQueueRef.current = syncQueue;

  useEffect(() => {
    if (online && session && queue.length > 0) syncQueueRef.current();
  }, [online, session, queue.length]);

  // Atualização de um item com fila offline: sem rede, aplica na
  // tela como aguardando sincronizar e grava quando voltar.
  async function mutateIdea(idea, patch) {
    const optimistic = { ...idea, ...patch, pendingSync: !online };
    setIdeas((prev) => prev.map((i) => (i.id === idea.id ? optimistic : i)));
    if (!online) {
      queueOp({ type: 'update-idea', payload: { id: idea.id, patch } });
      return true;
    }
    const { error: err } = await supabase.from('ideas')
      .update(patch).eq('id', idea.id);
    if (err) {
      if (isNetworkError(err)) {
        queueOp({ type: 'update-idea', payload: { id: idea.id, patch } });
        setIdeas((prev) => prev.map(
          (i) => (i.id === idea.id ? { ...optimistic, pendingSync: true } : i),
        ));
        return true;
      }
      setIdeas((prev) => prev.map((i) => (i.id === idea.id ? idea : i)));
      setError('Não consegui gravar. Confira a conexão e tente de novo.');
      return false;
    }
    return true;
  }

  const catById = useMemo(
    () => Object.fromEntries(categories.map((c) => [c.id, c])),
    [categories],
  );

  const liveIdeas = useMemo(() => ideas.filter((i) => !i.deleted_at), [ideas]);
  const counters = useMemo(() => {
    const open = liveIdeas.filter((i) => i.status !== 'concluida');
    const in7 = addDaysISO(todayISO(), 7);
    return {
      open: open.length,
      critical: open.filter((i) => i.priority === 'critica').length,
      next7: open.filter((i) => i.due_date && i.due_date <= in7).length,
      done: liveIdeas.filter((i) => i.status === 'concluida').length,
      ...quickViewCounts(liveIdeas, todayISO()),
    };
  }, [liveIdeas]);

  const visibleIdeas = useMemo(() => {
    const q = normalizeText(search);
    return liveIdeas.filter((i) => {
      if (statusFilter === 'aberto' && i.status === 'concluida') return false;
      if (statusFilter === 'concluidas' && i.status !== 'concluida') return false;
      if (categoryFilter && i.category_id !== categoryFilter) return false;
      if (!matchesQuickView(i, quickView, todayISO())) return false;
      if (q) {
        const hay = normalizeText(
          `${i.description} ${i.objective || ''} ${catById[i.category_id]?.name || ''} ${(i.people || []).join(' ')}`,
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [liveIdeas, search, statusFilter, categoryFilter, quickView, catById]);

  // Concluídas recolhidas no fim ("Concluídas · N"), também no
  // filtro padrão Em aberto; respeitam busca e assunto, somem em
  // visão rápida (que é só de itens em aberto) e no filtro
  // Concluídas, onde já são a própria lista.
  const completedVisible = useMemo(() => {
    if (statusFilter === 'concluidas' || quickView) return [];
    const q = normalizeText(search);
    return liveIdeas
      .filter((i) => i.status === 'concluida')
      .filter((i) => !categoryFilter || i.category_id === categoryFilter)
      .filter((i) => !q || normalizeText(
        `${i.description} ${i.objective || ''} ${catById[i.category_id]?.name || ''} ${(i.people || []).join(' ')}`,
      ).includes(q))
      .sort((a, b) => (b.completed_at || '').localeCompare(a.completed_at || ''));
  }, [liveIdeas, statusFilter, quickView, categoryFilter, search, catById]);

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
    // Revisar/gatilho abre os Detalhes preenchidos para conferir.
    setDetailsOpen(true);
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
    // Correção por voz na revisão: comando curto ajusta o campo e
    // não grava ("prioridade crítica", "muda a data para sexta").
    if (reviewMode && override !== null && !editingId) {
      const patch = parseVoiceCommand(override, categories);
      if (patch) {
        setDraft((prev) => ({ ...prev, ...patch }));
        setFieldsEdited(true);
        setNotice(`Ajustado: ${describeVoicePatch(patch)}. Confira e salve.`);
        setFreeText('');
        return;
      }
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
    setDoubts(reviewUncertainties(next, categories, {
      truncated: fromFreeText && looksTruncated(currentFreeText),
    }));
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
      setReviewMode(true);
      setNotice('Confira e salve. Corrigir falando: "prioridade crítica", "muda a data para sexta".');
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
    setMicPhase('idle');
    setMicLevel(0);
    setSilenceLeft(null);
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

  const silenceDeadlineRef = useRef(null);
  function armSilenceTimer(ms = 6000) {
    clearSilenceTimer();
    silenceDeadlineRef.current = { at: Date.now() + ms, total: ms };
    silenceTimerRef.current = setTimeout(handleSilenceTimeout, ms);
  }
  // Anel de contagem do silêncio ao redor do microfone.
  useEffect(() => {
    if (!listening) return undefined;
    const tick = () => {
      const d = silenceDeadlineRef.current;
      if (!d) { setSilenceLeft(null); return; }
      setSilenceLeft(Math.max(0, Math.min(1, (d.at - Date.now()) / d.total)));
    };
    tick();
    const id = setInterval(tick, 120);
    return () => clearInterval(id);
  }, [listening]);

  // baseText: texto já no campo ao iniciar. A barra inferior passa
  // '' porque abre o cadastro e já ouve no mesmo toque (síncrono,
  // para o iOS aceitar o reconhecimento a partir do gesto).
  function startListening(baseText) {
    if (savingRef.current || listeningRef.current) return;
    const base = baseText !== undefined ? baseText : freeText;
    const SpeechRecognition = window.SpeechRecognition
      || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setMicNotice('Este navegador não reconhece fala no app. '
        + 'Toque no campo e dite pelo microfone do teclado.');
      return;
    }
    micBaseTextRef.current = base.trim();
    micFinalTextRef.current = '';
    micInterimRef.current = '';
    micLastTextRef.current = base;
    micStopReasonRef.current = null;
    micHeardRef.current = false;
    micRestartRef.current = 0;
    micAudioStartedRef.current = false;
    voiceTriggerWatcher().cancel();
    const generation = micGenerationRef.current + 1;
    micGenerationRef.current = generation;
    listeningRef.current = true;
    setListening(true);
    setMicPhase('gravando');
    setMicLevel(0);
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
        const hit = voiceTriggerWatcher().observe(full);
        setMicPhase(hit ? 'quase' : 'gravando');
        setMicLevel(Math.min(5, 1 + Math.floor(interim.length / 6)
          + (event.results[event.resultIndex]?.[0]?.confidence > 0.8 ? 1 : 0)));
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
    setDetailsOpen(false);
    setReviewMode(false);
    setDoubts([]);
    setError('');
    setNotice('');
    setPastDateDraft(null);
    clearSaveFailure();
    setFormOpen(true);
  }

  // Microfone da barra inferior: 1 toque abre a captura já ouvindo,
  // sem levantar o teclado. Se o reconhecimento não existir/falhar
  // ao iniciar, startListening avisa junto ao mic e o fallback do
  // teclado fica — nunca morte silenciosa.
  function openNewVoice() {
    openNew();
    skipFormFocusRef.current = true;
    startListening('');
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
      if (!online) queueOp({ type: 'create-subject', payload: { name } });
      setNewSubjectName('');
      setNotice(online
        ? `Assunto "${created.name}" criado.`
        : `Assunto "${created.name}" guardado na fila offline.`);
    } catch (err) {
      if (isNetworkError(err)) {
        queueOp({ type: 'create-subject', payload: { name } });
        setNotice('Sem rede: assunto guardado na fila offline.');
      } else setError('Não consegui criar o assunto.');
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
      setError(online ? 'Não consegui renomear o assunto.' : 'Sem rede: renomear precisa de conexão.');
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
      setError(online ? 'Não consegui apagar o assunto.' : 'Sem rede: apagar assunto precisa de conexão.');
    } finally {
      setSubjectBusy(false);
    }
  }

  function closeForm() {
    if (listeningRef.current) stopListening('descartar');
    clearDraft();
    setDoubts([]);
    setReviewMode(false);
    setDuplicatePrompt(null);
    setConflictPrompt(null);
    setMicNotice('');
    setFormOpen(false);
    setEditingId(null);
    setFreeText('');
    setDraft(emptyDraft());
    setFieldsEdited(false);
    setShowNewSubject(false);
    setDetailsOpen(false);
    setPastDateDraft(null);
    clearSaveFailure();
    setError('');
    // Foco de volta ao "+ Nova ideia" ao fechar o formulário.
    requestAnimationFrame(() => newIdeaRef.current?.focus());
  }

  async function ensureCategory(name) {
    const existing = findSubject(categories, name);
    if (existing && !String(existing.id).startsWith('local-')) return existing;
    if (!online) {
      // Assunto novo sem rede: entra local e a fila cria no banco
      // junto com a ideia (save-idea carrega o nome do assunto).
      const temp = existing || {
        id: `local-${normalizeText(name)}`, name: name.trim(),
        color: PALETTE[categories.length % PALETTE.length], pendingSync: true,
      };
      if (!existing) setCategories((prev) => [...prev, temp]);
      return temp;
    }
    const color = PALETTE[categories.length % PALETTE.length];
    const { data, error: err } = await supabase
      .from('categories')
      .insert({ user_id: session.user.id, name: name.trim(), color })
      .select()
      .single();
    if (err) {
      // Corrida ou assunto já existente sem acento/caixa: relê e casa.
      const { data: rows } = await supabase.from('categories').select('*');
      const found = findSubject(rows || [], name);
      if (found) {
        setCategories((rows || []).sort((a, b) => a.name.localeCompare(b.name)));
        return found;
      }
      throw err;
    }
    setCategories((prev) => [...prev.filter((c) => c.id !== `local-${normalizeText(name)}`), data]
      .sort((a, b) => a.name.localeCompare(b.name)));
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
        setDetailsOpen(true);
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

  function finishSave(current, attemptEditingId, savedId, queued) {
    clearSaveFailure();
    clearDraft();
    setPastDateDraft(null);
    setDuplicatePrompt(null);
    setConflictPrompt(null);
    setDoubts([]);
    setReviewMode(false);
    setSavedSummary({
      id: savedId,
      categoryName: current.categoryName.trim(),
      description: current.description.trim(),
      dueDate: current.dueDate || null,
      priority: current.priority,
      status: attemptEditingId ? current.status : current.status,
      queued,
    });
    // Sem confirmação duplicada: só a faixa "Salvo: …" + Ver.
    setNotice('');
    setDraft(emptyDraft());
    setFreeText('');
    setEditingId(null);
    editingBaseRef.current = null;
    setFieldsEdited(false);
    setShowNewSubject(false);
    setDetailsOpen(false);
    setFormOpen(false);
  }

  async function handleSave(draftOverride, opts = {}) {
    if (savingRef.current) return;
    const current = draftOverride || draft;
    const attemptEditingId = 'editingId' in opts ? opts.editingId : editingId;
    const attemptTab = opts.tab || tab;
    if (!current.categoryName.trim() || !current.description.trim()) {
      setDetailsOpen(true);
      setError('Falta assunto ou descritivo. Confira nos Detalhes e salve.');
      return;
    }
    const effectiveStatus = attemptEditingId ? current.status
      : (attemptTab === 'formulario' ? 'pendente' : current.status);
    if (!opts.skipPastDateCheck && current.dueDate
      && current.dueDate < todayISO() && effectiveStatus !== 'concluida') {
      setDraft(current);
      setDetailsOpen(true);
      setPastDateDraft(current);
      clearSaveFailure();
      setError('');
      return;
    }
    // Duplicado provável: pergunta antes de gravar outra igual.
    if (!opts.skipDuplicateCheck) {
      const duplicate = findProbableDuplicate(
        current, liveIdeas, categories, attemptEditingId,
      );
      if (duplicate) {
        setDraft(current);
        setDuplicatePrompt({ draft: current, duplicate, opts });
        setError('');
        setNotice('Já existe uma ideia parecida neste assunto.');
        return;
      }
    }
    savingRef.current = true;
    setSaving(true);
    setSaveFailed(false);
    setError('');
    lastSaveAttemptRef.current = {
      draft: current,
      opts: {
        ...opts, skipPastDateCheck: true, skipDuplicateCheck: true,
        editingId: attemptEditingId, tab: attemptTab,
      },
    };
    const previous = attemptEditingId
      ? ideas.find((i) => i.id === attemptEditingId) : null;
    const row = {
      description: current.description.trim(),
      objective: current.objective.trim().slice(0, 80) || null,
      due_date: current.dueDate || null,
      due_date_suggested: Boolean(current.dueDateSuggested && current.dueDate),
      people: current.people.split(',').map((x) => x.trim()).filter(Boolean),
      priority: current.priority,
      status: effectiveStatus,
      alert: current.alert,
      alert_days_before: Number(current.alertDaysBefore) || 0,
    };
    if (row.status === 'concluida'
      && (!previous || previous.status !== 'concluida' || !previous.completed_at)) {
      row.completed_at = new Date().toISOString();
    } else if (row.status !== 'concluida' && previous?.status === 'concluida') {
      row.completed_at = null;
    }
    // Mudou data/alerta: o alerta pedido volta a poder avisar.
    if (schemaReady && previous
      && (previous.due_date !== row.due_date || previous.alert !== row.alert)) {
      row.alert_sent_at = null;
    }
    let saved = false;
    try {
      if (!online) throw Object.assign(new Error('offline'), { offline: true });
      const category = await ensureCategory(current.categoryName);
      const payload = {
        ...row, user_id: session.user.id, category_id: category.id,
      };
      if (attemptEditingId) {
        let query = supabase.from('ideas').update(payload)
          .eq('id', attemptEditingId);
        // Conflito: só grava se ninguém mexeu desde que abriu a edição.
        if (editingBaseRef.current && !opts.forceOverwrite) {
          query = query.eq('updated_at', editingBaseRef.current);
        }
        const { data, error: err } = await query.select();
        if (err) throw err;
        if (!data || data.length === 0) {
          setConflictPrompt({ draft: current, opts });
          setError('Esta ideia foi alterada em outra tela. Recarregue para ver a versão atual ou grave por cima.');
          return;
        }
        finishSave(current, attemptEditingId, attemptEditingId, false);
      } else {
        const { data, error: err } = await supabase.from('ideas')
          .insert(payload).select().single();
        if (err) throw err;
        finishSave(current, null, data.id, false);
      }
      saved = true;
    } catch (err) {
      if (err.offline || isNetworkError(err)) {
        // Fila offline: guarda a operação e mostra o item na lista
        // como aguardando sincronizar. Nada se perde sem rede.
        queueOp({
          type: 'save-idea',
          payload: {
            categoryName: current.categoryName.trim(),
            editingId: attemptEditingId,
            row,
          },
        });
        const tempId = attemptEditingId || `local-${Date.now()}`;
        const category = findSubject(categories, current.categoryName);
        const optimistic = {
          id: tempId,
          category_id: category?.id || `local-${normalizeText(current.categoryName)}`,
          ...row,
          created_at: previous?.created_at || new Date().toISOString(),
          updated_at: new Date().toISOString(),
          pendingSync: true,
        };
        setIdeas((prev) => (attemptEditingId
          ? prev.map((i) => (i.id === tempId ? optimistic : i))
          : [optimistic, ...prev]));
        finishSave(current, attemptEditingId, tempId, true);
        saved = false;
      } else {
        setSaveFailed(true);
        setError('Não consegui salvar. Toque em Tentar de novo — '
          + 'o texto, a data e os demais campos ficaram como estavam.');
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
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
    const ok = await mutateIdea(idea, {
      status: done ? 'pendente' : 'concluida',
      completed_at: done ? null : new Date().toISOString(),
    });
    if (!ok) return;
    showUndo(done
      ? { kind: 'reaberta', idea, prevCompletedAt: idea.completed_at }
      : { kind: 'concluida', idea, prevStatus: idea.status });
    if (online) await loadData();
  }

  async function confirmSuggestedDate(idea) {
    const ok = await mutateIdea(idea, { due_date_suggested: false });
    if (!ok) return;
    setNotice(`Data confirmada · ${fmtDate(idea.due_date)}.`);
    if (online) await loadData();
  }

  async function postponeIdea(idea) {
    const tomorrow = addDaysISO(todayISO(), 1);
    const patch = { due_date: tomorrow, due_date_suggested: false };
    if (schemaReady) patch.alert_sent_at = null;
    const ok = await mutateIdea(idea, patch);
    if (!ok) return;
    showUndo({
      kind: 'adiada', idea,
      prevDueDate: idea.due_date,
      prevSuggested: idea.due_date_suggested,
    });
    if (online) await loadData();
  }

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
      const ok = await mutateIdea(idea, { priority: nextPriority });
      if (ok) {
        showUndo({
          kind: 'prioridade',
          idea: { ...idea, priority: nextPriority },
          prevPriority,
          nextPriority,
        });
      }
    } finally {
      priorityUpdatingRef.current.delete(idea.id);
      setPriorityUpdating(new Set(priorityUpdatingRef.current));
    }
  }

  async function handleUndo() {
    if (!undo) return;
    const state = undo;
    let ok = true;
    if (state.kind === 'concluida') {
      ok = await mutateIdea(state.idea, {
        status: state.prevStatus, completed_at: null,
      });
    } else if (state.kind === 'reaberta') {
      ok = await mutateIdea(state.idea, {
        status: 'concluida', completed_at: state.prevCompletedAt,
      });
    } else if (state.kind === 'adiada') {
      ok = await mutateIdea(state.idea, {
        due_date: state.prevDueDate,
        due_date_suggested: state.prevSuggested,
      });
    } else if (state.kind === 'prioridade') {
      ok = await mutateIdea(state.idea, { priority: state.prevPriority });
    } else {
      ok = await restoreIdea(state.idea);
    }
    if (!ok) {
      showUndo(state);
      setError('Não consegui desfazer. Toque em Desfazer de novo.');
      return;
    }
    dismissUndo();
    setNotice(state.kind === 'concluida' ? 'Conclusão desfeita.'
      : state.kind === 'reaberta' ? 'Reabertura desfeita.'
        : state.kind === 'adiada' ? 'Adiamento desfeito.'
          : state.kind === 'prioridade'
            ? `Prioridade: ${PRIORITIES[state.prevPriority].label.toLowerCase()}.`
            : 'Ideia restaurada.');
    if (online) await loadData();
  }

  // Lixeira de 30 dias: apagar marca deleted_at (ou guarda local
  // enquanto o schema novo não rodou) e dá para restaurar.
  async function trashIdea(idea) {
    const deletedAt = new Date().toISOString();
    setIdeas((prev) => prev.map(
      (i) => (i.id === idea.id ? { ...i, deleted_at: deletedAt } : i),
    ));
    if (!online) {
      queueOp({ type: 'trash-idea', payload: { id: idea.id, deletedAt } });
      return true;
    }
    if (schemaReady) {
      const { error: err } = await supabase.from('ideas')
        .update({ deleted_at: deletedAt }).eq('id', idea.id);
      if (!err) return true;
      if (isNetworkError(err)) {
        queueOp({ type: 'trash-idea', payload: { id: idea.id, deletedAt } });
        return true;
      }
      setError('Não consegui apagar. Tente de novo.');
      return false;
    }
    // Schema antigo: apaga no banco e guarda cópia local por 30 dias.
    const { error: err } = await supabase.from('ideas')
      .delete().eq('id', idea.id);
    if (err) {
      if (isNetworkError(err)) {
        queueOp({ type: 'trash-idea', payload: { id: idea.id, deletedAt } });
        return true;
      }
      setError('Não consegui apagar. Tente de novo.');
      return false;
    }
    setLocalTrash(addLocalTrash({ ...idea, deleted_at: deletedAt }));
    setIdeas((prev) => prev.filter((i) => i.id !== idea.id));
    return true;
  }

  async function restoreIdea(idea) {
    setIdeas((prev) => {
      const exists = prev.some((i) => i.id === idea.id);
      const restored = { ...idea, deleted_at: null };
      return exists
        ? prev.map((i) => (i.id === idea.id ? restored : i))
        : [restored, ...prev];
    });
    if (!online) {
      queueOp({ type: 'restore-idea', payload: { idea } });
      return true;
    }
    try {
      await applyQueueOp({ type: 'restore-idea', payload: { idea } });
      return true;
    } catch (err) {
      if (isNetworkError(err)) {
        queueOp({ type: 'restore-idea', payload: { idea } });
        return true;
      }
      setError('Não consegui restaurar. Tente de novo.');
      return false;
    }
  }

  async function deleteForever(idea) {
    if (!online) {
      setError('Sem rede: apagar de vez precisa de conexão.');
      return;
    }
    const { error: err } = await supabase.from('ideas')
      .delete().eq('id', idea.id);
    if (err && schemaReady) {
      setError('Não consegui apagar de vez. Tente de novo.');
      return;
    }
    removeLocalTrash(idea.id);
    setLocalTrash(loadLocalTrash());
    setIdeas((prev) => prev.filter((i) => i.id !== idea.id));
    setNotice('Ideia apagada de vez.');
  }

  function startEdit(idea) {
    setEditingId(idea.id);
    editingBaseRef.current = idea.updated_at || null;
    setDoubts([]);
    setReviewMode(false);
    setTab('formulario');
    setDetailsOpen(true);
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
    const ok = await trashIdea(idea);
    if (!ok) return;
    showUndo({ kind: 'apagada', idea });
    if (online && schemaReady) await loadData();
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

  const trash = useMemo(() => {
    const fromDb = trashItems(ideas);
    const ids = new Set(fromDb.map((i) => i.id));
    return [...fromDb, ...localTrash.filter((i) => !ids.has(i.id))];
  }, [ideas, localTrash]);

  function exportBackup() {
    const backup = buildBackup(categories, ideas);
    const blob = new Blob([JSON.stringify(backup, null, 2)],
      { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `agenda-de-ideias-backup-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice(`Backup exportado: ${backup.categories.length} assuntos e ${backup.ideas.length} ideias.`);
  }

  async function handleImportFile(file) {
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const validated = validateBackup(data);
      if (!validated.ok) {
        setError(validated.errors[0] || 'Arquivo inválido.');
        return;
      }
      const plan = planImport(validated, categories, ideas);
      setImportPlan({ ...plan, warnings: validated.errors });
      setError('');
    } catch {
      setError('Não consegui ler esse arquivo. Confira se é o backup JSON da Agenda.');
    }
  }

  async function confirmImport() {
    if (!importPlan || dataBusy) return;
    if (!online) {
      setError('Sem rede: importar precisa de conexão.');
      return;
    }
    setDataBusy(true);
    try {
      let created = 0;
      for (const idea of importPlan.newIdeas) {
        const category = await ensureCategory(idea.categoryName);
        const { error: err } = await supabase.from('ideas').insert({
          user_id: session.user.id,
          category_id: category.id,
          description: idea.description,
          objective: idea.objective,
          due_date: idea.dueDate,
          due_date_suggested: idea.dueDateSuggested,
          people: idea.people,
          priority: idea.priority,
          status: idea.status,
          alert: idea.alert,
          alert_days_before: idea.alertDaysBefore,
          completed_at: idea.completedAt,
        });
        if (err) throw err;
        created += 1;
      }
      setImportPlan(null);
      setNotice(`Importadas ${created} ${plural(created, 'ideia nova', 'ideias novas')}; ${importPlan.skipped} já ${plural(importPlan.skipped, 'existia', 'existiam')}. Nada foi apagado.`);
      await loadData();
    } catch {
      setError('A importação parou no meio. O que entrou ficou; importar de novo não duplica.');
    } finally {
      setDataBusy(false);
    }
  }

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
            <span className="by-justin">By Justin</span>
          </div>
          <h1>Agenda de Ideias</h1>
          {sessionExpired && (
            <p className="notice" role="status">
              Sua sessão expirou. Entre de novo: o rascunho ficou guardado.
            </p>
          )}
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

  const statusLocked = !editingId && tab === 'formulario';
  const shownStatus = statusLocked ? 'pendente' : draft.status;
  const showSubjectInput = showNewSubject || categories.length === 0
    || (Boolean(draft.categoryName.trim()) && !subjectIsKnown(draft.categoryName));

  const subjectField = (
      <div className={`field wide subject-field${doubts.includes('categoryName') ? ' doubt' : ''}`}>
        <span className="field-label">Assunto{doubts.includes('categoryName') && <span className="doubt-tag">conferir</span>}</span>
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

  const renderIdea = (idea) => (
    <IdeaCard key={idea.id} idea={idea} categories={categories}
      hideSubject={groupBy === 'assunto' || Boolean(categoryFilter)}
      catById={catById} priorityUpdating={priorityUpdating}
      highlighted={highlightId === idea.id}
      onToggleComplete={toggleComplete} onEdit={startEdit}
      onDelete={openDeleteSheet} onCyclePriority={cyclePriority}
      onConfirmSuggestedDate={confirmSuggestedDate}
      onPostpone={postponeIdea} />
  );

  const attention = [
    ['atrasadas', counters.atrasadas,
      `${counters.atrasadas} ${plural(counters.atrasadas, 'atrasada', 'atrasadas')}`],
    ['criticas', counters.criticas,
      `${counters.criticas} ${plural(counters.criticas, 'crítica', 'críticas')}`],
    ['hoje', counters.hoje, `${counters.hoje} hoje`],
  ].filter(([, count]) => count > 0);
  const filterActive = Boolean(quickView) || statusFilter !== 'aberto'
    || Boolean(categoryFilter);
  const clearFilters = () => {
    setQuickView(null);
    setStatusFilter('aberto');
    setCategoryFilter(null);
  };

  return (
    <div className="page">
      {!formOpen && (
        <header className="hero hero-slim">
          <h1>Agenda de Ideias</h1>
          <span className="hero-top-right">
            <span className="by-justin">By Justin</span>
            <button type="button" className="logout" title="Sair" aria-label="Sair"
              onClick={() => supabase.auth.signOut()}>Sair</button>
            <button type="button" className="more-btn"
              title="Lixeira e backup"
              aria-label={`Lixeira e backup${trash.length ? `, ${trash.length} na lixeira` : ''}${schemaReady === false ? ', banco desatualizado' : ''}`}
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}>
              <span aria-hidden="true">···</span>
              {schemaReady === false && <span className="more-dot" aria-hidden="true" />}
            </button>
          </span>
        </header>
      )}

      {!formOpen && moreOpen && (
        <DataSection trash={trash} catById={catById}
          schemaReady={schemaReady}
          exportBackup={exportBackup} handleImportFile={handleImportFile}
          importPlan={importPlan} confirmImport={confirmImport}
          setImportPlan={setImportPlan} dataBusy={dataBusy}
          showTrash={showTrash} setShowTrash={setShowTrash}
          restoreIdea={restoreIdea} deleteForever={deleteForever}
          online={online} loadData={loadData} setNotice={setNotice} />
      )}

      {!formOpen && (
        attention.length > 0 ? (
          <p className="attention-line" role="group" aria-label="Precisa de atenção">
            {attention.map(([view, count, label], i) => (
              <span key={view}>
                {i > 0 && <span aria-hidden="true"> · </span>}
                <button type="button"
                  className={quickView === view ? 'attention-btn active' : 'attention-btn'}
                  aria-pressed={quickView === view}
                  aria-label={quickView === view
                    ? `Limpar filtro: ${label}`
                    : `Filtrar: ${label}`}
                  onClick={() => setQuickView(quickView === view ? null : view)}>
                  {label}
                </button>
              </span>
            ))}
          </p>
        ) : (
          <p className="attention-line muted">
            {counters.open === 0 ? 'Nenhuma em aberto'
              : `${counters.open} em aberto`}
          </p>
        )
      )}

      {!online && (
        <div className="offline-banner" role="status">
          Sem rede — fica na fila e sincroniza quando voltar.
        </div>
      )}
      {queue.length > 0 && (
        <div className="queue-banner" role="status">
          <span>
            {queue.length} {plural(queue.length, 'alteração aguardando', 'alterações aguardando')} sincronizar.
          </span>
          <button type="button" className="secondary" disabled={!online}
            onClick={() => syncQueueRef.current()}>
            Sincronizar
          </button>
        </div>
      )}
      {savedSummary && !formOpen && (
        <div className="saved-summary" role="status">
          <span>
            <strong>{savedSummary.queued ? 'Na fila' : 'Salvo'}:</strong>{' '}
            {savedSummary.description}
          </span>
          <button type="button" className="secondary"
            onClick={() => {
              setHighlightId(savedSummary.id);
              setQuickView(null);
              setCategoryFilter(null);
              setSearch('');
              setStatusFilter(savedSummary.status === 'concluida' ? 'todas' : 'aberto');
              requestAnimationFrame(() => document
                .getElementById(`idea-${savedSummary.id}`)
                ?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
            }}>
            Ver
          </button>
          <button type="button" className="mini-btn" title="Fechar"
            aria-label="Fechar confirmação"
            onClick={() => setSavedSummary(null)}>
            <Icon d={ICONS.x} size={14} />
          </button>
        </div>
      )}

      {formOpen && (
        <section className="panel" aria-label={editingId ? 'Editar ideia' : 'Nova ideia'}>
        <h1 className="sr-only">Agenda de Ideias</h1>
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
              {saving ? 'Salvando…' : 'Revisar e gravar'}
            </button>
            <button className="primary save" onClick={handleSaveTop} disabled={saving}>
              {saving ? 'Salvando…'
                : saveFailed ? 'Tentar de novo' : 'Salvar'}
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
          {duplicatePrompt && (
            <div className="past-date-prompt" role="alert">
              <span>
                Já existe: “{duplicatePrompt.duplicate.description}”
                {duplicatePrompt.duplicate.due_date
                  ? ` (${fmtDate(duplicatePrompt.duplicate.due_date)})` : ''}. Salvar outra igual?
              </span>
              <button type="button" className="secondary" disabled={saving}
                onClick={() => {
                  const { draft: d, opts } = duplicatePrompt;
                  setDuplicatePrompt(null);
                  handleSave(d, { ...opts, skipDuplicateCheck: true, skipPastDateCheck: true });
                }}>
                Salvar mesmo assim
              </button>
              <button type="button" className="secondary"
                onClick={() => setDuplicatePrompt(null)}>
                Não salvar
              </button>
            </div>
          )}
          {conflictPrompt && (
            <div className="past-date-prompt" role="alert">
              <span>Alterada em outra tela enquanto você editava.</span>
              <button type="button" className="secondary"
                onClick={async () => {
                  setConflictPrompt(null);
                  closeForm();
                  await loadData();
                }}>
                Recarregar lista
              </button>
              <button type="button" className="secondary" disabled={saving}
                onClick={() => {
                  const { draft: d, opts } = conflictPrompt;
                  setConflictPrompt(null);
                  handleSave(d, {
                    ...opts, forceOverwrite: true,
                    skipDuplicateCheck: true, skipPastDateCheck: true,
                  });
                }}>
                Gravar por cima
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
                  placeholder={draft.categoryName.trim()
                    ? 'Dite ou escreva a ideia' : 'Comece pelo assunto…'}
                  onChange={(e) => {
                    setFreeText(e.target.value);
                    micLastTextRef.current = e.target.value;
                    clearSaveFailure();
                    setPastDateDraft(null);
                  }} />
                <button type="button"
                  className={listening ? `mic-btn listening ${micPhase}` : 'mic-btn'}
                  style={listening && silenceLeft !== null ? {
                    background: `conic-gradient(#ff3b30 ${silenceLeft * 360}deg, #7f1d1d 0deg)`,
                  } : undefined}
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
                {listening ? (
                  <>
                    <span className="mic-level" aria-hidden="true">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <span key={n} className={micLevel >= n ? 'on' : ''}
                          style={{ height: `${4 + n * 3}px` }} />
                      ))}
                    </span>
                    {micPhase === 'quase'
                      ? 'Quase lá…'
                      : 'Gravando… diga "pronto"'}
                  </>
                ) : micNotice}
              </p>
              {!listening && micNotice && (
                <button type="button" className="link mic-fallback"
                  onClick={() => freeTextRef.current?.focus()}>
                  Ditar pelo microfone do teclado
                </button>
              )}
            </>
          )}
          {tab === 'texto' && (
            <button type="button" className="details-toggle"
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen((v) => !v)}>
              Detalhes <span aria-hidden="true">{detailsOpen ? '⌄' : '›'}</span>
            </button>
          )}
          {(tab !== 'texto' || detailsOpen) && (
            <DraftFields includeSubject={tab !== 'texto'}
              subjectField={subjectField} draft={draft}
              updateDraft={updateDraft} doubts={doubts}
              descriptionRef={descriptionRef}
              statusLocked={statusLocked} shownStatus={shownStatus} />
          )}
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
      {(searchOpen || filtersOpen) && (
        <section className="toolbar toolbar-clean">
          {searchOpen && (
            <div className="search-row">
              <div className="search-pill">
                <Icon d={ICONS.search} size={16} />
                <input ref={searchInputRef} className="search" type="search"
                  placeholder="Buscar"
                  aria-label="Buscar ideia, assunto ou pessoa"
                  value={search} onChange={(e) => setSearch(e.target.value)} />
                {search && (
                  <button type="button" className="search-clear"
                    title="Limpar busca" aria-label="Limpar busca"
                    onClick={() => setSearch('')}>
                    <Icon d={ICONS.x} size={14} />
                  </button>
                )}
              </div>
              <button type="button" className="link search-cancel"
                onClick={() => {
                  setSearch('');
                  setSearchOpen(false);
                  requestAnimationFrame(() => searchToggleRef.current?.focus());
                }}>
                Cancelar
              </button>
            </div>
          )}
          {search.trim() && (
            <p className="search-count" role="status" aria-live="polite">
              {visibleIdeas.length} {plural(visibleIdeas.length, 'resultado', 'resultados')}
            </p>
          )}
          {filtersOpen && (
            <div className="filters-panel">
              {attention.length > 0 && (
                <div className="btn-row" role="group" aria-label="Visões rápidas">
                  {[['hoje', 'Hoje', counters.hoje],
                    ['atrasadas', 'Atrasadas', counters.atrasadas],
                    ['criticas', 'Críticas', counters.criticas]]
                    .filter(([, , count]) => count > 0)
                    .map(([view, label, count]) => (
                      <button key={view} type="button"
                        className={quickView === view ? 'chip-btn active' : 'chip-btn'}
                        aria-pressed={quickView === view}
                        aria-label={quickView === view
                          ? `Limpar visão ${label.toLowerCase()}`
                          : `Ver ${count} ${plural(count, 'ideia', 'ideias')}: ${label.toLowerCase()}`}
                        onClick={() => setQuickView(quickView === view ? null : view)}>
                        {label} <span className="chip-count">{count}</span>
                      </button>
                    ))}
                </div>
              )}
              <div className="controls-row">
                <div className="btn-row segmented segmented-text" role="group"
                  aria-label="Status">
                  {[['aberto', 'Em aberto'],
                    ['concluidas', 'Concluídas'],
                    ['todas', 'Todas']].map(([value, label]) => (
                    <button key={value} type="button"
                      aria-pressed={statusFilter === value}
                      className={statusFilter === value ? 'segment-btn active' : 'segment-btn'}
                      onClick={() => setStatusFilter(value)}>
                      {label}
                    </button>
                  ))}
                </div>
                <label className="order-label" htmlFor="ordem-lista">Ordem
                  <select id="ordem-lista" className="order-select" value={groupBy}
                    aria-label="Ordenar e agrupar a lista"
                    onChange={(e) => setGroupBy(e.target.value)}>
                    <option value="prioridade">Prioridade</option>
                    <option value="assunto">Assunto</option>
                    <option value="data">Data</option>
                    <option value="status">Status</option>
                  </select>
                </label>
              </div>
              {filterActive && (
                <button type="button" className="link clear-filters"
                  onClick={clearFilters}>
                  Limpar filtros
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {((search.trim() && !searchOpen)
        || (filterActive && !filtersOpen)) && (
        <p className="active-filters" aria-label="Busca e filtros ativos">
          {search.trim() && !searchOpen && (
            <button type="button" className="chip-btn active-chip"
              aria-label={`Limpar busca: ${search.trim()}`}
              onClick={() => setSearch('')}>
              “{search.trim()}” <Icon d={ICONS.x} size={13} />
            </button>
          )}
          {quickView && !filtersOpen && (
            <button type="button" className="chip-btn active-chip"
              aria-label="Limpar visão rápida"
              onClick={() => setQuickView(null)}>
              {{ hoje: 'Hoje', atrasadas: 'Atrasadas', criticas: 'Críticas' }[quickView]}
              {' '}<Icon d={ICONS.x} size={13} />
            </button>
          )}
          {statusFilter !== 'aberto' && !filtersOpen && (
            <button type="button" className="chip-btn active-chip"
              aria-label="Voltar para em aberto"
              onClick={() => setStatusFilter('aberto')}>
              {statusFilter === 'concluidas' ? 'Concluídas' : 'Todas'}
              {' '}<Icon d={ICONS.x} size={13} />
            </button>
          )}
        </p>
      )}

      <div className="subjects-row" role="group" aria-label="Filtrar por assunto">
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
          const openCount = liveIdeas.filter(
            (i) => i.category_id === c.id && i.status !== 'concluida',
          ).length;
          const selected = categoryFilter === c.id;
          return (
            <button key={c.id} aria-pressed={selected}
              aria-label={`Filtrar assunto ${c.name}, ${openCount} em aberto`}
              className={`chip-btn subject-chip${selected ? ' active' : ''}${openCount === 0 ? ' zero' : ''}`}
              onClick={() => setCategoryFilter(selected ? null : c.id)}>
              <span className="dot" style={{ background: categoryColor(c, categories) }} />
              {c.name} <span className="chip-count">{openCount}</span>
            </button>
          );
        })}
        <button type="button" aria-label="Novo assunto"
          className="chip-btn subject-chip new-subject-btn"
          onClick={openNewSubject}>
          <Icon d={ICONS.plus} size={15} /> Novo assunto
        </button>
      </div>

      <section className="subjects-section" aria-label="Assuntos">
        <button type="button" className="subjects-toggle"
          aria-expanded={showSubjects}
          aria-label={showSubjects
            ? 'Recolher assuntos'
            : `Assuntos, ${categories.length}: consultar, cadastrar, renomear e apagar`}
          onClick={() => setShowSubjects((v) => !v)}>
          <span className="subjects-toggle-label">
            Assuntos · {categories.length}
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
                  const openCount = liveIdeas.filter(
                    (i) => i.category_id === c.id && i.status !== 'concluida',
                  ).length;
                  const totalCount = liveIdeas.filter(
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

      <h2 className="sr-only">Ideias ({visibleIdeas.length})</h2>
      {loading && liveIdeas.length === 0 ? <p>Carregando ideias…</p>
        : sections.length === 0 && completedVisible.length === 0 ? (
          <div className="empty-state" role="status">
            <p>
              {search.trim()
                ? `Nada encontrado para “${search.trim()}”.`
                : quickView
                  ? 'Nenhuma ideia nesta visão.'
                  : categoryFilter
                    ? 'Nenhuma ideia neste assunto.'
                    : statusFilter === 'concluidas'
                      ? 'Nenhuma concluída ainda.'
                      : liveIdeas.length === 0
                        ? 'Nenhuma ideia ainda. Toque no microfone e dite a primeira.'
                        : 'Nenhuma ideia com os filtros atuais.'}
            </p>
            {(search.trim() || quickView || categoryFilter
              || statusFilter !== 'aberto') && (
              <button type="button" className="secondary"
                onClick={() => { setSearch(''); clearFilters(); }}>
                Limpar filtros
              </button>
            )}
          </div>
        ) : sections.map((section) => (
          <section key={section.title} className="group">
            <h2 className="group-head">
              {groupBy === 'assunto' && (
                <span className="dot" style={{
                  background: categoryColor(
                    categories.find((c) => c.name === section.title), categories,
                  ),
                }} />
              )}
              <span>{section.title}</span>
              <span className="group-count">{section.items.length}</span>
            </h2>
            {section.items.map(renderIdea)}
          </section>
        ))}
      {completedVisible.length > 0 && (
        <section className="group done-group">
          <button type="button" className="done-toggle"
            aria-expanded={doneOpen || Boolean(search.trim())}
            onClick={() => setDoneOpen((v) => !v)}>
            <span>Concluídas · {completedVisible.length}</span>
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
        <nav className="bottom-bar" aria-label="Ações">
          <div className="bottom-bar-inner">
            <button type="button" ref={searchToggleRef}
              className="bar-icon-btn" title="Buscar"
              aria-label={searchOpen ? 'Fechar busca' : 'Buscar'}
              aria-expanded={searchOpen}
              onClick={() => {
                const next = !searchOpen;
                setSearchOpen(next);
                if (next) {
                  requestAnimationFrame(() => searchInputRef.current?.focus());
                }
              }}>
              <Icon d={ICONS.search} size={20} />
              {search.trim() && <span className="bar-dot" aria-hidden="true" />}
            </button>
            <button type="button" ref={filtersToggleRef}
              className="bar-icon-btn" title="Filtros"
              aria-label={filtersOpen ? 'Fechar filtros' : 'Filtros'}
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((v) => !v)}>
              <Icon d={ICONS.sliders} size={20} />
              {filterActive && <span className="bar-dot" aria-hidden="true" />}
            </button>
            <span className="bottom-bar-spacer" />
            <button type="button" ref={newIdeaRef}
              className="new-idea-btn" onClick={openNew}>
              <Icon d={ICONS.plus} size={17} /> Nova ideia
            </button>
            <button type="button" className="bar-mic-btn"
              title="Nova ideia por voz"
              aria-label="Nova ideia por voz: abrir já ouvindo"
              onClick={openNewVoice}>
              <Icon d={ICONS.mic} size={20} />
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
