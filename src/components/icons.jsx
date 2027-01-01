// Ícones pequenos da Agenda (traço, currentColor) e barras de
// intensidade da prioridade. Desenho pequeno, alvo de 44pt no botão.
export const Icon = ({ d, size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

export const ICONS = {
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
  search: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12Zm10 16-4.3-4.3',
  download: 'M12 3v12m0 0 4-4m-4 4-4-4M4 21h16',
  upload: 'M12 15V3m0 0 4 4m-4-4L8 7M4 21h16',
  restore: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4v6M9 14v6',
  alertTriangle: 'M12 3 2 21h20L12 3Zm0 7v5m0 3h.01',
};

const PRIORITY_BARS = [
  { x: 3, y: 15, width: 4, height: 5 },
  { x: 10, y: 10.5, width: 4, height: 9.5 },
  { x: 17, y: 6, width: 4, height: 14 },
];

// Barras ascendentes: cheias opacidade 1, restantes fantasma 0,28.
export const PriorityIcon = ({ bars, size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor"
    aria-hidden="true">
    {PRIORITY_BARS.map((bar, i) => (
      <rect key={bar.x} {...bar} rx="1" opacity={i < bars ? 1 : 0.28} />
    ))}
  </svg>
);

export const STATUS_ICONS = {
  pendente: ICONS.clock,
  futuro: ICONS.arrowRight,
  em_andamento: ICONS.play,
  concluida: ICONS.check,
};
