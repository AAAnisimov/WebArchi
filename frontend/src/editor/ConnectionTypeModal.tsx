import { useState } from 'react';
import { RELATIONSHIP_TYPES, relationshipTypeDef } from '../model/archimate';
import type { ModelState } from '../model/state';
import {
  getSelectableRelationshipIds,
  isUndirectedRelationshipType,
  relationshipOrientation,
} from '../model/validation';
import type { ConnectionRequest } from './types';

interface ConnectionTypeModalProps {
  request: ConnectionRequest;
  model: ModelState;
  defaultType?: string | null;
  onCancel: () => void;
  onConfirm: (type: string) => void;
}

export function ConnectionTypeModal({
  request,
  model,
  defaultType,
  onCancel,
  onConfirm,
}: ConnectionTypeModalProps) {
  const view = model.views[request.viewId];
  const sourceNode = view?.nodes?.[request.sourceNodeId];
  const targetNode = view?.nodes?.[request.targetNodeId];
  const sourceElement = sourceNode?.elementId ? model.elements[sourceNode.elementId] : undefined;
  const targetElement = targetNode?.elementId ? model.elements[targetNode.elementId] : undefined;
  const allowed = getSelectableRelationshipIds(sourceElement?.type, targetElement?.type);
  const types =
    allowed === null
      ? RELATIONSHIP_TYPES
      : RELATIONSHIP_TYPES.filter((type) => allowed.includes(type.id));
  const initialType =
    defaultType && types.some((type) => type.id === defaultType)
      ? defaultType
      : types.some((type) => type.id === 'association')
        ? 'association'
        : types[0]?.id ?? '';
  const [selected, setSelected] = useState(initialType);

  const sourceName = sourceElement?.name ?? 'объект';
  const targetName = targetElement?.name ?? 'объект';
  const orientation = selected
    ? relationshipOrientation(sourceElement?.type, targetElement?.type, selected)
    : null;
  const directionText = !selected
    ? ''
    : isUndirectedRelationshipType(selected)
      ? `Связь «${relationshipTypeDef(selected).label}» — ненаправленная.`
      : orientation === 'reverse'
        ? `Связь будет ориентирована по нотации ArchiMate: «${targetName}» → «${sourceName}».`
        : `Связь будет ориентирована по нотации ArchiMate: «${sourceName}» → «${targetName}».`;

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal modal-narrow" onClick={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <h2>Тип связи</h2>
          <button type="button" className="icon-btn" onClick={onCancel} title="Закрыть">
            ✕
          </button>
        </div>
        <form
          className="password-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (selected) onConfirm(selected);
          }}
        >
          <p>
            Создать связь «{sourceName}» → «{targetName}»? Выберите тип связи.
          </p>
          <label className="field">
            <span>Тип связи</span>
            <select
              className="select"
              value={selected}
              disabled={types.length === 0}
              onChange={(event) => setSelected(event.target.value)}
            >
              {types.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.label}
                </option>
              ))}
            </select>
          </label>
          {types.length === 0 && (
            <div className="error-text">Для этих элементов нет допустимых типов связи.</div>
          )}
          {directionText && <p className="muted small">{directionText}</p>}
          <p className="muted small">
            Если такая связь уже есть в модели, новая не создаётся — будет использована существующая.
          </p>
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={onCancel}>
              Отмена
            </button>
            <button type="submit" className="btn btn-primary" disabled={!selected}>
              Создать
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
