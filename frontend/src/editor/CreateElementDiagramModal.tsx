import { useMemo, useState } from 'react';
import { ELEMENT_TYPES, elementTypeDef } from '../model/archimate';
import type { ModelState } from '../model/state';

interface CreateElementDiagramModalProps {
  model: ModelState;
  elementId: string;
  onCancel: () => void;
  onCreate: (includedTypes: string[]) => void;
}

export function CreateElementDiagramModal({
  model,
  elementId,
  onCancel,
  onCreate,
}: CreateElementDiagramModalProps) {
  const element = model.elements[elementId];
  const { typeCounts, directRelationships } = useMemo(() => {
    const relationships = Object.values(model.relationships).filter(
      (relationship) => relationship.sourceId === elementId || relationship.targetId === elementId,
    );
    const neighborIds = new Set<string>();
    for (const relationship of relationships) {
      const otherId =
        relationship.sourceId === elementId ? relationship.targetId : relationship.sourceId;
      if (otherId !== elementId && model.elements[otherId]) neighborIds.add(otherId);
    }
    const order = new Map(ELEMENT_TYPES.map((type, index) => [type.id, index]));
    const counts = new Map<string, number>();
    for (const neighborId of neighborIds) {
      const type = model.elements[neighborId].type;
      counts.set(type, (counts.get(type) ?? 0) + 1);
    }
    const sortedTypes = Array.from(counts.entries()).sort((a, b) => {
      const diff = (order.get(a[0]) ?? 9999) - (order.get(b[0]) ?? 9999);
      if (diff !== 0) return diff;
      return elementTypeDef(a[0]).label.localeCompare(elementTypeDef(b[0]).label, 'ru');
    });
    return {
      typeCounts: sortedTypes,
      directRelationships: relationships,
    };
  }, [model, elementId]);

  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(typeCounts.map(([type]) => type)),
  );

  if (!element) return null;

  const includedNeighborIds = new Set<string>();
  let includedRelationshipCount = 0;
  for (const relationship of directRelationships) {
    const otherId =
      relationship.sourceId === elementId ? relationship.targetId : relationship.sourceId;
    const other = model.elements[otherId];
    if (!other || otherId === elementId) continue;
    if (selected.has(other.type)) {
      includedNeighborIds.add(otherId);
      includedRelationshipCount += 1;
    }
  }
  const nodeCount = 1 + includedNeighborIds.size;

  const toggleType = (type: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  };

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal modal-narrow" onClick={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <h2>Диаграмма по элементу</h2>
          <button type="button" className="icon-btn" onClick={onCancel} title="Закрыть">
            ✕
          </button>
        </div>
        <div className="diagram-target-element">
          <span className="inspector-kind">Центральный элемент</span>
          <strong>{element.name}</strong>
          <span className="muted small">{elementTypeDef(element.type).label}</span>
        </div>
        {typeCounts.length > 0 ? (
          <>
            <p className="muted small">
              Выберите типы объектов, напрямую связанных с элементом. Центральный элемент
              включается в диаграмму всегда.
            </p>
            <div className="diagram-type-toolbar">
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => setSelected(new Set(typeCounts.map(([type]) => type)))}
              >
                Выбрать все
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => setSelected(new Set())}
              >
                Снять все
              </button>
            </div>
            <div className="diagram-types-list">
              {typeCounts.map(([type, count]) => (
                <label key={type} className="diagram-type-option">
                  <input
                    type="checkbox"
                    checked={selected.has(type)}
                    onChange={() => toggleType(type)}
                  />
                  <span>{elementTypeDef(type).label}</span>
                  <span className="muted small">{count}</span>
                </label>
              ))}
            </div>
          </>
        ) : (
          <div className="hint-block">
            У элемента нет прямых связей с другими элементами. Будет создана диаграмма только с
            этим элементом.
          </div>
        )}
        <p className="muted small">
          Будет создано объектов: {nodeCount}, связей: {includedRelationshipCount}.
        </p>
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={onCancel}>
            Отмена
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onCreate(Array.from(selected).sort())}
          >
            Создать диаграмму ({nodeCount})
          </button>
        </div>
      </div>
    </div>
  );
}
