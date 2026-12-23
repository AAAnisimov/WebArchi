import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { EditorStore } from '../collab/editorStore';
import {
  ELEMENT_TYPES,
  LAYERS,
  RELATIONSHIP_TYPES,
  elementLayer,
  elementTypeDef,
} from '../model/archimate';
import {
  canNestNodes,
  collectNodeDescendants,
  findNodeForElement,
  folderOptions,
  isFolderWithin,
  reverseRelationshipDirection,
  syncContainment,
} from '../model/actions';
import {
  C4_ELEMENT_TYPES,
  c4TypeDef,
  effectiveC4Technology,
  effectiveC4Type,
} from '../model/c4';
import type { Primitive } from '../model/ops';
import type {
  ArchiElement,
  ArchiRelationship,
  DiagramEdge,
  DiagramNode,
  DiagramView,
  ModelProperty,
  ModelState,
} from '../model/state';
import {
  getValidRelationshipIds,
  isUndirectedRelationshipType,
  isValidRelationship,
} from '../model/validation';
import { FONT_FAMILIES, effectiveFont } from '../model/font';
import {
  TEXT_ALIGNMENTS,
  VERTICAL_TEXT_ALIGNMENTS,
  defaultVerticalTextAlignment,
  effectiveTextAlignment,
  effectiveVerticalTextAlignment,
} from '../model/alignment';
import { VIEWPOINTS, getViewpoint, isConceptAllowedByViewpoint } from '../model/viewpoints';
import { renderMarkdown } from '../report/markdown';
import { ArchiIcon } from './icons';
import type { TreeSelection } from './types';

interface InspectorProps {
  store: EditorStore;
  model: ModelState;
  view: DiagramView | null;
  currentViewId: string | null;
  selection: string[];
  treeSelection: TreeSelection | null;
  canEdit: boolean;
  onAddElementToView: (elementId: string) => void;
  onCreateElementDiagram: (elementId: string) => void;
  onFindInElementTree: (elementId: string) => void;
  onRemoveFromDiagram: () => void;
  onDuplicateSelection: () => void;
  onDeleteElementFromModel: (elementId: string) => void;
  onDeleteRelationship: (relationshipId: string) => void;
  onDeleteView: (viewId: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onNotice?: (message: string) => void;
}

function CommitInput({
  value,
  onCommit,
  disabled,
  placeholder,
  list,
}: {
  value: string;
  onCommit: (next: string) => void;
  disabled?: boolean;
  placeholder?: string;
  list?: string;
}) {
  const [local, setLocal] = useState(value);
  const focusedRef = useRef(false);
  useEffect(() => {
    if (!focusedRef.current) setLocal(value);
  }, [value]);
  return (
    <input
      className="input"
      value={local}
      disabled={disabled}
      placeholder={placeholder}
      list={list}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={(e) => setLocal(e.target.value)}
      onBlur={() => {
        focusedRef.current = false;
        if (local !== value) onCommit(local);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setLocal(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function CommitTextarea({
  value,
  onCommit,
  disabled,
  placeholder,
  rows = 4,
}: {
  value: string;
  onCommit: (next: string) => void;
  disabled?: boolean;
  placeholder?: string;
  rows?: number;
}) {
  const [local, setLocal] = useState(value);
  const focusedRef = useRef(false);
  useEffect(() => {
    if (!focusedRef.current) setLocal(value);
  }, [value]);
  return (
    <textarea
      className="textarea"
      rows={rows}
      value={local}
      disabled={disabled}
      placeholder={placeholder}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={(e) => setLocal(e.target.value)}
      onBlur={() => {
        focusedRef.current = false;
        if (local !== value) onCommit(local);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setLocal(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function DocumentationPreview({ text }: { text?: string }) {
  if (!text || !text.trim()) return null;
  return <div className="markdown-preview" dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;
}

function CommitNumber({
  value,
  onCommit,
  disabled,
  min = 1,
  max = 100000,
}: {
  value: number;
  onCommit: (next: number) => void;
  disabled?: boolean;
  min?: number;
  max?: number;
}) {
  const [local, setLocal] = useState(String(value));
  const focusedRef = useRef(false);
  useEffect(() => {
    if (!focusedRef.current) setLocal(String(value));
  }, [value]);
  const commit = (raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      setLocal(String(value));
      return;
    }
    const clamped = Math.max(min, Math.min(max, Math.round(parsed)));
    setLocal(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };
  return (
    <input
      className="input"
      type="number"
      value={local}
      min={min}
      max={max}
      disabled={disabled}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={(e) => setLocal(e.target.value)}
      onBlur={() => {
        focusedRef.current = false;
        commit(local);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setLocal(String(value));
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="inspector-field">
      <span className="inspector-label">{label}</span>
      {children}
    </label>
  );
}

function hexColor(value: string | undefined, fallback: string): string {
  const candidate = value ?? fallback;
  if (/^#[0-9a-fA-F]{6}$/.test(candidate)) return candidate;
  if (/^#[0-9a-fA-F]{8}$/.test(candidate)) return `#${candidate.slice(3)}`;
  if (/^#[0-9a-fA-F]{3}$/.test(candidate)) {
    return `#${candidate[1]}${candidate[1]}${candidate[2]}${candidate[2]}${candidate[3]}${candidate[3]}`;
  }
  return /^#[0-9a-fA-F]{6}$/.test(fallback) ? fallback : '#ffffff';
}

function PropertiesEditor({
  properties,
  onChange,
  disabled,
}: {
  properties?: ModelProperty[];
  onChange: (next: ModelProperty[]) => void;
  disabled?: boolean;
}) {
  const list = properties ?? [];
  return (
    <div className="inspector-field">
      <span className="inspector-label">Свойства</span>
      {list.length === 0 && <span className="muted small">Нет свойств</span>}
      {list.map((prop, index) => (
        <div className="property-row" key={index}>
          <CommitInput
            value={prop.key}
            disabled={disabled}
            placeholder="Ключ"
            onCommit={(key) => onChange(list.map((item, i) => (i === index ? { ...item, key } : item)))}
          />
          <CommitInput
            value={prop.value}
            disabled={disabled}
            placeholder="Значение"
            onCommit={(value) => onChange(list.map((item, i) => (i === index ? { ...item, value } : item)))}
          />
          {!disabled && (
            <button
              type="button"
              className="icon-btn danger"
              title="Удалить свойство"
              onClick={() => onChange(list.filter((_, i) => i !== index))}
            >
              ✕
            </button>
          )}
        </div>
      ))}
      {!disabled && (
        <button
          type="button"
          className="btn btn-sm btn-outline"
          onClick={() => onChange([...list, { key: '', value: '' }])}
        >
          + Добавить свойство
        </button>
      )}
    </div>
  );
}

export function Inspector({
  store,
  model,
  view,
  currentViewId,
  selection,
  treeSelection,
  canEdit,
  onAddElementToView,
  onCreateElementDiagram,
  onFindInElementTree,
  onRemoveFromDiagram,
  onDuplicateSelection,
  onDeleteElementFromModel,
  onDeleteRelationship,
  onDeleteView,
  onDeleteFolder,
  onNotice,
}: InspectorProps) {
  const patch = (primitives: Primitive[], label = 'Изменение') => {
    store.submit(primitives, label);
  };

  const patchElement = (id: string, data: Record<string, unknown>) =>
    patch([{ op: 'patch', kind: 'element', id, data }], 'Изменение элемента');
  const patchRelationship = (id: string, data: Record<string, unknown>) =>
    patch([{ op: 'patch', kind: 'relationship', id, data }], 'Изменение связи');
  const patchView = (id: string, data: Record<string, unknown>) =>
    patch([{ op: 'patch', kind: 'view', id, data }], 'Изменение диаграммы');
  const patchMeta = (data: Record<string, unknown>) =>
    patch([{ op: 'patch', kind: 'meta', data }], 'Изменение модели');
  const patchNode = (viewId: string, nodeId: string, data: Record<string, unknown>) =>
    patch([{ op: 'patch', kind: 'node', viewId, id: nodeId, data }], 'Изменение оформления');
  const unsetNode = (viewId: string, nodeId: string, keys: string[]) =>
    patch([{ op: 'unset', kind: 'node', viewId, id: nodeId, keys }], 'Изменение оформления');
  const patchEdge = (viewId: string, edgeId: string, data: Record<string, unknown>) =>
    patch([{ op: 'patch', kind: 'edge', viewId, id: edgeId, data }], 'Изменение оформления связи');
  const unsetEdge = (viewId: string, edgeId: string, keys: string[]) =>
    patch([{ op: 'unset', kind: 'edge', viewId, id: edgeId, keys }], 'Изменение оформления связи');

  const changeFolder = (kind: 'element' | 'relationship' | 'view', id: string, folderId: string) => {
    if (folderId) {
      patch([{ op: 'patch', kind, id, data: { folderId } }], 'Перемещение в папку');
    } else {
      patch([{ op: 'unset', kind, id, keys: ['folderId'] }], 'Перемещение в корень модели');
    }
  };

  const renderFolderSelect = (
    kind: 'element' | 'relationship' | 'view',
    id: string,
    currentFolderId: string | undefined,
  ) => {
    const options = folderOptions(model);
    const current = currentFolderId && model.folders[currentFolderId] ? currentFolderId : '';
    return (
      <Field label="Папка">
        <select
          className="select"
          value={current}
          disabled={!canEdit}
          onChange={(e) => changeFolder(kind, id, e.target.value)}
        >
          <option value="">Корень модели</option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
    );
  };

  const renderElement = (element: ArchiElement, origin: 'node' | 'tree') => {
    const def = elementTypeDef(element.type);
    const layer = elementLayer(element.type);
    const nodeId = view ? findNodeForElement(view, element.id) : null;
    return (
      <>
        <div className="inspector-header">
          <span className="inspector-icon" style={{ color: layer.stroke }}>
            <svg width="20" height="20" viewBox="0 0 24 24">
              <ArchiIcon kind={def.icon} color={layer.stroke} />
            </svg>
          </span>
          <div>
            <div className="inspector-kind">Элемент · {layer.label}</div>
            <div className="inspector-title">{def.label}</div>
          </div>
        </div>
        {origin === 'node' && view?.viewpoint && !isConceptAllowedByViewpoint(view.viewpoint, element.type) && (
          <div className="hint-block warning-block">
            Тип элемента не входит в точку зрения диаграммы «{getViewpoint(view.viewpoint)?.name ?? view.viewpoint}».
          </div>
        )}
        <Field label="Название">
          <CommitInput
            value={element.name}
            disabled={!canEdit}
            onCommit={(name) => patchElement(element.id, { name })}
          />
        </Field>
        <Field label="Тип ArchiMate">
          <select
            className="select"
            value={element.type}
            disabled={!canEdit}
            onChange={(e) => patchElement(element.id, { type: e.target.value })}
          >
            {LAYERS.map((layerDef) => {
              const types = ELEMENT_TYPES.filter((t) => t.layer === layerDef.id);
              if (types.length === 0) return null;
              return (
                <optgroup key={layerDef.id} label={layerDef.label}>
                  {types.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
        </Field>
        <Field label="Документация">
          <CommitTextarea
            value={element.documentation ?? ''}
            disabled={!canEdit}
            placeholder="Описание элемента…"
            onCommit={(documentation) => patchElement(element.id, { documentation })}
          />
        </Field>
        <DocumentationPreview text={element.documentation} />
        {renderFolderSelect('element', element.id, element.folderId)}
        <PropertiesEditor
          properties={element.properties}
          disabled={!canEdit}
          onChange={(properties) => patchElement(element.id, { properties })}
        />
        {(origin === 'node' || canEdit) && (
          <div className="inspector-actions">
            {origin === 'node' && (
              <button
                className="btn btn-sm btn-outline"
                title="Найти этот объект в дереве элементов модели"
                onClick={() => onFindInElementTree(element.id)}
              >
                Найти в дереве
              </button>
            )}
            {canEdit && (
              <>
                <button
                  className="btn btn-sm btn-outline"
                  title="Создать диаграмму с элементом и выбранными типами напрямую связанных объектов"
                  onClick={() => onCreateElementDiagram(element.id)}
                >
                  Диаграмма по элементу
                </button>
                {origin === 'node' ? (
                  <>
                    <button className="btn btn-sm btn-outline" onClick={onRemoveFromDiagram}>
                      Убрать с диаграммы
                    </button>
                    <button
                      className="btn btn-sm btn-danger-ghost"
                      onClick={() => {
                        if (
                          window.confirm(
                            `Удалить элемент «${element.name}» из модели со всеми связями и представлениями на диаграммах?`,
                          )
                        ) {
                          onDeleteElementFromModel(element.id);
                        }
                      }}
                    >
                      Удалить из модели
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="btn btn-sm btn-outline"
                      disabled={!view || Boolean(nodeId)}
                      title={
                        !view
                          ? 'Сначала создайте или откройте диаграмму'
                          : nodeId
                            ? 'Элемент уже есть на текущей диаграмме'
                            : 'Добавить элемент на текущую диаграмму'
                      }
                      onClick={() => onAddElementToView(element.id)}
                    >
                      {nodeId ? 'Уже на диаграмме' : 'Добавить на диаграмму'}
                    </button>
                    <button
                      className="btn btn-sm btn-danger-ghost"
                      onClick={() => {
                        if (
                          window.confirm(
                            `Удалить элемент «${element.name}» из модели со всеми связями и представлениями на диаграммах?`,
                          )
                        ) {
                          onDeleteElementFromModel(element.id);
                        }
                      }}
                    >
                      Удалить из модели
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        )}
      </>
    );
  };

  const renderRelationship = (relationship: ArchiRelationship, origin: 'edge' | 'tree', edge?: DiagramEdge) => {
    const source = model.elements[relationship.sourceId];
    const target = model.elements[relationship.targetId];
    const validTypes = getValidRelationshipIds(source?.type, target?.type);
    const currentTypeValid = validTypes === null || validTypes.includes(relationship.type);
    const directed = !isUndirectedRelationshipType(relationship.type);
    const reverseAllowed =
      Boolean(source && target && directed) &&
      isValidRelationship(target?.type, source?.type, relationship.type);
    const edgeFont = edge ? effectiveFont(edge, 11) : effectiveFont({}, 11);
    const edgeAlignment = edge ? effectiveTextAlignment(edge, 2) : 2;
    return (
      <>
        <div className="inspector-header">
          <span className="inspector-kind">Связь</span>
        </div>
        <div className="relation-endpoints">
          <span>{source?.name ?? 'Элемент удалён'}</span>
          <span className="arrow">→</span>
          <span>{target?.name ?? 'Элемент удалён'}</span>
        </div>
        {canEdit && directed && (
          <div className="inspector-actions">
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={!reverseAllowed}
              title={
                reverseAllowed
                  ? 'Поменять местами источник и цель связи на всех диаграммах'
                  : 'Обратное направление недоступно для этих типов объектов по нотации ArchiMate'
              }
              onClick={() => {
                if (!reverseAllowed) return;
                const primitives = reverseRelationshipDirection(model, relationship.id);
                if (primitives.length > 0) patch(primitives, 'Смена направления связи');
              }}
            >
              Сменить направление
            </button>
          </div>
        )}
        <Field label="Название">
          <CommitInput
            value={relationship.name ?? ''}
            disabled={!canEdit}
            placeholder="Необязательно"
            onCommit={(name) => patchRelationship(relationship.id, { name })}
          />
        </Field>
        <Field label="Тип связи">
          <select
            className="select"
            value={relationship.type}
            disabled={!canEdit}
            onChange={(e) => patchRelationship(relationship.id, { type: e.target.value })}
          >
            {RELATIONSHIP_TYPES.map((type) => {
              const allowed = validTypes === null || validTypes.includes(type.id);
              return (
                <option key={type.id} value={type.id} disabled={!allowed && type.id !== relationship.type}>
                  {type.label}
                  {validTypes !== null && !allowed ? ' — недопустима' : ''}
                </option>
              );
            })}
          </select>
        </Field>
        {!currentTypeValid && (
          <div className="error-text small">
            Этот тип связи отсутствует в матрице ArchiMate для выбранной пары элементов.
          </div>
        )}
        <Field label="Документация">
          <CommitTextarea
            value={relationship.documentation ?? ''}
            disabled={!canEdit}
            placeholder="Описание связи…"
            onCommit={(documentation) => patchRelationship(relationship.id, { documentation })}
          />
        </Field>
        <DocumentationPreview text={relationship.documentation} />
        {renderFolderSelect('relationship', relationship.id, relationship.folderId)}
        <PropertiesEditor
          properties={relationship.properties}
          disabled={!canEdit}
          onChange={(properties) => patchRelationship(relationship.id, { properties })}
        />
        {edge && view && (
          <>
            <div className="inspector-header">
              <div>
                <div className="inspector-kind">Оформление связи</div>
                <div className="inspector-title">Линия и подпись</div>
              </div>
            </div>
            <Field label="Цвет линии">
              <div className="color-row">
                <input
                  type="color"
                  className="color-input"
                  disabled={!canEdit}
                  value={hexColor(edge.lineColor, '#3f4756')}
                  onChange={(e) => patchEdge(view.id, edge.id, { lineColor: e.target.value })}
                />
                <span className="muted small">{edge.lineColor ?? 'по умолчанию'}</span>
                {canEdit && edge.lineColor && (
                  <button
                    type="button"
                    className="icon-btn"
                    title="Сбросить цвет линии"
                    onClick={() => unsetEdge(view.id, edge.id, ['lineColor'])}
                  >
                    ✕
                  </button>
                )}
              </div>
            </Field>
            <Field label="Толщина линии (px)">
              <CommitNumber
                value={Math.round(edge.lineWidth ?? 2)}
                min={1}
                max={12}
                disabled={!canEdit}
                onCommit={(lineWidth) => patchEdge(view.id, edge.id, { lineWidth })}
              />
            </Field>
            <Field label="Цвет подписи">
              <div className="color-row">
                <input
                  type="color"
                  className="color-input"
                  disabled={!canEdit}
                  value={hexColor(edge.fontColor, '#263041')}
                  onChange={(e) => patchEdge(view.id, edge.id, { fontColor: e.target.value })}
                />
                <span className="muted small">{edge.fontColor ?? 'по умолчанию'}</span>
                {canEdit && edge.fontColor && (
                  <button
                    type="button"
                    className="icon-btn"
                    title="Сбросить цвет подписи"
                    onClick={() => unsetEdge(view.id, edge.id, ['fontColor'])}
                  >
                    ✕
                  </button>
                )}
              </div>
            </Field>
            <Field label="Семейство шрифта">
              <CommitInput
                value={edgeFont.family ?? ''}
                list="archi-font-families"
                disabled={!canEdit}
                placeholder="По умолчанию"
                onCommit={(value) => {
                  const family = value.trim();
                  if (family) {
                    patchEdge(view.id, edge.id, { fontFamily: family });
                  } else {
                    unsetEdge(view.id, edge.id, ['fontFamily']);
                  }
                }}
              />
            </Field>
            <Field label="Размер шрифта (px)">
              <CommitNumber
                value={Math.round(edgeFont.size)}
                min={6}
                max={96}
                disabled={!canEdit}
                onCommit={(fontSize) => patchEdge(view.id, edge.id, { fontSize })}
              />
            </Field>
            <Field label="Выравнивание текста">
              <select
                className="select"
                value={edgeAlignment}
                disabled={!canEdit}
                onChange={(e) => patchEdge(view.id, edge.id, { textAlignment: Number(e.target.value) })}
              >
                {TEXT_ALIGNMENTS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Начертание">
              <div className="checkbox-row">
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={edgeFont.bold}
                    onChange={(e) => patchEdge(view.id, edge.id, { fontBold: e.target.checked })}
                  />
                  Полужирный
                </label>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={edgeFont.italic}
                    onChange={(e) => patchEdge(view.id, edge.id, { fontItalic: e.target.checked })}
                  />
                  Курсив
                </label>
              </div>
            </Field>
            {canEdit &&
              (edge.fontSize != null ||
                edge.fontBold != null ||
                edge.fontItalic != null ||
                edge.fontFamily != null) && (
                <div className="inspector-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() =>
                      unsetEdge(view.id, edge.id, ['fontSize', 'fontBold', 'fontItalic', 'fontFamily'])
                    }
                  >
                    Сбросить шрифт
                  </button>
                </div>
              )}
            <datalist id="archi-font-families">
              {FONT_FAMILIES.map((family) => (
                <option key={family} value={family} />
              ))}
            </datalist>
          </>
        )}
        {canEdit && (
          <div className="inspector-actions">
            {origin === 'edge' && (
              <button className="btn btn-sm btn-outline" onClick={onRemoveFromDiagram}>
                Убрать с диаграммы
              </button>
            )}
            <button
              className="btn btn-sm btn-danger-ghost"
              onClick={() => {
                if (window.confirm('Удалить связь из модели? Она исчезнет со всех диаграмм.')) {
                  onDeleteRelationship(relationship.id);
                }
              }}
            >
              Удалить связь из модели
            </button>
          </div>
        )}
      </>
    );
  };

  const renderView = (viewId: string) => {
    const viewData = model.views[viewId];
    if (!viewData) return null;
    return (
      <>
        <div className="inspector-header">
          <div>
            <div className="inspector-kind">Диаграмма</div>
            <div className="inspector-title">{viewData.name}</div>
          </div>
        </div>
        <Field label="Название">
          <CommitInput
            value={viewData.name}
            disabled={!canEdit}
            onCommit={(name) => patchView(viewId, { name })}
          />
        </Field>
        <Field label="Документация">
          <CommitTextarea
            value={viewData.documentation ?? ''}
            disabled={!canEdit}
            placeholder="Описание диаграммы…"
            onCommit={(documentation) => patchView(viewId, { documentation })}
          />
        </Field>
        <DocumentationPreview text={viewData.documentation} />
        {renderFolderSelect('view', viewId, viewData.folderId)}
        {viewData.kind !== 'sketch' && (
          <>
            <Field label="Точка зрения">
              <select
                className="select"
                value={viewData.viewpoint ?? ''}
                disabled={!canEdit}
                onChange={(e) => patchView(viewId, { viewpoint: e.target.value })}
              >
                <option value="">Не задана (все элементы)</option>
                {VIEWPOINTS.map((vp) => (
                  <option key={vp.id} value={vp.id}>
                    {vp.name}
                  </option>
                ))}
                {viewData.viewpoint && !VIEWPOINTS.some((vp) => vp.id === viewData.viewpoint) && (
                  <option value={viewData.viewpoint}>Устаревшая точка зрения: {viewData.viewpoint}</option>
                )}
              </select>
            </Field>
            {viewData.viewpoint && (
              <p className="muted small">
                Точка зрения ограничивает палитру и добавление элементов; уже размещённые объекты не
                удаляются.
              </p>
            )}
          </>
        )}
        <PropertiesEditor
          properties={viewData.properties}
          disabled={!canEdit}
          onChange={(properties) => patchView(viewId, { properties })}
        />
        {canEdit && (
          <div className="inspector-actions">
            <button
              className="btn btn-sm btn-danger-ghost"
              onClick={() => {
                if (window.confirm(`Удалить диаграмму «${viewData.name}»? Элементы модели останутся.`)) {
                  onDeleteView(viewId);
                }
              }}
            >
              Удалить диаграмму
            </button>
          </div>
        )}
      </>
    );
  };

  const renderModel = () => (
    <>
      <div className="inspector-header">
        <div>
          <div className="inspector-kind">Модель</div>
          <div className="inspector-title">{model.meta.name}</div>
        </div>
      </div>
      <Field label="Название модели">
        <CommitInput
          value={model.meta.name ?? ''}
          disabled={!canEdit}
          onCommit={(name) => patchMeta({ name })}
        />
      </Field>
      <Field label="Документация модели">
        <CommitTextarea
          value={model.meta.documentation ?? ''}
          disabled={!canEdit}
          placeholder="Описание модели…"
          onCommit={(documentation) => patchMeta({ documentation })}
        />
      </Field>
      <DocumentationPreview text={model.meta.documentation} />
      <PropertiesEditor
        properties={model.meta.properties}
        disabled={!canEdit}
        onChange={(properties) => patchMeta({ properties })}
      />
    </>
  );

  const renderNodeStyle = (node: DiagramNode) => {
    if (!view) return null;
    const element = node.elementId ? model.elements[node.elementId] : undefined;
    const layer = elementLayer(element?.type);
    const nodeKind = node.kind ?? 'element';
    const defaultFontSize = nodeKind === 'note' || nodeKind === 'sticky' ? 12 : 13;
    const defaultBold = nodeKind !== 'note' && nodeKind !== 'sticky';
    const nodeFont = effectiveFont(node, defaultFontSize, defaultBold);
    const defaultAlignment = nodeKind === 'group' || nodeKind === 'note' || nodeKind === 'sticky' ? 1 : 2;
    const nodeAlignment = effectiveTextAlignment(node, defaultAlignment);
    const nodeVerticalAlignment = effectiveVerticalTextAlignment(node, defaultVerticalTextAlignment(nodeKind));
    const fallbackTextColor =
      nodeKind === 'note'
        ? '#3f3f3f'
        : nodeKind === 'sticky'
          ? '#3f3f3f'
          : nodeKind === 'group'
            ? '#4b5563'
            : nodeKind === 'reference'
              ? '#374151'
              : nodeKind === 'sketchActor'
                ? '#5a4b1a'
                : layer.text;
    return (
      <>
        <div className="inspector-header">
          <div>
            <div className="inspector-kind">Представление на диаграмме</div>
            <div className="inspector-title">Оформление</div>
          </div>
        </div>
        <Field label="Цвет заливки">
          <div className="color-row">
            <input
              type="color"
              className="color-input"
              disabled={!canEdit}
              value={hexColor(node.fillColor, layer.fill)}
              onChange={(e) => patchNode(view.id, node.id, { fillColor: e.target.value })}
            />
            <span className="muted small">{node.fillColor ?? 'по умолчанию'}</span>
            {canEdit && node.fillColor && (
              <button
                type="button"
                className="icon-btn"
                title="Сбросить цвет заливки"
                onClick={() => unsetNode(view.id, node.id, ['fillColor'])}
              >
                ✕
              </button>
            )}
          </div>
        </Field>
        <Field label="Цвет обводки">
          <div className="color-row">
            <input
              type="color"
              className="color-input"
              disabled={!canEdit}
              value={hexColor(node.lineColor, layer.stroke)}
              onChange={(e) => patchNode(view.id, node.id, { lineColor: e.target.value })}
            />
            <span className="muted small">{node.lineColor ?? 'по умолчанию'}</span>
            {canEdit && node.lineColor && (
              <button
                type="button"
                className="icon-btn"
                title="Сбросить цвет обводки"
                onClick={() => unsetNode(view.id, node.id, ['lineColor'])}
              >
                ✕
              </button>
            )}
          </div>
        </Field>
        <Field label="Цвет текста">
          <div className="color-row">
            <input
              type="color"
              className="color-input"
              disabled={!canEdit}
              value={hexColor(node.fontColor, fallbackTextColor)}
              onChange={(e) => patchNode(view.id, node.id, { fontColor: e.target.value })}
            />
            <span className="muted small">{node.fontColor ?? 'по умолчанию'}</span>
            {canEdit && node.fontColor && (
              <button
                type="button"
                className="icon-btn"
                title="Сбросить цвет текста"
                onClick={() => unsetNode(view.id, node.id, ['fontColor'])}
              >
                ✕
              </button>
            )}
          </div>
        </Field>
        <Field label="Семейство шрифта">
          <CommitInput
            value={nodeFont.family ?? ''}
            list="archi-font-families"
            disabled={!canEdit}
            placeholder="По умолчанию"
            onCommit={(value) => {
              const family = value.trim();
              if (family) {
                patchNode(view.id, node.id, { fontFamily: family });
              } else {
                unsetNode(view.id, node.id, ['fontFamily']);
              }
            }}
          />
        </Field>
        <Field label="Размер шрифта (px)">
          <CommitNumber
            value={Math.round(nodeFont.size)}
            min={6}
            max={96}
            disabled={!canEdit}
            onCommit={(fontSize) => patchNode(view.id, node.id, { fontSize })}
          />
        </Field>
        <Field label="Выравнивание текста">
          <select
            className="select"
            value={nodeAlignment}
            disabled={!canEdit}
            onChange={(e) => patchNode(view.id, node.id, { textAlignment: Number(e.target.value) })}
          >
            {TEXT_ALIGNMENTS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Вертикальное выравнивание">
          <select
            className="select"
            value={nodeVerticalAlignment}
            disabled={!canEdit}
            onChange={(e) =>
              patchNode(view.id, node.id, { verticalTextAlignment: e.target.value })
            }
          >
            {VERTICAL_TEXT_ALIGNMENTS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Начертание">
          <div className="checkbox-row">
            <label className="checkbox-label">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={nodeFont.bold}
                onChange={(e) => patchNode(view.id, node.id, { fontBold: e.target.checked })}
              />
              Полужирный
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={nodeFont.italic}
                onChange={(e) => patchNode(view.id, node.id, { fontItalic: e.target.checked })}
              />
              Курсив
            </label>
          </div>
        </Field>
        {canEdit &&
          (node.fontSize != null ||
            node.fontBold != null ||
            node.fontItalic != null ||
            node.fontFamily != null) && (
            <div className="inspector-actions">
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() =>
                  unsetNode(view.id, node.id, ['fontSize', 'fontBold', 'fontItalic', 'fontFamily'])
                }
              >
                Сбросить шрифт
              </button>
            </div>
          )}
        <datalist id="archi-font-families">
          {FONT_FAMILIES.map((family) => (
            <option key={family} value={family} />
          ))}
        </datalist>
        <Field label="Толщина линий (px)">
          <CommitNumber
            value={Math.round(node.lineWidth ?? 1.4)}
            min={1}
            max={12}
            disabled={!canEdit}
            onCommit={(lineWidth) => patchNode(view.id, node.id, { lineWidth })}
          />
        </Field>
        <Field label="Непрозрачность (0–255)">
          <CommitNumber
            value={Math.round(node.alpha ?? 255)}
            min={0}
            max={255}
            disabled={!canEdit}
            onCommit={(alpha) => patchNode(view.id, node.id, { alpha })}
          />
        </Field>
        <Field label="Ширина (px)">
          <CommitNumber
            value={Math.round(node.w)}
            min={40}
            max={4000}
            disabled={!canEdit}
            onCommit={(w) => patchNode(view.id, node.id, { w })}
          />
        </Field>
        <Field label="Высота (px)">
          <CommitNumber
            value={Math.round(node.h)}
            min={30}
            max={4000}
            disabled={!canEdit}
            onCommit={(h) => patchNode(view.id, node.id, { h })}
          />
        </Field>
      </>
    );
  };

  const renderFolder = (folderId: string) => {
    const folder = model.folders[folderId];
    if (!folder) return null;
    const parentOptions = folderOptions(model).filter(
      (option) => option.id !== folderId && !isFolderWithin(model, option.id, folderId),
    );
    const parentValue = folder.parentId && model.folders[folder.parentId] ? folder.parentId : '';
    return (
      <>
        <div className="inspector-header">
          <div>
            <div className="inspector-kind">Папка{folder.type ? ` · ${folder.type}` : ''}</div>
            <div className="inspector-title">{folder.name}</div>
          </div>
        </div>
        <Field label="Название">
          <CommitInput
            value={folder.name}
            disabled={!canEdit}
            onCommit={(name) => patch([{ op: 'patch', kind: 'folder', id: folderId, data: { name } }], 'Переименование папки')}
          />
        </Field>
        <Field label="Родительская папка">
          <select
            className="select"
            value={parentValue}
            disabled={!canEdit}
            onChange={(e) => {
              const value = e.target.value;
              if (value) {
                patch([{ op: 'patch', kind: 'folder', id: folderId, data: { parentId: value } }], 'Перемещение папки');
              } else {
                patch([{ op: 'unset', kind: 'folder', id: folderId, keys: ['parentId'] }], 'Перемещение папки');
              }
            }}
          >
            <option value="">Корень модели</option>
            {parentOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
        {canEdit && (
          <div className="inspector-actions">
            <button
              className="btn btn-sm btn-danger-ghost"
              onClick={() => {
                if (window.confirm(`Удалить папку «${folder.name}» со всем содержимым?`)) {
                  onDeleteFolder(folderId);
                }
              }}
            >
              Удалить папку
            </button>
          </div>
        )}
      </>
    );
  };

  const panelHeader = (kindLabel: string, title: string) => (
    <div className="inspector-header">
      <div>
        <div className="inspector-kind">{kindLabel}</div>
        <div className="inspector-title">{title}</div>
      </div>
    </div>
  );

  const renderParentSelect = (node: DiagramNode) => {
    if (!view) return null;
    const allNodes = view.nodes ?? {};
    const descendants = collectNodeDescendants(allNodes, [node.id]);
    const candidates = Object.values(allNodes).filter((candidate) => {
      if (candidate.id === node.id || descendants.has(candidate.id)) return false;
      const candidateKind = candidate.kind ?? 'element';
      return candidateKind === 'group' || candidateKind === 'sticky' || candidateKind === 'element';
    });
    const currentParent = node.parentId && allNodes[node.parentId] ? node.parentId : '';
    return (
      <Field label="Родительский объект">
        <select
          className="select"
          value={currentParent}
          disabled={!canEdit}
          onChange={(e) => {
            const value = e.target.value;
            const parentCandidate = value ? allNodes[value] : undefined;
            if (parentCandidate) {
              const check = canNestNodes(model, parentCandidate, node);
              if (!check.allowed) {
                onNotice?.(check.message ?? 'Вложение недопустимо по нотации ArchiMate');
                return;
              }
            }
            const primitives = syncContainment(model, view.id, node.id, value || null);
            if (primitives.length > 0) {
              patch(primitives, value ? 'Вложение объекта' : 'Извлечение объекта');
            }
          }}
        >
          <option value="">Корень диаграммы</option>
          {candidates.map((candidate) => {
            const candidateKind = candidate.kind ?? 'element';
            const label =
              candidateKind === 'group'
                ? `Группа: ${candidate.name || 'без имени'}`
                : candidateKind === 'sticky'
                  ? `Стикер: ${(candidate.text ?? '').trim().slice(0, 24) || 'без текста'}`
                  : model.elements[candidate.elementId ?? '']?.name ?? 'Элемент модели';
            const allowed = canNestNodes(model, candidate, node).allowed;
            return (
              <option key={candidate.id} value={candidate.id} disabled={!allowed}>
                {label}
                {allowed ? '' : ' (недопустимо по ArchiMate)'}
              </option>
            );
          })}
        </select>
      </Field>
    );
  };

  const selectedNodes = selection.filter((id) => view?.nodes?.[id]);
  const selectedEdges = selection.filter((id) => view?.edges?.[id]);

  let body: ReactNode = null;
  if (selection.length > 1) {
    body = (
      <>
        <div className="inspector-header">
          <div>
            <div className="inspector-kind">Выделение</div>
            <div className="inspector-title">Объектов: {selection.length}</div>
          </div>
        </div>
        <p className="muted small">
          Показаны объекты выделения ({selectedNodes.length} элем. и {selectedEdges.length} связей).
          Правка свойств доступна при выборе одного объекта.
        </p>
        {canEdit && (
          <div className="inspector-actions">
            <button className="btn btn-sm btn-outline" onClick={onRemoveFromDiagram}>
              Убрать с диаграммы
            </button>
          </div>
        )}
      </>
    );
  } else if (selectedNodes.length === 1) {
    const node = view!.nodes[selectedNodes[0]];
    const nodeKind = node.kind ?? 'element';
    if (nodeKind === 'note' || nodeKind === 'sticky') {
      body = (
        <>
          {panelHeader('Объект диаграммы', nodeKind === 'sticky' ? 'Стикер' : 'Заметка')}
          <Field label="Текст заметки">
            <CommitTextarea
              value={node.text ?? ''}
              disabled={!canEdit}
              placeholder="Текст заметки…"
              onCommit={(text) => patchNode(view!.id, node.id, { text })}
            />
          </Field>
          {renderParentSelect(node)}
          {renderNodeStyle(node)}
          {canEdit && (
            <div className="inspector-actions">
              <button className="btn btn-sm btn-outline" onClick={onRemoveFromDiagram}>
                Убрать с диаграммы
              </button>
            </div>
          )}
        </>
      );
    } else if (nodeKind === 'sketchActor') {
      body = (
        <>
          {panelHeader('Объект диаграммы', 'Персонаж (Sketch)')}
          <Field label="Имя персонажа">
            <CommitInput
              value={node.name ?? ''}
              disabled={!canEdit}
              onCommit={(name) => patchNode(view!.id, node.id, { name })}
            />
          </Field>
          {renderParentSelect(node)}
          {renderNodeStyle(node)}
          {canEdit && (
            <div className="inspector-actions">
              <button className="btn btn-sm btn-outline" onClick={onRemoveFromDiagram}>
                Убрать с диаграммы
              </button>
            </div>
          )}
        </>
      );
    } else if (nodeKind === 'image') {
      const image = node.imagePath ? model.images?.[node.imagePath] : undefined;
      body = (
        <>
          {panelHeader('Объект диаграммы', 'Изображение')}
          <div className="relation-endpoints">
            <span>{image?.name || node.imagePath || 'Изображение'}</span>
          </div>
          {renderParentSelect(node)}
          {renderNodeStyle(node)}
          {canEdit && (
            <div className="inspector-actions">
              <button className="btn btn-sm btn-outline" onClick={onRemoveFromDiagram}>
                Убрать с диаграммы
              </button>
            </div>
          )}
        </>
      );
    } else if (nodeKind === 'group') {
      body = (
        <>
          {panelHeader('Объект диаграммы', `Группа${node.name ? ` · ${node.name}` : ''}`)}
          <Field label="Название группы">
            <CommitInput
              value={node.name ?? ''}
              disabled={!canEdit}
              onCommit={(name) => patchNode(view!.id, node.id, { name })}
            />
          </Field>
          {renderParentSelect(node)}
          {renderNodeStyle(node)}
          {canEdit && (
            <div className="inspector-actions">
              <button
                className="btn btn-sm btn-outline"
                onClick={() => {
                  if (window.confirm('Убрать группу с диаграммы вместе с вложенными объектами?')) {
                    onRemoveFromDiagram();
                  }
                }}
              >
                Убрать с диаграммы
              </button>
            </div>
          )}
        </>
      );
    } else if (nodeKind === 'reference') {
      const target = node.referencedViewId ? model.views[node.referencedViewId] : undefined;
      body = (
        <>
          {panelHeader('Объект диаграммы', 'Ссылка на диаграмму')}
          <div className="relation-endpoints">
            <span>{target?.name ?? 'Диаграмма не найдена'}</span>
          </div>
          {renderParentSelect(node)}
          {renderNodeStyle(node)}
          {canEdit && (
            <div className="inspector-actions">
              <button className="btn btn-sm btn-outline" onClick={onRemoveFromDiagram}>
                Убрать с диаграммы
              </button>
            </div>
          )}
        </>
      );
    } else {
      const element = node.elementId ? model.elements[node.elementId] : undefined;
      body = element ? (
        <>
          {view?.kind === 'c4' && (
            <>
              {panelHeader('C4-представление', c4TypeDef(effectiveC4Type(node, element)).label)}
              <Field label="Тип C4">
                <select
                  className="select"
                  value={effectiveC4Type(node, element)}
                  disabled={!canEdit}
                  onChange={(e) =>
                    patchNode(view!.id, node.id, { c4Type: e.target.value })
                  }
                >
                  {C4_ELEMENT_TYPES.map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Технология C4">
                <CommitInput
                  value={effectiveC4Technology(node, element) ?? ''}
                  disabled={!canEdit}
                  placeholder="Например, React, PostgreSQL"
                  onCommit={(value) =>
                    patchNode(view!.id, node.id, { c4Technology: value.trim() })
                  }
                />
              </Field>
              <div className="muted small">
                Объект представляет элемент ArchiMate «{element.name}» ({elementTypeDef(element.type).label}).
              </div>
            </>
          )}
          {renderElement(element, 'node')}
          {renderParentSelect(node)}
          {renderNodeStyle(node)}
        </>
      ) : (
        <>
          {panelHeader('Представление на диаграмме', 'Элемент удалён из модели')}
          {canEdit && (
            <div className="inspector-actions">
              <button className="btn btn-sm btn-outline" onClick={onRemoveFromDiagram}>
                Убрать с диаграммы
              </button>
            </div>
          )}
        </>
      );
    }
  } else if (selectedEdges.length === 1) {
    const edge = view!.edges[selectedEdges[0]];
    const relationship = edge.relationshipId ? model.relationships[edge.relationshipId] : undefined;
    if (relationship) {
      body = renderRelationship(relationship, 'edge', edge);
    } else if (edge.relationshipId) {
      body = (
        <>
          {panelHeader('Связь на диаграмме', 'Связь удалена из модели')}
          {canEdit && (
            <div className="inspector-actions">
              <button className="btn btn-sm btn-outline" onClick={onRemoveFromDiagram}>
                Убрать с диаграммы
              </button>
            </div>
          )}
        </>
      );
    } else {
      body = (
        <>
          {panelHeader('Соединение на диаграмме', 'Без связи модели')}
          <p className="muted small">
            Диаграммное соединение (например, между заметкой и элементом) сохраняется в файле Archi, но не
            является связью модели.
          </p>
          {canEdit && (
            <div className="inspector-actions">
              <button className="btn btn-sm btn-outline" onClick={onRemoveFromDiagram}>
                Убрать с диаграммы
              </button>
            </div>
          )}
        </>
      );
    }
  } else if (treeSelection?.kind === 'element' && model.elements[treeSelection.id]) {
    body = renderElement(model.elements[treeSelection.id], 'tree');
  } else if (treeSelection?.kind === 'relationship' && model.relationships[treeSelection.id]) {
    body = renderRelationship(model.relationships[treeSelection.id], 'tree');
  } else if (treeSelection?.kind === 'view' && model.views[treeSelection.id]) {
    body = renderView(treeSelection.id);
  } else if (treeSelection?.kind === 'folder' && model.folders[treeSelection.id]) {
    body = renderFolder(treeSelection.id);
  } else if (currentViewId && view) {
    body = renderView(currentViewId);
  } else {
    body = <div className="hint-block">Выберите объект на диаграмме или в дереве модели</div>;
  }

  return (
    <div className="inspector">
      <div className="panel-title">Свойства</div>
      <div className="inspector-scroll">
        <div className="inspector-section">
          {body}
          {canEdit && selectedNodes.length > 0 && (
            <div className="inspector-actions">
              <button
                type="button"
                className="btn btn-sm btn-outline"
                title="Дублировать выделенные объекты (Ctrl+D)"
                onClick={onDuplicateSelection}
              >
                Дублировать
              </button>
            </div>
          )}
        </div>
        <div className="inspector-section inspector-model">{renderModel()}</div>
      </div>
    </div>
  );
}
