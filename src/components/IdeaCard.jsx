// Cartão de ideia: concluir à esquerda, editar/apagar no canto
// superior direito, selos tocáveis de 44pt, mini-calendário de
// prazo e concluída legível sem opacidade global.
import { PRIORITIES, PRIORITY_CYCLE, STATUSES, categoryColor } from '../lib/constants.js';
import { alertBadge, alertIsDue, fmtDate, miniCalendar, relativeDueLabel, todayISO } from '../lib/dates.js';
import { ICONS, Icon, PriorityIcon } from './icons.jsx';

function peopleChipLabel(people) {
  const names = (people || []).map((p) => String(p).trim()).filter(Boolean);
  if (names.length === 0) return null;
  const firstName = names[0].split(/\s+/)[0];
  return names.length > 1 ? `com ${firstName} +${names.length - 1}` : `com ${firstName}`;
}

export function IdeaCard({
  idea, categories, catById, priorityUpdating, highlighted,
  onToggleComplete, onEdit, onDelete, onCyclePriority,
  onConfirmSuggestedDate, onPostpone,
}) {
  const cat = catById[idea.category_id];
  const color = categoryColor(cat, categories);
  const done = idea.status === 'concluida';
  const nextPriority = PRIORITY_CYCLE[idea.priority];
  const peopleLabel = peopleChipLabel(idea.people);
  const rel = idea.due_date && !done ? relativeDueLabel(idea.due_date) : null;
  const mini = idea.due_date ? miniCalendar(idea.due_date) : null;
  const badge = alertBadge(idea);
  const due = alertIsDue(idea);

  return (
    <article id={`idea-${idea.id}`}
      className={`idea-card${done ? ' done' : ''}${due ? ' alert-due' : ''}${highlighted ? ' highlighted' : ''}`}
      style={{ borderLeftColor: color }}>
      <button type="button" title={done ? 'Reabrir' : 'Concluir'}
        aria-label={`${done ? 'Reabrir' : 'Concluir'} ideia: ${idea.description}`}
        className={done ? 'conclude-btn done' : 'conclude-btn'}
        onClick={() => onToggleComplete(idea)}>
        <span className="conclude-circle">
          {done && <Icon d={ICONS.check} size={15} />}
        </span>
      </button>
      <div className="card-body">
        <div className="card-head">
          <p className="description">{idea.description}</p>
          <div className="card-top-actions">
            <button type="button" title="Editar"
              aria-label={`Editar ideia: ${idea.description}`} className="mini-btn"
              onClick={() => onEdit(idea)}>
              <Icon d={ICONS.pencil} size={17} />
            </button>
            <button type="button" title="Apagar"
              aria-label={`Apagar ideia: ${idea.description}`} className="mini-btn danger"
              onClick={(e) => onDelete(idea, e.currentTarget)}>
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
              onClick={() => onCyclePriority(idea)}>
              <PriorityIcon bars={PRIORITIES[idea.priority].bars} size={12} />
              {PRIORITIES[idea.priority].label}
            </button>
          )}
          <span className="tag tag-neutral">{STATUSES[idea.status].label}</span>
          {idea.pendingSync && (
            <span className="tag pending-sync" role="status">aguardando sincronizar</span>
          )}
          {mini && (
            <span className={`mini-calendar${rel?.overdue ? ' overdue' : ''}${rel?.today ? ' today' : ''}`}
              aria-label={`Prazo ${fmtDate(idea.due_date)}`}>
              <span className="mini-calendar-month">{mini.month}</span>
              <span className="mini-calendar-day">{mini.day}</span>
            </span>
          )}
          {rel && (
            <span className={`relative-due${rel.overdue ? ' overdue' : ''}${rel.today ? ' today' : ''}`}>
              {rel.text}
            </span>
          )}
          {idea.due_date && idea.due_date_suggested && !done && (
            <button type="button" className="suggested-badge"
              title="Confirmar esta data"
              aria-label={`Confirmar data sugerida ${fmtDate(idea.due_date)}: ${idea.description}`}
              onClick={() => onConfirmSuggestedDate(idea)}>
              <Icon d={ICONS.check} size={11} />
              data sugerida · confirmar
            </button>
          )}
          {!done && idea.due_date && idea.due_date <= todayISO() && (
            <button type="button" className="postpone-btn"
              title="Adiar para amanhã"
              aria-label={`Adiar para amanhã: ${idea.description}`}
              onClick={() => onPostpone(idea)}>
              <Icon d={ICONS.clock} size={11} />
              adiar para amanhã
            </button>
          )}
          {peopleLabel && (
            <span className="people-chip" title={(idea.people || []).join(', ')}>
              {peopleLabel}
            </span>
          )}
          {badge && (
            <span className={`alert-badge${badge.sent ? ' sent' : ''}${due && !badge.sent ? ' due' : ''}`}
              title={badge.sent ? 'Alerta já enviado' : `Alerta em ${fmtDate(badge.alertDate)}`}>
              <Icon d={ICONS.bell} size={11} /> {badge.text}
            </span>
          )}
          {done && (
            <button type="button" className="reopen-btn"
              title="Reabrir"
              aria-label={`Reabrir ideia: ${idea.description}`}
              onClick={() => onToggleComplete(idea)}>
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
}
