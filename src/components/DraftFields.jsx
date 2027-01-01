// Campos do cadastro/edição: assunto, descritivo, objetivo e
// pessoas em lista inset iOS, data com chips, prioridade em barras
// de intensidade, status e alerta só com ícones pequenos.
import { PRIORITIES, STATUSES } from '../lib/constants.js';
import { addDaysISO, todayISO } from '../lib/dates.js';
import { ICONS, Icon, PriorityIcon, STATUS_ICONS } from './icons.jsx';

export function DraftFields({
  includeSubject, subjectField, draft, updateDraft, doubts,
  descriptionRef, statusLocked, shownStatus,
}) {
  return (
    <div className="fields">
      {includeSubject && subjectField}
      <label className={`wide${doubts.includes('description') ? ' doubt' : ''}`}>Ideia{doubts.includes('description') && <span className="doubt-tag">conferir</span>}
        <textarea ref={descriptionRef} rows={5} value={draft.description} placeholder="Descritivo da ideia"
          onChange={(e) => updateDraft({ description: e.target.value })} />
      </label>
      <div className="inset-group wide" role="group" aria-label="Detalhes da ideia">
        <label className="inset-row"><span>Objetivo</span>
          <input value={draft.objective} maxLength={80}
            aria-label="Objetivo"
            onChange={(e) => updateDraft({ objective: e.target.value })} />
        </label>
        <label className={`inset-row${doubts.includes('people') ? ' doubt' : ''}`}>
          <span>Pessoas{doubts.includes('people') && <span className="doubt-tag">conferir</span>}</span>
          <input value={draft.people} aria-label="Pessoas"
            onChange={(e) => updateDraft({ people: e.target.value })} />
        </label>
      </div>
      <div className="compact-row wide">
        <label className={`date-field${doubts.includes('dueDate') ? ' doubt' : ''}`}>Data{doubts.includes('dueDate') && <span className="doubt-tag">sugerida</span>}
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
                style={shownStatus === value ? { color: '#3730a3' } : undefined}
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
}
