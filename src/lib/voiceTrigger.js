// Palavras-gatilho para finalizar a gravação por voz (pedido do
// Fernando em 26/12/2026): ditou o gatilho no fim e fez uma pausa
// curta (~1,8s), a gravação encerra e abre a revisão para confirmar
// antes de gravar. O gatilho nunca entra no texto da ideia.
//
// Casamento sem acento/caixa, como palavra/frase inteira no FIM do
// trecho ditado: "prontidão" não dispara, gatilho no meio da frase
// não dispara, e "pode gravar" vale como frase (prioridade sobre
// "gravar" sozinho).

export const VOICE_TRIGGERS = [
  'pode gravar', 'registre', 'pronto', 'gravar', 'beleza',
  'feito', 'grave', 'done', 'ok',
];

function normalizeWord(word) {
  return (word || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

// Detecta gatilho no fim do texto. Retorna { trigger, textWithout }
// ou null. textWithout já vem sem o gatilho e sem pontuação/espaço
// residual do fim (", pronto." -> texto limpo).
export function detectTrailingTrigger(text) {
  const cleanEnd = (text || '').replace(/[\s.!?;:,…]+$/u, '').trim();
  if (!cleanEnd) return null;
  const words = cleanEnd.split(/\s+/);
  const normalized = words.map(normalizeWord);
  for (const trigger of VOICE_TRIGGERS) {
    const parts = trigger.split(' ');
    if (normalized.length < parts.length) continue;
    const tail = normalized.slice(-parts.length);
    if (tail.every((word, i) => word === parts[i])) {
      const rest = words.slice(0, words.length - parts.length).join(' ')
        .replace(/[\s,.;:!?…]+$/u, '').trim();
      return { trigger, textWithout: rest };
    }
  }
  return null;
}

// Observador do gatilho com pausa: vive no app (não na sessão de
// reconhecimento, que o Safari encerra a cada pausa), para o
// temporizador não morrer em limpeza de sessão.
//
// - observe(texto): chamado a cada resultado parcial/final. Texto
//   terminando em gatilho arma o encerramento; texto novo sem
//   gatilho no fim (ele seguiu falando) cancela o pendente; repetir
//   o mesmo texto não reinicia a pausa.
// - confirmNow(): a sessão encerrou sozinha logo após o gatilho —
//   pausa confirmada, dispara na hora.
// - cancel(): parada manual, fechar, descartar.
export function createVoiceTriggerWatcher({
  delayMs = 1800,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  onConfirm,
} = {}) {
  let timer = null;
  let pending = null;

  function cancel() {
    if (timer !== null) clearTimeoutFn(timer);
    timer = null;
    pending = null;
  }

  function fire() {
    const confirmed = pending;
    cancel();
    if (confirmed && onConfirm) onConfirm(confirmed);
  }

  function observe(text) {
    const hit = detectTrailingTrigger(text);
    if (!hit) {
      cancel();
      return null;
    }
    if (pending && pending.sourceText === text) return hit;
    cancel();
    pending = { ...hit, sourceText: text };
    timer = setTimeoutFn(fire, delayMs);
    return hit;
  }

  function confirmNow() {
    if (!pending) return false;
    fire();
    return true;
  }

  return {
    observe,
    cancel,
    confirmNow,
    pending: () => pending,
  };
}
