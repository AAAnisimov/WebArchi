import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { ELEMENT_TYPES, LAYERS, RELATIONSHIP_TYPES } from '../model/archimate';
import { getViewpoint, isConceptAllowedByViewpoint } from '../model/viewpoints';
import { ArchiIcon } from './icons';

interface PaletteProps {
  armedRelType: string | null;
  onArmRelType: (type: string | null) => void;
  onAddElement: (type: string) => void;
  onAddNote: () => void;
  onAddGroup: () => void;
  onAddSticky: () => void;
  onAddSketchActor: () => void;
  onAddImage: (file: File) => void;
  viewKind: 'diagram' | 'sketch' | 'c4';
  viewpoint?: string;
  disabled: boolean;
  canEdit: boolean;
}

export function Palette({
  armedRelType,
  onArmRelType,
  onAddElement,
  onAddNote,
  onAddGroup,
  onAddSticky,
  onAddSketchActor,
  onAddImage,
  viewKind,
  viewpoint,
  disabled,
  canEdit,
}: PaletteProps) {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const onPickImage = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) onAddImage(file);
  };

  const allowedTypes = useMemo(
    () => ELEMENT_TYPES.filter((type) => isConceptAllowedByViewpoint(viewpoint, type.id)),
    [viewpoint],
  );
  const activeViewpoint = getViewpoint(viewpoint);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allowedTypes;
    return allowedTypes.filter(
      (type) => type.label.toLowerCase().includes(q) || type.id.toLowerCase().includes(q),
    );
  }, [query, allowedTypes]);

  const byLayer = useMemo(() => {
    const map = new Map<string, typeof filtered>();
    for (const type of filtered) {
      const list = map.get(type.layer) ?? [];
      list.push(type);
      map.set(type.layer, list);
    }
    return map;
  }, [filtered]);

  return (
    <div className="palette">
      <div className="panel-title">Палитра</div>
      {!canEdit && <div className="hint-block">Режим просмотра</div>}
      {viewKind === 'c4' && (
        <div className="hint-block">
          C4-представление: добавляемые объекты — это элементы ArchiMate; тип C4 определяется по
          типу элемента и меняется в инспекторе.
        </div>
      )}
      {viewKind === 'sketch' ? (
        <div className="palette-section palette-diagram-objects">
          <div className="palette-heading">Объекты Sketch</div>
          <div className="palette-relations">
            <button
              className="palette-rel"
              disabled={disabled || !canEdit}
              title={disabled ? 'Сначала откройте диаграмму' : 'Добавить стикер'}
              onClick={onAddSticky}
            >
              Стикер
            </button>
            <button
              className="palette-rel"
              disabled={disabled || !canEdit}
              title={disabled ? 'Сначала откройте диаграмму' : 'Добавить персонажа'}
              onClick={onAddSketchActor}
            >
              Персонаж
            </button>
            <button
              className="palette-rel"
              disabled={disabled || !canEdit}
              title={disabled ? 'Сначала откройте диаграмму' : 'Добавить изображение (PNG, JPEG, GIF, WebP, SVG)'}
              onClick={() => imageInputRef.current?.click()}
            >
              Изображение
            </button>
          </div>
          <div className="hint-block">Элементы ArchiMate и связи добавляются на обычные диаграммы.</div>
        </div>
      ) : (
        <>
      <div className="palette-section">
        <div className="palette-heading">Элементы</div>
        {activeViewpoint && (
          <div className="viewpoint-hint">
            Точка зрения: <b>{activeViewpoint.name}</b>. Показаны только разрешённые элементы.
          </div>
        )}
        <input
          className="input palette-search"
          placeholder="Поиск элемента…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="palette-scroll">
          {query.trim() === '' &&
            LAYERS.map((layer) => {
              const list = byLayer.get(layer.id);
              if (!list || list.length === 0) return null;
              const isCollapsed = collapsed[layer.id] ?? false;
              return (
                <div key={layer.id} className="palette-group">
                  <button
                    className="palette-group-title"
                    onClick={() =>
                      setCollapsed((prev) => ({ ...prev, [layer.id]: !isCollapsed }))
                    }
                  >
                    <span>{isCollapsed ? '▸' : '▾'}</span>
                    <span className="layer-dot" style={{ background: layer.stroke }} />
                    <span>{layer.label}</span>
                  </button>
                  {!isCollapsed &&
                    list.map((type) => (
                      <button
                        key={type.id}
                        className="palette-item"
                        disabled={disabled || !canEdit}
                        title={disabled ? 'Сначала создайте или откройте диаграмму' : `Добавить: ${type.label}`}
                        onClick={() => onAddElement(type.id)}
                      >
                        <span className="palette-icon" style={{ color: layer.stroke }}>
                          <svg width="16" height="16" viewBox="0 0 24 24">
                            <ArchiIcon kind={type.icon} color={layer.stroke} />
                          </svg>
                        </span>
                        {type.label}
                      </button>
                    ))}
                </div>
              );
            })}
          {query.trim() !== '' &&
            filtered.length === 0 && <div className="hint-block">Ничего не найдено</div>}
          {query.trim() !== '' &&
            filtered.map((type) => {
              const layer = LAYERS.find((l) => l.id === type.layer);
              return (
                <button
                  key={type.id}
                  className="palette-item"
                  disabled={disabled || !canEdit}
                  title={`Добавить: ${type.label}`}
                  onClick={() => onAddElement(type.id)}
                >
                  <span className="palette-icon" style={{ color: layer?.stroke ?? '#666' }}>
                    <svg width="16" height="16" viewBox="0 0 24 24">
                      <ArchiIcon kind={type.icon} color={layer?.stroke ?? '#666'} />
                    </svg>
                  </span>
                  {type.label}
                </button>
              );
            })}
        </div>
      </div>

      <div className="palette-section palette-diagram-objects">
        <div className="palette-heading">Объекты диаграммы</div>
        <div className="palette-relations">
          <button
            className="palette-rel"
            disabled={disabled || !canEdit}
            title={disabled ? 'Сначала откройте диаграмму' : 'Добавить заметку (текст редактируется в свойствах)'}
            onClick={onAddNote}
          >
            Заметка
          </button>
          <button
            className="palette-rel"
            disabled={disabled || !canEdit}
            title={disabled ? 'Сначала откройте диаграмму' : 'Добавить группу'}
            onClick={onAddGroup}
          >
            Группа
          </button>
          <button
            className="palette-rel"
            disabled={disabled || !canEdit}
            title={disabled ? 'Сначала откройте диаграмму' : 'Добавить изображение (PNG, JPEG, GIF, WebP, SVG)'}
            onClick={() => imageInputRef.current?.click()}
          >
            Изображение
          </button>
        </div>
      </div>

      <div className="palette-section">
        <div className="palette-heading">Связи</div>
        <div className="palette-relations">
          {RELATIONSHIP_TYPES.map((type) => (
            <button
              key={type.id}
              className={`palette-rel${armedRelType === type.id ? ' armed' : ''}`}
              disabled={disabled || !canEdit}
              title={
                disabled
                  ? 'Сначала откройте диаграмму'
                  : 'Выберите тип и укажите исходный и целевой элементы'
              }
              onClick={() => onArmRelType(armedRelType === type.id ? null : type.id)}
            >
              {type.label}
            </button>
          ))}
        </div>
      </div>
        </>
      )}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
        style={{ display: 'none' }}
        onChange={onPickImage}
      />
    </div>
  );
}
