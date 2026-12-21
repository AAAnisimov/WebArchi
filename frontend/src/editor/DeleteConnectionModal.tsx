interface DeleteConnectionModalProps {
  count: number;
  hasModelRelationship: boolean;
  onDeleteFromDiagram: () => void;
  onDeleteFromModel: () => void;
  onCancel: () => void;
}

export function DeleteConnectionModal({
  count,
  hasModelRelationship,
  onDeleteFromDiagram,
  onDeleteFromModel,
  onCancel,
}: DeleteConnectionModalProps) {
  const multiple = count > 1;
  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal modal-narrow" onClick={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <h2>{multiple ? 'Удаление связей' : 'Удаление связи'}</h2>
          <button type="button" className="icon-btn" onClick={onCancel} title="Закрыть">
            ✕
          </button>
        </div>
        <div className="password-form">
          <p>
            {multiple
              ? `Выбрано связей: ${count}. Удалить только с текущей диаграммы или из модели?`
              : 'Удалить связь только с текущей диаграммы или из модели?'}
          </p>
          <p className="muted small">
            «Удалить с диаграммы» — связь исчезнет только с текущего вида; модель и остальные
            диаграммы не изменятся. «Удалить из модели» — отношение удалится из модели и со всех
            диаграмм.
          </p>
          {!hasModelRelationship && (
            <p className="muted small">
              У выбранного соединения нет отношения модели — доступно только удаление с диаграммы.
            </p>
          )}
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={onCancel}>
              Отмена
            </button>
            <button type="button" className="btn btn-outline" onClick={onDeleteFromDiagram}>
              Удалить с диаграммы
            </button>
            <button
              type="button"
              className="btn btn-danger-ghost"
              onClick={onDeleteFromModel}
              disabled={!hasModelRelationship}
              title={!hasModelRelationship ? 'У соединения нет отношения модели' : undefined}
            >
              Удалить из модели
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
