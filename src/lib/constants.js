// Constantes visuais e de domínio da Agenda.
export const PALETTE = ['#2563eb', '#059669', '#d97706', '#db2777', '#7c3aed',
  '#0891b2', '#dc2626', '#65a30d', '#9333ea', '#0d9488'];

export const SUGGESTED_SUBJECTS = ['Trabalho', 'Pessoal', 'Família', 'Viagem',
  'Financeiro', 'Casa', 'Saúde', 'Estudos'];

// Prioridade em barras de intensidade (28/12/2026): crítica 3 barras
// cheias vermelhas, média 2 âmbar, baixa 1 cinza — grau legível por
// contagem + cor, sem depender só de cor.
export const PRIORITIES = {
  critica: { label: 'Crítica', color: '#b91c1c', bg: '#fee2e2', border: '#fca5a5', rank: 0, bars: 3, iconColor: '#B91C1C', iconColorIdle: '#C2413B' },
  media: { label: 'Média', color: '#92400e', bg: '#fef3c7', border: '#fcd34d', rank: 1, bars: 2, iconColor: '#92400E', iconColorIdle: '#B45309' },
  baixa: { label: 'Baixa', color: '#475569', bg: '#f1f5f9', border: '#94a3b8', rank: 2, bars: 1, iconColor: '#475569', iconColorIdle: '#64748B' },
};

export const PRIORITY_CYCLE = { baixa: 'media', media: 'critica', critica: 'baixa' };

export const STATUSES = {
  pendente: { label: 'Pendente' },
  futuro: { label: 'Futuro' },
  em_andamento: { label: 'Em andamento' },
  concluida: { label: 'Concluída' },
};

export function categoryColor(cat, categories) {
  if (cat?.color) return cat.color;
  const idx = categories.findIndex((c) => c.id === cat?.id);
  return PALETTE[Math.abs(idx) % PALETTE.length];
}
