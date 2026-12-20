import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, supabaseConfigured } from './supabaseClient.js';
import { interpretText, suggestedDate } from './lib/interpret.js';

const PALETTE = ['#2563eb', '#059669', '#d97706', '#db2777', '#7c3aed',
  '#0891b2', '#dc2626', '#65a30d', '#9333ea', '#0d9488'];

const PRIORITIES = {
  critica: { label: 'Crítica', color: '#dc2626', bg: '#fee2e2', rank: 0 },
  media: { label: 'Média', color: '#b45309', bg: '#fef3c7', rank: 1 },
  baixa: { label: 'Baixa', color: '#0369a1', bg: '#e0f2fe', rank: 2 },
};

const STATUSES = {
  pendente: { label: 'Pendente', color: '#7c3aed', bg: '#ede9fe' },
  futuro: { label: 'Futuro', color: '#0369a1', bg: '#e0f2fe' },
  em_andamento: { label: 'Em andamento', color: '#b45309', bg: '#fef3c7' },
  concluida: { label: 'Concluída', color: '#047857', bg: '#d1fae5' },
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
  flag: 'M4 21V4h13l-2.5 4L17 12H4',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
  calendar: 'M5 5h14v16H5zM5 10h14M8 3v4M16 3v4',
  list: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8M10.3 21a2 2 0 0 0 3.4 0',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
  play: 'M6 4l14 8-14 8Z',
  plus: 'M12 5v14M5 12h14',
  x: 'M18 6 6 18M6 6l12 12',
};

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
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('aberto');
  const [groupBy, setGroupBy] = useState('prioridade');
  const [categoryFilter, setCategoryFilter] = useState(null);

  const [formOpen, setFormOpen] = useState(false);
  const [tab, setTab] = useState('texto');
  const [freeText, setFreeText] = useState('');
  const [draft, setDraft] = useState(emptyDraft());
  const [fieldsEdited, setFieldsEdited] = useState(false);
  const [showNewSubject, setShowNewSubject] = useState(false);
  const subjectInputRef = useRef(null);
  const [editingId, setEditingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [saving, setSaving] = useState(false);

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
    setError('');
    const [cats, its] = await Promise.all([
      supabase.from('categories').select('*').order('name'),
      supabase.from('ideas').select('*').order('created_at', { ascending: false }),
    ]);
    if (cats.error || its.error) {
      setError((cats.error || its.error).message);
    } else {
      setCategories(cats.data || []);
      setIdeas(its.data || []);
    }
    setLoading(false);
  }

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
    };
  }, [ideas]);

  const visibleIdeas = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ideas.filter((i) => {
      if (statusFilter === 'aberto' && i.status === 'concluida') return false;
      if (statusFilter === 'concluidas' && i.status !== 'concluida') return false;
      if (categoryFilter && i.category_id !== categoryFilter) return false;
      if (q) {
        const hay = `${i.description} ${i.objective || ''} ${catById[i.category_id]?.name || ''} ${(i.people || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [ideas, search, statusFilter, categoryFilter, catById]);

  const sections = useMemo(() => {
    const sorted = [...visibleIdeas].sort((a, b) => {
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
  }, [visibleIdeas, groupBy, catById]);

  // Edição manual de qualquer campo: marca para o Revisar não sobrescrever.
  function updateDraft(patch) {
    setDraft((prev) => ({ ...prev, ...patch }));
    setFieldsEdited(true);
  }

  function subjectIsKnown(name) {
    return categories.some(
      (c) => c.name.toLowerCase() === (name || '').trim().toLowerCase(),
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
      if (!people.some((x) => x.toLowerCase() === person.toLowerCase())) {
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

  // Botão Revisar (sempre ao lado do Salvar, sem sair da tela):
  // - Falar/escrever com texto livre e sem edição manual nos campos (e fora
  //   da edição): reinterpreta o texto livre por completo.
  // - Formulário, edição, ou campos já editados à mão: reinterpreta a partir
  //   do texto livre (se houver) ou do assunto + descritivo, mesclando sem
  //   apagar as edições manuais (mergeReview).
  function handleReview() {
    const fromFreeText = tab === 'texto' && freeText.trim();
    const sourceText = fromFreeText
      ? freeText
      : `assunto ${draft.categoryName}, ${draft.description}`.trim();
    if (!fromFreeText && !draft.description.trim() && !draft.categoryName.trim()) {
      setError('Escreva ou dite a ideia começando pelo assunto.');
      return;
    }
    const result = interpretText(sourceText, categories);
    if (!result) { setError('Escreva ou dite a ideia começando pelo assunto.'); return; }
    setError('');
    let next;
    if (fromFreeText && !editingId && !fieldsEdited) {
      next = { ...result, people: result.people.join(', ') };
      setFieldsEdited(false);
    } else {
      next = mergeReview(draft, result, sourceText);
    }
    setDraft(next);
    setShowNewSubject(Boolean(next.categoryName.trim()) && !subjectIsKnown(next.categoryName));
    setNotice('Revisado.');
  }

  function openNew() {
    setEditingId(null);
    setTab('texto');
    setFreeText('');
    setDraft(emptyDraft());
    setFieldsEdited(false);
    setShowNewSubject(false);
    setError('');
    setNotice('');
    setFormOpen(true);
  }

  function closeForm() {
    setFormOpen(false);
    setEditingId(null);
    setFreeText('');
    setDraft(emptyDraft());
    setFieldsEdited(false);
    setShowNewSubject(false);
    setError('');
  }

  async function ensureCategory(name) {
    const existing = categories.find(
      (c) => c.name.toLowerCase() === name.trim().toLowerCase(),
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

  async function handleSave() {
    if (!draft.categoryName.trim() || !draft.description.trim()) {
      setError('Informe o assunto e o descritivo da ideia.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const category = await ensureCategory(draft.categoryName);
      const payload = {
        user_id: session.user.id,
        category_id: category.id,
        description: draft.description.trim(),
        objective: draft.objective.trim().slice(0, 80) || null,
        due_date: draft.dueDate || null,
        due_date_suggested: Boolean(draft.dueDateSuggested && draft.dueDate),
        people: draft.people.split(',').map((p) => p.trim()).filter(Boolean),
        priority: draft.priority,
        status: editingId ? draft.status : (tab === 'formulario' ? 'pendente' : draft.status),
        alert: draft.alert,
        alert_days_before: Number(draft.alertDaysBefore) || 0,
      };
      const previous = editingId ? ideas.find((i) => i.id === editingId) : null;
      if (payload.status === 'concluida'
        && (!previous || previous.status !== 'concluida' || !previous.completed_at)) {
        payload.completed_at = new Date().toISOString();
      } else if (payload.status !== 'concluida' && previous?.status === 'concluida') {
        payload.completed_at = null;
      }
      const query = editingId
        ? supabase.from('ideas').update(payload).eq('id', editingId)
        : supabase.from('ideas').insert(payload);
      const { error: err } = await query;
      if (err) throw err;
      setNotice(editingId ? 'Ideia atualizada.' : 'Ideia salva.');
      setDraft(emptyDraft());
      setFreeText('');
      setEditingId(null);
      setFieldsEdited(false);
      setShowNewSubject(false);
      setFormOpen(false);
      await loadData();
    } catch (err) {
      setError(err.message || 'Não consegui salvar a ideia.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleComplete(idea) {
    const done = idea.status === 'concluida';
    const { error: err } = await supabase.from('ideas').update({
      status: done ? 'pendente' : 'concluida',
      completed_at: done ? null : new Date().toISOString(),
    }).eq('id', idea.id);
    if (err) { setError(err.message); return; }
    setNotice(done ? 'Ideia reaberta.' : `Concluída · fim ${fmtDate(todayISO())}`);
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
    setConfirmDeleteId(null);
    setNotice('Ideia apagada.');
    await loadData();
  }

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

  const draftFields = (
    <div className="fields">
      <div className="field wide">
        <span className="field-label">Assunto</span>
        <div className="subject-row">
          {categories.map((c) => (
            <button key={c.id} type="button"
              title={`Assunto: ${c.name}`} aria-label={`Assunto: ${c.name}`}
              aria-pressed={draft.categoryName === c.name}
              className={draft.categoryName === c.name ? 'chip-btn active' : 'chip-btn'}
              style={{ borderColor: categoryColor(c, categories) }}
              onClick={() => { updateDraft({ categoryName: c.name }); setShowNewSubject(false); }}>
              <span className="dot" style={{ background: categoryColor(c, categories) }} />
              {c.name}
            </button>
          ))}
          <button type="button" title="Novo assunto" aria-label="Novo assunto"
            className="icon-btn choice-btn"
            onClick={() => {
              setShowNewSubject(true);
              updateDraft({ categoryName: '' });
              requestAnimationFrame(() => subjectInputRef.current?.focus());
            }}>
            <Icon d={ICONS.plus} />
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
      <label className="wide">Ideia
        <textarea rows={2} value={draft.description} placeholder="Descritivo da ideia"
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
        <div className="icon-group">
          <span className="field-label">Prioridade</span>
          <div className="btn-row">
            {Object.entries(PRIORITIES).map(([value, meta]) => (
              <button key={value} type="button"
                title={`Prioridade: ${meta.label}`}
                aria-label={`Prioridade: ${meta.label}`}
                aria-pressed={draft.priority === value}
                className={draft.priority === value ? 'icon-btn choice-btn active' : 'icon-btn choice-btn'}
                style={draft.priority === value
                  ? { background: meta.bg, color: meta.color, borderColor: meta.color }
                  : undefined}
                onClick={() => updateDraft({ priority: value })}>
                <Icon d={ICONS.flag} />
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="compact-row wide">
        <div className="icon-group">
          <span className="field-label">Status</span>
          <div className="btn-row">
            {Object.entries(STATUSES).map(([value, meta]) => (
              <button key={value} type="button" disabled={statusLocked}
                title={`Status: ${meta.label}`}
                aria-label={`Status: ${meta.label}`}
                aria-pressed={shownStatus === value}
                className={shownStatus === value ? 'icon-btn choice-btn active' : 'icon-btn choice-btn'}
                style={shownStatus === value
                  ? { background: meta.bg, color: meta.color, borderColor: meta.color }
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

  return (
    <div className="page">
      <header className="hero">
        <div className="hero-top">
          <span className="hero-date">{headerDate}</span>
          <span className="by-justin">By Justin</span>
        </div>
        <h1>Agenda de Ideias</h1>
        <div className="counters">
          <span><strong>{counters.open}</strong> em aberto</span>
          <span><strong>{counters.critical}</strong> críticas</span>
          <span><strong>{counters.next7}</strong> em 7 dias</span>
          <span><strong>{counters.done}</strong> concluídas</span>
          <button className="logout" onClick={() => supabase.auth.signOut()}>Sair</button>
        </div>
      </header>

      {!formOpen && (
        <div className="new-row">
          <button className="secondary new-btn" onClick={openNew}>
            <Icon d={ICONS.plus} size={13} /> Nova ideia
          </button>
        </div>
      )}

      {formOpen && (
        <section className="panel">
          <div className="panel-head">
            <div className="tabs">
              <button className={tab === 'texto' ? 'tab active' : 'tab'}
                onClick={() => setTab('texto')}>Falar / escrever</button>
              <button className={tab === 'formulario' ? 'tab active' : 'tab'}
                onClick={() => setTab('formulario')}>Formulário</button>
            </div>
            <button type="button" title="Fechar" aria-label="Fechar"
              className="icon-btn choice-btn" onClick={closeForm}>
              <Icon d={ICONS.x} />
            </button>
          </div>
          {tab === 'texto' && (
            <textarea className="free-text" rows={2} value={freeText}
              placeholder="Dite ou escreva a ideia"
              onChange={(e) => setFreeText(e.target.value)} />
          )}
          {draftFields}
          <div className="action-row">
            <button className="secondary review-btn" onClick={handleReview}>
              Revisar
            </button>
            <button className="primary save" onClick={handleSave} disabled={saving}>
              {saving ? 'Salvando...' : editingId ? 'Salvar alterações' : 'Salvar ideia'}
            </button>
          </div>
        </section>
      )}

      {error && <p className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}

      {!formOpen && (
      <>
      <section className="toolbar">
        <div className="search-row">
          <input className="search" type="search" placeholder="Buscar ideia, assunto, pessoa..."
            value={search} onChange={(e) => setSearch(e.target.value)} />
          <span className="count">{visibleIdeas.length} ideia(s)</span>
        </div>
        <div className="controls-row">
          <div className="control-group">
            <span className="control-label">Status</span>
            <div className="btn-row">
              {[['aberto', 'Em aberto'], ['concluidas', 'Concluídas'], ['todas', 'Todas']]
                .map(([value, label]) => (
                  <button key={value}
                    className={statusFilter === value ? 'chip-btn active' : 'chip-btn'}
                    onClick={() => setStatusFilter(value)}>{label}</button>
                ))}
            </div>
          </div>
          <div className="control-group right">
            <span className="control-label">Ordem</span>
            <div className="btn-row">
              {[['prioridade', ICONS.flag, 'Prioridade'], ['assunto', ICONS.folder, 'Assunto'],
                ['data', ICONS.calendar, 'Data'], ['status', ICONS.list, 'Status']]
                .map(([value, icon, label]) => (
                  <button key={value} title={label} aria-label={`Ordenar por ${label}`}
                    className={groupBy === value ? 'icon-btn active' : 'icon-btn'}
                    onClick={() => setGroupBy(value)}>
                    <Icon d={icon} />
                  </button>
                ))}
            </div>
          </div>
        </div>
        <div className="subjects-row">
          <span className="control-label">Assunto</span>
          <button className={categoryFilter === null ? 'chip-btn active' : 'chip-btn'}
            onClick={() => setCategoryFilter(null)}>Todos</button>
          {categories.map((c) => (
            <button key={c.id}
              className={categoryFilter === c.id ? 'chip-btn active' : 'chip-btn'}
              style={{ borderColor: categoryColor(c, categories) }}
              onClick={() => setCategoryFilter(categoryFilter === c.id ? null : c.id)}>
              <span className="dot" style={{ background: categoryColor(c, categories) }} />
              {c.name}
            </button>
          ))}
        </div>
      </section>

      {loading ? <p>Carregando ideias...</p> : sections.length === 0 ? (
        <p className="empty">Nenhuma ideia aqui ainda.</p>
      ) : sections.map((section) => (
        <section key={section.title} className="group">
          <h2>{section.title}</h2>
          {section.items.map((idea) => {
            const cat = catById[idea.category_id];
            const color = categoryColor(cat, categories);
            const done = idea.status === 'concluida';
            return (
              <article key={idea.id}
                className={`idea-card${done ? ' done' : ''}${alertDue(idea) ? ' alert-due' : ''}`}
                style={{ borderLeftColor: color }}>
                <div className="card-actions">
                  <button title={done ? 'Reabrir' : 'Concluir'}
                    aria-label={done ? 'Reabrir' : 'Concluir'}
                    className="mini-btn conclude" onClick={() => toggleComplete(idea)}>
                    <Icon d={done ? ICONS.reopen : ICONS.check} />
                  </button>
                  <button title="Editar" aria-label="Editar" className="mini-btn"
                    onClick={() => startEdit(idea)}>
                    <Icon d={ICONS.pencil} />
                  </button>
                  {confirmDeleteId === idea.id ? (
                    <>
                      <button title="Confirmar apagar" aria-label="Confirmar apagar"
                        className="mini-btn danger" onClick={() => handleDelete(idea)}>
                        <Icon d={ICONS.check} />
                      </button>
                      <button title="Cancelar" aria-label="Cancelar" className="mini-btn"
                        onClick={() => setConfirmDeleteId(null)}>×</button>
                    </>
                  ) : (
                    <button title="Apagar" aria-label="Apagar" className="mini-btn"
                      onClick={() => setConfirmDeleteId(idea.id)}>
                      <Icon d={ICONS.trash} />
                    </button>
                  )}
                </div>
                <div className="card-body">
                  <p className="description">{idea.description}</p>
                  <div className="meta">
                    <span className="tag" style={{ background: `${color}22`, color }}>
                      {cat?.name || 'Sem assunto'}
                    </span>
                    <span className="tag" style={{
                      background: PRIORITIES[idea.priority].bg,
                      color: PRIORITIES[idea.priority].color,
                    }}>{PRIORITIES[idea.priority].label}</span>
                    <span className="tag" style={{
                      background: STATUSES[idea.status].bg,
                      color: STATUSES[idea.status].color,
                    }}>{STATUSES[idea.status].label}</span>
                    {idea.due_date && (
                      <span className="meta-text">
                        {fmtDate(idea.due_date)}
                      </span>
                    )}
                    {(idea.people || []).length > 0 && (
                      <span className="meta-text">{idea.people.join(', ')}</span>
                    )}
                    {idea.alert && !done && (
                      <span className={`meta-text${alertDue(idea) ? ' alert-text' : ''}`}>
                        <Icon d={ICONS.bell} size={12} /> alerta {idea.alert_days_before}d antes
                      </span>
                    )}
                    {done && idea.completed_at && (
                      <span className="meta-text">fim {fmtDate(idea.completed_at)}</span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      ))}
      </>
      )}
    </div>
  );
}
