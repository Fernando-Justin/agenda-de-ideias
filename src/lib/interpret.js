// Interpretação simples, no cliente, do texto livre ditado/digitado.
// Começa pelo assunto; identifica descritivo, objetivo curto, data,
// pessoas, prioridade, status e alerta. O resultado sempre passa
// por revisão antes de salvar.

const MONTHS = {
  janeiro: 0, fevereiro: 1, marco: 2, 'março': 2, abril: 3, maio: 4,
  junho: 5, julho: 6, agosto: 7, setembro: 8, outubro: 9,
  novembro: 10, dezembro: 11,
};

const WEEKDAYS = {
  domingo: 0, segunda: 1, 'segunda-feira': 1, terca: 2, 'terça': 2,
  'terça-feira': 2, quarta: 3, 'quarta-feira': 3, quinta: 4,
  'quinta-feira': 4, sexta: 5, 'sexta-feira': 5, sabado: 6, 'sábado': 6,
};

// Comparação sem acento e sem caixa: "reuniao" casa com "reunião",
// "vinicius" com "Vinícius" — na busca e no casamento de assunto,
// sem criar assunto duplicado por diferença de acento.
export function normalizeText(value) {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function toISODate(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function suggestedDate(from = new Date()) {
  const d = new Date(from);
  d.setDate(d.getDate() + 7);
  return toISODate(d);
}

function parseDate(text, today = new Date()) {
  const t = text.toLowerCase();
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  if (/\bhoje\b/.test(t)) return toISODate(base);
  if (/depois de amanh[ãa]/.test(t)) {
    const d = new Date(base); d.setDate(d.getDate() + 2); return toISODate(d);
  }
  if (/\bamanh[ãa](?![a-zà-ú])/.test(t)) {
    const d = new Date(base); d.setDate(d.getDate() + 1); return toISODate(d);
  }
  if (/semana que vem|pr[óo]xima semana/.test(t)) {
    const d = new Date(base); d.setDate(d.getDate() + 7); return toISODate(d);
  }

  // dd/mm ou dd/mm/aaaa
  let m = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]) - 1;
    let year = m[3] ? Number(m[3]) : base.getFullYear();
    if (year < 100) year += 2000;
    const d = new Date(year, month, day);
    if (!m[3] && d < base) d.setFullYear(year + 1);
    return toISODate(d);
  }

  // "27 de dezembro" / "dia 27 de dezembro de 2026"
  m = t.match(/\b(\d{1,2})\s+de\s+([a-zç]+)(?:\s+de\s+(\d{4}))?/);
  if (m && MONTHS[m[2]] !== undefined) {
    const year = m[3] ? Number(m[3]) : base.getFullYear();
    const d = new Date(year, MONTHS[m[2]], Number(m[1]));
    if (!m[3] && d < base) d.setFullYear(year + 1);
    return toISODate(d);
  }

  // dia da semana ("sexta", "na segunda-feira"...)
  for (const [name, dow] of Object.entries(WEEKDAYS)) {
    if (new RegExp(`\\b${name}(?![a-zà-ú-])`).test(t)) {
      const d = new Date(base);
      let diff = (dow - d.getDay() + 7) % 7;
      if (diff === 0) diff = 7;
      d.setDate(d.getDate() + diff);
      return toISODate(d);
    }
  }

  return null;
}

function parsePeople(text) {
  const people = new Set();
  const re = /(?:falar|conversar|reuni[ãa]o|ligar|chamar|pedir|avisar|cobrar)\s+(?:com\s+)?(?:o\s+|a\s+)?([A-ZÀ-Ú][a-zà-ú]+)/g;
  let m;
  while ((m = re.exec(text)) !== null) people.add(m[1]);
  const re2 = /\bcom\s+(?:o\s+|a\s+)?([A-ZÀ-Ú][a-zà-ú]+)\b/g;
  while ((m = re2.exec(text)) !== null) {
    if (!['Squad', 'Magalutex'].includes(m[1])) people.add(m[1]);
  }
  return [...people].slice(0, 10);
}

function shortObjective(categoryName, description) {
  const clean = description.replace(/\s+/g, ' ').trim();
  const firstSentence = clean.split(/[.!?]/)[0].trim();
  let obj = firstSentence.length > 80
    ? `${firstSentence.slice(0, 77).trimEnd()}...`
    : firstSentence;
  if (!obj) obj = categoryName;
  return obj.charAt(0).toUpperCase() + obj.slice(1);
}

export function interpretText(rawText, knownCategories = []) {
  const text = (rawText || '').trim();
  if (!text) return null;

  // Assunto: "assunto X", "assunto: X", "X: ..." ou primeira parte
  let categoryName = '';
  let rest = text;

  let m = text.match(/^assunto\s*[:\-]?\s*([^,.;:\n]+)[,.;:\n]?\s*(.*)$/is);
  if (m) {
    categoryName = m[1].trim();
    rest = (m[2] || '').trim();
  } else {
    m = text.match(/^([^:,\n]{2,40})[:,\n]\s*(.+)$/s);
    if (m) {
      categoryName = m[1].trim();
      rest = m[2].trim();
    } else {
      // Começa direto pelo nome de um assunto já conhecido
      const startsWith = knownCategories.find((c) =>
        normalizeText(text).startsWith(`${normalizeText(c.name)} `));
      if (startsWith) {
        categoryName = startsWith.name;
        rest = text.slice(startsWith.name.length).trim();
      }
    }
  }

  // Assunto longo demais (sem vírgula separando): fica só o começo,
  // o restante volta para o descritivo.
  if (categoryName.split(/\s+/).length > 3) {
    const knownPrefix = knownCategories.find((c) =>
      normalizeText(categoryName).startsWith(normalizeText(c.name)));
    if (knownPrefix) {
      rest = `${categoryName.slice(knownPrefix.name.length).trim()} ${rest}`.trim();
      categoryName = knownPrefix.name;
    } else {
      const words = categoryName.split(/\s+/);
      rest = `${words.slice(1).join(' ')} ${rest}`.trim();
      categoryName = words[0];
    }
  }

  // Se o assunto dito casa com um existente, usa o nome oficial dele.
  const known = knownCategories.find(
    (c) => normalizeText(c.name) === normalizeText(categoryName),
  );
  if (known) categoryName = known.name;
  if (!categoryName) categoryName = 'Geral';
  categoryName = categoryName.charAt(0).toUpperCase() + categoryName.slice(1);

  const description = rest || text;
  const lower = text.toLowerCase();

  let priority = 'media';
  if (/cr[íi]tic|urgente|prioridade (alta|m[áa]xima)|muito importante/.test(lower)) {
    priority = 'critica';
  } else if (/prioridade baixa|sem pressa|quando der|pouca import[âa]ncia/.test(lower)) {
    priority = 'baixa';
  }

  let status = 'pendente';
  if (/em andamento|j[áa] comecei|estou fazendo/.test(lower)) status = 'em_andamento';
  else if (/\bfuturo\b|mais pra frente|depois eu vejo/.test(lower)) status = 'futuro';

  const alert = /me alerta|me lembra|alerta|lembrete|avisa(r)? (antes|na v[ée]spera)/.test(lower);
  let alertDaysBefore = 1;
  const am = lower.match(/(\d+)\s*dias?\s*antes/);
  if (am) alertDaysBefore = Math.min(30, Number(am[1]));
  else if (/no dia/.test(lower) && alert) alertDaysBefore = 0;

  const due = parseDate(text);

  return {
    categoryName,
    description,
    objective: shortObjective(categoryName, description),
    dueDate: due || suggestedDate(),
    dueDateSuggested: !due,
    people: parsePeople(text),
    priority,
    status,
    alert,
    alertDaysBefore,
  };
}
