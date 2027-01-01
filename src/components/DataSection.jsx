// Dados e lixeira: backup JSON exportar/importar validado e
// itens apagados recuperáveis por 30 dias.
import { trashDaysLeft } from '../lib/rules.js';
import { ICONS, Icon } from './icons.jsx';

export function DataSection({
  trash, catById, exportBackup, handleImportFile, importPlan,
  confirmImport, setImportPlan, dataBusy, showTrash, setShowTrash,
  restoreIdea, deleteForever, online, loadData, setNotice,
}) {
  return (
      <section className="data-section" aria-label="Dados e lixeira">
        <div className="data-row">
          <button type="button" className="secondary data-btn" onClick={exportBackup}>
            <Icon d={ICONS.download} size={14} /> Exportar backup
          </button>
          <label className="secondary data-btn import-btn">
            <Icon d={ICONS.upload} size={14} /> Importar backup
            <input type="file" accept="application/json,.json" className="visually-hidden"
              aria-label="Importar backup JSON"
              onChange={(e) => { handleImportFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <button type="button" className="secondary data-btn"
            aria-expanded={showTrash}
            onClick={() => setShowTrash((v) => !v)}>
            <Icon d={ICONS.trash} size={14} /> Lixeira ({trash.length})
          </button>
        </div>
        {importPlan && (
          <div className="import-plan" role="alert">
            <span>
              Importar {importPlan.newIdeas.length} ideia(s) nova(s) e{' '}
              {importPlan.newCategories.length} assunto(s) novo(s)?
              {' '}{importPlan.skipped} já existe(m) e será(ão) pulada(s). Nada é apagado.
            </span>
            <button type="button" className="primary import-confirm"
              disabled={dataBusy} onClick={confirmImport}>
              {dataBusy ? 'Importando…' : 'Importar'}
            </button>
            <button type="button" className="secondary"
              onClick={() => setImportPlan(null)}>Cancelar</button>
          </div>
        )}
        {showTrash && (
          <div className="trash-card">
            {trash.length === 0 ? (
              <p className="empty">Lixeira vazia. Apagadas ficam aqui por 30 dias.</p>
            ) : trash.map((idea) => (
              <div key={idea.id} className="trash-item">
                <span className="trash-text">
                  <span className="trash-desc">{idea.description}</span>
                  <span className="trash-meta">
                    {catById[idea.category_id]?.name || 'Sem assunto'} ·{' '}
                    {trashDaysLeft(idea.deleted_at)} dia(s) para restaurar
                  </span>
                </span>
                <button type="button" className="mini-btn" title="Restaurar"
                  aria-label={`Restaurar ideia: ${idea.description}`}
                  onClick={async () => {
                    if (await restoreIdea(idea)) {
                      setNotice('Ideia restaurada.');
                      if (online) await loadData();
                    }
                  }}>
                  <Icon d={ICONS.restore} size={16} />
                </button>
                <button type="button" className="mini-btn danger" title="Apagar de vez"
                  aria-label={`Apagar de vez: ${idea.description}`}
                  onClick={() => deleteForever(idea)}>
                  <Icon d={ICONS.trash} size={16} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

  );
}
