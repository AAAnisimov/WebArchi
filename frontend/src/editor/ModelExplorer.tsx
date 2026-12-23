import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { elementTypeDef, relationshipTypeDef } from '../model/archimate';
import type {
  ArchiElement,
  ArchiRelationship,
  DiagramView,
  Folder,
  ModelState,
} from '../model/state';
import { isUndirectedRelationshipType, isValidRelationship } from '../model/validation';
import type { TreeSelection } from './types';
import { ContextMenu, type ContextMenuItem } from '../components/ContextMenu';
import { ArchiIcon } from './icons';

type Tab = 'views' | 'elements' | 'relationships';

interface ModelExplorerProps {
  model: ModelState;
  currentViewId: string | null;
  activeTab: Tab;
  onTabChange: (tab: Tab) => void;
  onOpenView: (viewId: string) => void;
  onCreateView: () => void;
  onCreateSketchView: () => void;
  onCreateC4View: () => void;
  onCreateC4FromView?: (viewId: string) => void;
  onReverseRelationship?: (relationshipId: string) => void;
  onRenameView: (viewId: string, name: string) => void;
  onDeleteView: (viewId: string) => void;
  onCreateFolder: () => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onSelectFolder: (folderId: string) => void;
  onSelectElement: (elementId: string) => void;
  onCreateElement: () => void;
  onRenameElement: (elementId: string, name: string) => void;
  onDeleteElement: (elementId: string) => void;
  onCreateElementDiagram: (elementId: string) => void;
  onAddElementToView: (elementId: string) => void;
  onSelectRelationship: (relationshipId: string) => void;
  onDeleteRelationship: (relationshipId: string) => void;
  treeSelection: TreeSelection | null;
  revealElement?: { id: string; nonce: number } | null;
  canEdit: boolean;
}

export function ModelExplorer({
  model,
  currentViewId,
  activeTab,
  onTabChange,
  onOpenView,
  onCreateView,
  onCreateSketchView,
  onCreateC4View,
  onCreateC4FromView,
  onReverseRelationship,
  onRenameView,
  onDeleteView,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onSelectFolder,
  onSelectElement,
  onCreateElement,
  onRenameElement,
  onDeleteElement,
  onCreateElementDiagram,
  onAddElementToView,
  onSelectRelationship,
  onDeleteRelationship,
  treeSelection,
  revealElement,
  canEdit,
}: ModelExplorerProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState('');
  const [flashElementId, setFlashElementId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);
  const explorerContentRef = useRef<HTMLDivElement | null>(null);
  const handledRevealRef = useRef<number | null>(null);
  const scrolledRevealRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);

  // Reveal a model element in the elements tree: clear the search filter,
  // expand its ancestor folders and scroll the row into view.
  useEffect(() => {
    if (!revealElement) return;
    if (handledRevealRef.current === revealElement.nonce) return;
    handledRevealRef.current = revealElement.nonce;
    setQuery('');
    const ancestors: string[] = [];
    const seen = new Set<string>();
    let current = model.elements[revealElement.id]?.folderId;
    while (current && model.folders[current] && !seen.has(current)) {
      seen.add(current);
      ancestors.push(current);
      current = model.folders[current].parentId ?? undefined;
    }
    if (ancestors.length > 0) {
      setCollapsed((prev) => {
        const next = { ...prev };
        for (const folderId of ancestors) next[folderId] = false;
        return next;
      });
    }
  }, [revealElement, model.elements, model.folders]);

  useEffect(() => {
    if (!revealElement || activeTab !== 'elements') return;
    if (scrolledRevealRef.current === revealElement.nonce) return;
    const row = explorerContentRef.current?.querySelector<HTMLElement>(
      `[data-tree-kind="element"][data-tree-id="${revealElement.id}"]`,
    );
    if (!row) return;
    scrolledRevealRef.current = revealElement.nonce;
    row.scrollIntoView({ block: 'nearest' });
    setFlashElementId(revealElement.id);
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setFlashElementId(null), 1800);
  }, [revealElement, activeTab, query, collapsed, model.elements, model.folders]);

  useEffect(
    () => () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    },
    [],
  );

  const views = useMemo(
    () => Object.values(model.views).sort((a, b) => a.name.localeCompare(b.name, 'ru')),
    [model.views],
  );
  const elements = useMemo(
    () => Object.values(model.elements).sort((a, b) => a.name.localeCompare(b.name, 'ru')),
    [model.elements],
  );
  const relationships = useMemo(
    () => Object.values(model.relationships).sort((a, b) => a.type.localeCompare(b.type)),
    [model.relationships],
  );

  const folderIds = useMemo(() => Object.keys(model.folders ?? {}), [model.folders]);
  const hasFolders = folderIds.length > 0;

  const { folderChildren, roots } = useMemo(() => {
    const children = new Map<string, string[]>();
    const rootList: string[] = [];
    for (const id of folderIds) {
      const parentId = model.folders[id].parentId;
      if (parentId && parentId !== id && model.folders[parentId]) {
        const list = children.get(parentId) ?? [];
        list.push(id);
        children.set(parentId, list);
      } else {
        rootList.push(id);
      }
    }
    return { folderChildren: children, roots: rootList };
  }, [folderIds, model.folders]);

  const { itemsByFolder, rootItems } = useMemo(() => {
    const map = new Map<string, string[]>();
    const rootList: string[] = [];
    let list: { id: string; folderId?: string }[];
    if (activeTab === 'views') list = views;
    else if (activeTab === 'elements') list = elements;
    else list = relationships;
    for (const item of list) {
      const folderId = item.folderId;
      if (folderId && model.folders[folderId]) {
        const bucket = map.get(folderId) ?? [];
        bucket.push(item.id);
        map.set(folderId, bucket);
      } else {
        rootList.push(item.id);
      }
    }
    return { itemsByFolder: map, rootItems: rootList };
  }, [activeTab, views, elements, relationships, model.folders]);

  const activeItems = useMemo(() => {
    if (activeTab === 'views') return views;
    if (activeTab === 'elements') return elements;
    return relationships;
  }, [activeTab, views, elements, relationships]);

  const normalizedQuery = query.trim().toLocaleLowerCase('ru');
  const matchingItemIds = useMemo<Set<string> | null>(() => {
    if (!normalizedQuery) return null;
    const result = new Set<string>();
    if (activeTab === 'views') {
      for (const view of views) {
        const haystack = [view.name, view.kind ?? 'diagram', 'диаграмма', 'sketch', 'c4', 'c4-представление'].join(' ').toLocaleLowerCase('ru');
        if (haystack.includes(normalizedQuery)) result.add(view.id);
      }
    } else if (activeTab === 'elements') {
      for (const element of elements) {
        const def = elementTypeDef(element.type);
        const haystack = [element.name, def.label, element.type, element.documentation ?? '']
          .join('\n')
          .toLocaleLowerCase('ru');
        if (haystack.includes(normalizedQuery)) result.add(element.id);
      }
    } else {
      for (const relationship of relationships) {
        const def = relationshipTypeDef(relationship.type);
        const source = model.elements[relationship.sourceId];
        const target = model.elements[relationship.targetId];
        const haystack = [
          relationship.name ?? '',
          def.label,
          relationship.type,
          source?.name ?? '',
          target?.name ?? '',
        ]
          .join('\n')
          .toLocaleLowerCase('ru');
        if (haystack.includes(normalizedQuery)) result.add(relationship.id);
      }
    }
    return result;
  }, [normalizedQuery, activeTab, views, elements, relationships, model.elements]);

  const visibleFolderIds = useMemo<Set<string> | null>(() => {
    if (!matchingItemIds) return null;
    const result = new Set<string>();
    for (const item of activeItems) {
      if (!matchingItemIds.has(item.id)) continue;
      let folderId: string | null | undefined = item.folderId ?? null;
      const seen = new Set<string>();
      while (folderId && model.folders[folderId] && !seen.has(folderId)) {
        seen.add(folderId);
        result.add(folderId);
        folderId = model.folders[folderId].parentId ?? null;
      }
    }
    return result;
  }, [activeItems, matchingItemIds, model.folders]);

  const hasContent = (folderId: string, seen = new Set<string>()): boolean => {
    if (seen.has(folderId)) return false;
    seen.add(folderId);
    const folder = model.folders[folderId];
    if (!folder) return false;
    // Custom user folders (without an Archi FolderType) are always shown, even when empty.
    if (!folder.type) return true;
    if ((itemsByFolder.get(folderId) ?? []).length > 0) return true;
    return (folderChildren.get(folderId) ?? []).some((childId) => hasContent(childId, seen));
  };

  const toggleFolder = (folderId: string) => {
    setCollapsed((prev) => ({ ...prev, [folderId]: !(prev[folderId] ?? false) }));
  };

  const promptRenameFolder = (folderId: string, current: string) => {
    const next = window.prompt('Название папки', current);
    if (next && next.trim() && next.trim() !== current) {
      onRenameFolder(folderId, next.trim());
    }
  };

  const confirmDeleteFolder = (folderId: string, name: string) => {
    if (
      window.confirm(
        `Удалить папку «${name}» со всем вложенным содержимым (папки, элементы, связи, диаграммы)? Действие можно отменить через Undo.`,
      )
    ) {
      onDeleteFolder(folderId);
    }
  };

  const openContextMenu = (event: ReactMouseEvent, items: ContextMenuItem[]) => {
    if (items.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ x: event.clientX, y: event.clientY, items });
  };

  const renameViewPrompt = (view: DiagramView) => {
    const next = window.prompt('Название диаграммы', view.name);
    if (next && next.trim() && next.trim() !== view.name) onRenameView(view.id, next.trim());
  };

  const deleteViewConfirm = (view: DiagramView) => {
    if (window.confirm(`Удалить диаграмму «${view.name}»? Элементы модели останутся.`)) {
      onDeleteView(view.id);
    }
  };

  const renameElementPrompt = (element: ArchiElement) => {
    const next = window.prompt('Название элемента', element.name);
    if (next && next.trim() && next.trim() !== element.name) onRenameElement(element.id, next.trim());
  };

  const deleteElementConfirm = (element: ArchiElement) => {
    if (
      window.confirm(
        `Удалить элемент «${element.name}» из модели со всеми связями и представлениями на диаграммах?`,
      )
    ) {
      onDeleteElement(element.id);
    }
  };

  const openViewContextMenu = (event: ReactMouseEvent, view: DiagramView) => {
    const items: ContextMenuItem[] = [
      { id: 'open', label: 'Открыть', onSelect: () => onOpenView(view.id) },
    ];
    if (canEdit) {
      if ((view.kind ?? 'diagram') === 'diagram' && onCreateC4FromView) {
        items.push({
          id: 'create-c4',
          label: 'Создать C4-представление',
          onSelect: () => onCreateC4FromView(view.id),
        });
      }
      items.push({
        id: 'rename',
        label: 'Переименовать',
        separatorBefore: items.length > 0,
        onSelect: () => renameViewPrompt(view),
      });
      items.push({
        id: 'delete',
        label: 'Удалить диаграмму',
        danger: true,
        onSelect: () => deleteViewConfirm(view),
      });
    }
    openContextMenu(event, items);
  };

  const openElementContextMenu = (event: ReactMouseEvent, element: ArchiElement) => {
    const items: ContextMenuItem[] = [
      { id: 'props', label: 'Открыть свойства', onSelect: () => onSelectElement(element.id) },
    ];
    if (canEdit) {
      items.push({
        id: 'add-to-view',
        label: 'Добавить на текущую диаграмму',
        separatorBefore: true,
        onSelect: () => onAddElementToView(element.id),
      });
      items.push({
        id: 'element-diagram',
        label: 'Создать диаграмму по элементу',
        onSelect: () => onCreateElementDiagram(element.id),
      });
      items.push({
        id: 'rename',
        label: 'Переименовать',
        separatorBefore: true,
        onSelect: () => renameElementPrompt(element),
      });
      items.push({
        id: 'delete',
        label: 'Удалить из модели',
        danger: true,
        onSelect: () => deleteElementConfirm(element),
      });
    }
    openContextMenu(event, items);
  };

  const openRelationshipContextMenu = (event: ReactMouseEvent, relationship: ArchiRelationship) => {
    const source = model.elements[relationship.sourceId];
    const target = model.elements[relationship.targetId];
    const reverseAllowed =
      Boolean(source && target && onReverseRelationship) &&
      !isUndirectedRelationshipType(relationship.type) &&
      isValidRelationship(target?.type, source?.type, relationship.type);
    const items: ContextMenuItem[] = [
      {
        id: 'props',
        label: 'Открыть свойства',
        onSelect: () => onSelectRelationship(relationship.id),
      },
    ];
    if (canEdit && reverseAllowed) {
      items.push({
        id: 'reverse',
        label: 'Сменить направление',
        separatorBefore: true,
        onSelect: () => onReverseRelationship?.(relationship.id),
      });
    }
    if (canEdit) {
      items.push({
        id: 'delete',
        label: 'Удалить связь из модели',
        danger: true,
        separatorBefore: items.length > 0,
        onSelect: () => {
          if (window.confirm('Удалить связь из модели (на всех диаграммах)?')) {
            onDeleteRelationship(relationship.id);
          }
        },
      });
    }
    openContextMenu(event, items);
  };

  const openFolderContextMenu = (event: ReactMouseEvent, folder: Folder) => {
    if (!canEdit) return;
    openContextMenu(event, [
      {
        id: 'rename',
        label: 'Переименовать папку',
        onSelect: () => promptRenameFolder(folder.id, folder.name),
      },
      {
        id: 'delete',
        label: 'Удалить папку с содержимым',
        danger: true,
        onSelect: () => confirmDeleteFolder(folder.id, folder.name),
      },
    ]);
  };

  const openBackgroundContextMenu = (event: ReactMouseEvent) => {
    if (!canEdit) return;
    const items: ContextMenuItem[] = [];
    if (activeTab === 'views') {
      items.push({ id: 'create-view', label: 'Создать диаграмму', onSelect: onCreateView });
      items.push({ id: 'create-sketch', label: 'Создать Sketch', onSelect: onCreateSketchView });
      if (canCreateC4) {
        items.push({ id: 'create-c4', label: 'Создать C4-представление', onSelect: onCreateC4View });
      }
    } else if (activeTab === 'elements') {
      items.push({ id: 'create-element', label: 'Создать элемент', onSelect: onCreateElement });
    }
    items.push({
      id: 'create-folder',
      label: 'Создать папку',
      separatorBefore: items.length > 0,
      onSelect: onCreateFolder,
    });
    openContextMenu(event, items);
  };

  const indent = (depth: number) => ({ paddingLeft: `${8 + depth * 14}px` });

  const renderItem = (id: string, depth: number) => {
    if (activeTab === 'views') {
      const view = model.views[id];
      if (!view) return null;
      return (
        <div
          key={`view-${id}`}
          className={`tree-item${view.id === currentViewId ? ' current' : ''}`}
          style={indent(depth)}
          onClick={() => onOpenView(view.id)}
          onContextMenu={(event) => openViewContextMenu(event, view)}
          title={
            view.kind === 'sketch'
              ? 'Открыть Sketch-диаграмму'
              : view.kind === 'c4'
                ? 'Открыть C4-представление'
                : 'Открыть диаграмму'
          }
        >
          <span className="tree-item-label">
            {view.kind === 'sketch' ? '◻' : view.kind === 'c4' ? '◈' : '▭'} {view.name}
          </span>
          {canEdit && (
            <span className="tree-item-actions">
              <button
                className="icon-btn"
                title="Переименовать"
                onClick={(e) => {
                  e.stopPropagation();
                  const next = window.prompt('Название диаграммы', view.name);
                  if (next && next.trim() && next.trim() !== view.name) onRenameView(view.id, next.trim());
                }}
              >
                ✎
              </button>
              <button
                className="icon-btn danger"
                title="Удалить диаграмму"
                onClick={(e) => {
                  e.stopPropagation();
                  if (window.confirm(`Удалить диаграмму «${view.name}»? Элементы модели останутся.`)) {
                    onDeleteView(view.id);
                  }
                }}
              >
                ✕
              </button>
            </span>
          )}
        </div>
      );
    }

    if (activeTab === 'elements') {
      const element = model.elements[id];
      if (!element) return null;
      const def = elementTypeDef(element.type);
      const layerStripe =
        def.layer === 'business'
          ? '#B59B4B'
          : def.layer === 'application'
            ? '#4A7EBB'
            : def.layer === 'technology' || def.layer === 'physical'
              ? '#6AA84F'
              : def.layer === 'motivation'
                ? '#8E63B5'
                : def.layer === 'strategy'
                  ? '#B4548C'
                  : def.layer === 'implementation'
                    ? '#C27B66'
                    : '#8A8A8A';
      const selected = treeSelection?.kind === 'element' && treeSelection.id === element.id;
      return (
        <div
          key={`element-${id}`}
          className={`tree-item${selected ? ' selected' : ''}${flashElementId === element.id ? ' reveal-flash' : ''}`}
          data-tree-kind="element"
          data-tree-id={element.id}
          style={indent(depth)}
          onClick={() => onSelectElement(element.id)}
          onContextMenu={(event) => openElementContextMenu(event, element)}
          onDoubleClick={() => canEdit && onAddElementToView(element.id)}
          title={canEdit ? `${def.label}. Двойной клик — добавить на текущую диаграмму` : def.label}
        >
          <span className="tree-item-icon" style={{ color: layerStripe }}>
            <svg width="15" height="15" viewBox="0 0 24 24">
              <ArchiIcon kind={def.icon} color={layerStripe} />
            </svg>
          </span>
          <span className="tree-item-label">{element.name}</span>
          {canEdit && (
            <span className="tree-item-actions">
              <button
                className="icon-btn"
                title="Создать диаграмму по элементу"
                onClick={(e) => {
                  e.stopPropagation();
                  onCreateElementDiagram(element.id);
                }}
              >
                ⊞
              </button>
              <button
                className="icon-btn"
                title="Добавить на текущую диаграмму"
                onClick={(e) => {
                  e.stopPropagation();
                  onAddElementToView(element.id);
                }}
              >
                →
              </button>
              <button
                className="icon-btn"
                title="Переименовать элемент"
                onClick={(e) => {
                  e.stopPropagation();
                  const next = window.prompt('Название элемента', element.name);
                  if (next && next.trim() && next.trim() !== element.name) {
                    onRenameElement(element.id, next.trim());
                  }
                }}
              >
                ✎
              </button>
              <button
                className="icon-btn danger"
                title="Удалить элемент из модели"
                onClick={(e) => {
                  e.stopPropagation();
                  if (
                    window.confirm(
                      `Удалить элемент «${element.name}» из модели со всеми связями и представлениями на диаграммах?`,
                    )
                  ) {
                    onDeleteElement(element.id);
                  }
                }}
              >
                ✕
              </button>
            </span>
          )}
        </div>
      );
    }

    const relationship = model.relationships[id];
    if (!relationship) return null;
    const source = model.elements[relationship.sourceId];
    const target = model.elements[relationship.targetId];
    const def = relationshipTypeDef(relationship.type);
    const selected = treeSelection?.kind === 'relationship' && treeSelection.id === relationship.id;
    const label = relationship.name?.trim()
      ? relationship.name
      : `${source?.name ?? '?'} → ${target?.name ?? '?'}`;
    return (
      <div
        key={`rel-${id}`}
        className={`tree-item${selected ? ' selected' : ''}`}
        style={indent(depth)}
        onClick={() => onSelectRelationship(relationship.id)}
        onContextMenu={(event) => openRelationshipContextMenu(event, relationship)}
        title={`${def.label}: ${source?.name ?? '?'} → ${target?.name ?? '?'}`}
      >
        <span className="tree-item-label">
          <span className="rel-mark">—</span> {label}
        </span>
        {canEdit && (
          <span className="tree-item-actions">
            <button
              className="icon-btn danger"
              title="Удалить связь из модели"
              onClick={(e) => {
                e.stopPropagation();
                if (window.confirm('Удалить связь из модели (на всех диаграммах)?')) {
                  onDeleteRelationship(relationship.id);
                }
              }}
            >
              ✕
            </button>
          </span>
        )}
      </div>
    );
  };

  const renderFolder = (folderId: string, depth: number, trail: Set<string> = new Set()) => {
    if (trail.has(folderId)) return null;
    const folder = model.folders[folderId];
    if (!folder) return null;
    if (matchingItemIds) {
      if (!visibleFolderIds?.has(folderId)) return null;
    } else if (!hasContent(folderId)) {
      return null;
    }
    const nextTrail = new Set(trail);
    nextTrail.add(folderId);
    const isCollapsed = matchingItemIds ? false : (collapsed[folderId] ?? false);
    const isSelected = treeSelection?.kind === 'folder' && treeSelection.id === folderId;
    const directBase = itemsByFolder.get(folderId) ?? [];
    const direct = matchingItemIds
      ? directBase.filter((id) => matchingItemIds.has(id))
      : directBase;
    const childFolders = (folderChildren.get(folderId) ?? []).filter((childId) =>
      matchingItemIds ? Boolean(visibleFolderIds?.has(childId)) : hasContent(childId),
    );
    return (
      <div key={`folder-${folderId}`} className="folder-node">
        <div
          className={`folder-row${isSelected ? ' selected' : ''}`}
          style={indent(depth)}
          onClick={() => onSelectFolder(folderId)}
          onContextMenu={(event) => openFolderContextMenu(event, folder)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            toggleFolder(folderId);
          }}
          title="Клик — выбрать папку, двойной клик — свернуть/развернуть"
        >
          <button
            className="folder-toggle"
            title={isCollapsed ? 'Развернуть' : 'Свернуть'}
            onClick={(e) => {
              e.stopPropagation();
              toggleFolder(folderId);
            }}
          >
            {isCollapsed ? '▸' : '▾'}
          </button>
          <span className="folder-name">
            ▱ {folder.name}
            {folder.type ? <span className="folder-type">{folder.type}</span> : null}
          </span>
          {canEdit && (
            <span className="tree-item-actions">
              <button
                className="icon-btn"
                title="Переименовать папку"
                onClick={(e) => {
                  e.stopPropagation();
                  promptRenameFolder(folderId, folder.name);
                }}
              >
                ✎
              </button>
              <button
                className="icon-btn danger"
                title="Удалить папку с содержимым"
                onClick={(e) => {
                  e.stopPropagation();
                  confirmDeleteFolder(folderId, folder.name);
                }}
              >
                ✕
              </button>
            </span>
          )}
        </div>
        {!isCollapsed && (
          <div className="folder-children">
            {childFolders.map((childId) => renderFolder(childId, depth + 1, nextTrail))}
            {direct.map((id) => renderItem(id, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  const currentView = currentViewId ? model.views[currentViewId] : undefined;
  const canCreateC4 =
    canEdit && Boolean(currentView && (currentView.kind ?? 'diagram') === 'diagram');
  const flatCount = activeTab === 'views' ? views.length : activeTab === 'elements' ? elements.length : relationships.length;
  const visibleRootItems = matchingItemIds
    ? rootItems.filter((id) => matchingItemIds.has(id))
    : rootItems;

  return (
    <div className="explorer">
      <div className="panel-title">Модель</div>
      <div className="tabs">
        <button className={`tab${activeTab === 'views' ? ' active' : ''}`} onClick={() => onTabChange('views')}>
          Диаграммы <span className="count">{views.length}</span>
        </button>
        <button
          className={`tab${activeTab === 'elements' ? ' active' : ''}`}
          onClick={() => onTabChange('elements')}
        >
          Элементы <span className="count">{elements.length}</span>
        </button>
        <button
          className={`tab${activeTab === 'relationships' ? ' active' : ''}`}
          onClick={() => onTabChange('relationships')}
        >
          Связи <span className="count">{relationships.length}</span>
        </button>
      </div>

      <div className="explorer-search">
        <input
          className="input explorer-search-input"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={
            activeTab === 'elements'
              ? 'Поиск элементов…'
              : activeTab === 'relationships'
                ? 'Поиск связей…'
                : 'Поиск диаграмм…'
          }
          aria-label="Поиск по дереву модели"
        />
        {query && (
          <button
            type="button"
            className="icon-btn explorer-search-clear"
            title="Очистить поиск"
            onClick={() => setQuery('')}
          >
            ✕
          </button>
        )}
      </div>

      <div
        className="explorer-content"
        ref={explorerContentRef}
        onContextMenu={(event) => openBackgroundContextMenu(event)}
      >
        {canEdit && (
          <div className="explorer-actions">
            {activeTab === 'elements' && (
              <button
                className="btn btn-sm btn-outline"
                onClick={onCreateElement}
                title="Создать элемент модели"
              >
                + Элемент
              </button>
            )}
            {activeTab === 'views' && (
              <>
                <button className="btn btn-sm btn-outline" onClick={onCreateView}>
                  + Диаграмма
                </button>
                <button
                  className="btn btn-sm btn-outline"
                  title="Создать Sketch-диаграмму (стикеры и персонажи)"
                  onClick={onCreateSketchView}
                >
                  + Sketch
                </button>
                <button
                  className="btn btn-sm btn-outline"
                  disabled={!canCreateC4}
                  title={
                    canCreateC4
                      ? 'Создать C4-представление из текущей диаграммы ArchiMate'
                      : 'Откройте обычную диаграмму ArchiMate, чтобы создать C4-представление'
                  }
                  onClick={onCreateC4View}
                >
                  + C4
                </button>
              </>
            )}
            <button className="btn btn-sm btn-outline" onClick={onCreateFolder} title="Создать папку в корне модели">
              + Папка
            </button>
          </div>
        )}

        {flatCount === 0 && !matchingItemIds && (
          <div className="hint-block">
            {activeTab === 'views' && 'Диаграмм пока нет'}
            {activeTab === 'elements' && 'Элементов пока нет. Добавьте их из палитры.'}
            {activeTab === 'relationships' && 'Связей пока нет'}
          </div>
        )}
        {matchingItemIds && matchingItemIds.size === 0 && (
          <div className="hint-block">По запросу «{query.trim()}» ничего не найдено</div>
        )}

        <div className="tree-list">
          {hasFolders &&
            (matchingItemIds
              ? roots.filter((rootId) => visibleFolderIds?.has(rootId))
              : roots.filter((rootId) => hasContent(rootId))
            ).map((rootId) => renderFolder(rootId, 0))}

          {visibleRootItems.length > 0 && (hasFolders || flatCount > 0) && (
            <div className="tree-group">
              {hasFolders && visibleRootItems.length > 0 && (
                <div className="tree-group-title">
                  <span className="layer-dot" style={{ background: '#9ca3af' }} />
                  Без папки
                </div>
              )}
              {visibleRootItems.map((id) => renderItem(id, hasFolders ? 1 : 0))}
            </div>
          )}
        </div>
      </div>
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
