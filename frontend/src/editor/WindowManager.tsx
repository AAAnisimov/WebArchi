import { useMemo, useState, type DragEvent, type ReactNode } from 'react';

export type WorkbenchWindowId = 'model' | 'palette' | 'properties';
export type WorkbenchDockZone = 'left' | 'right' | 'bottom';

export interface WindowGroup {
  id: string;
  windows: WorkbenchWindowId[];
  active: WorkbenchWindowId;
  collapsed: boolean;
}

export type WindowLayout = Record<WorkbenchDockZone, WindowGroup[]>;

interface WindowManagerProps {
  center: ReactNode;
  renderWindow: (id: WorkbenchWindowId) => ReactNode;
}

const WINDOW_TITLES: Record<WorkbenchWindowId, string> = {
  model: 'Дерево модели',
  palette: 'Палитра',
  properties: 'Свойства',
};

const WINDOW_ICONS: Record<WorkbenchWindowId, string> = {
  model: '▤',
  palette: '◈',
  properties: '⚙',
};

const ZONE_LABELS: Record<WorkbenchDockZone, string> = {
  left: 'левую панель',
  right: 'правую панель',
  bottom: 'нижнюю панель',
};

let groupCounter = 0;
function newGroupId(): string {
  groupCounter += 1;
  return `window-group-${Date.now().toString(36)}-${groupCounter}`;
}

function initialLayout(): WindowLayout {
  return {
    left: [
      { id: 'window-group-model', windows: ['model'], active: 'model', collapsed: false },
      { id: 'window-group-palette', windows: ['palette'], active: 'palette', collapsed: false },
    ],
    right: [
      { id: 'window-group-properties', windows: ['properties'], active: 'properties', collapsed: false },
    ],
    bottom: [],
  };
}

interface WindowLocation {
  zone: WorkbenchDockZone;
  groupIndex: number;
  group: WindowGroup;
}

function locateWindow(layout: WindowLayout, windowId: WorkbenchWindowId): WindowLocation | null {
  for (const zone of ['left', 'right', 'bottom'] as WorkbenchDockZone[]) {
    for (let groupIndex = 0; groupIndex < layout[zone].length; groupIndex += 1) {
      const group = layout[zone][groupIndex];
      if (group.windows.includes(windowId)) return { zone, groupIndex, group };
    }
  }
  return null;
}

function moveWindowInLayout(
  layout: WindowLayout,
  windowId: WorkbenchWindowId,
  targetZone: WorkbenchDockZone,
  targetGroupId?: string,
): WindowLayout {
  const source = locateWindow(layout, windowId);
  if (!source) return layout;
  const targetGroup = targetGroupId
    ? layout[targetZone].find((group) => group.id === targetGroupId)
    : undefined;
  if (targetGroup && targetGroup.id === source.group.id) return layout;

  const next: WindowLayout = {
    left: layout.left.map((group) => ({ ...group, windows: [...group.windows] })),
    right: layout.right.map((group) => ({ ...group, windows: [...group.windows] })),
    bottom: layout.bottom.map((group) => ({ ...group, windows: [...group.windows] })),
  };
  const sourceInNext =
    next[source.zone].find((group) => group.id === source.group.id) ?? null;
  if (!sourceInNext) return layout;
  sourceInNext.windows = sourceInNext.windows.filter((id) => id !== windowId);
  if (sourceInNext.windows.length === 0) {
    next[source.zone] = next[source.zone].filter((group) => group.id !== sourceInNext.id);
  } else if (sourceInNext.active === windowId) {
    sourceInNext.active = sourceInNext.windows[0];
  }

  const targetInNext = targetGroupId
    ? next[targetZone].find((group) => group.id === targetGroupId)
    : undefined;
  if (targetInNext) {
    if (!targetInNext.windows.includes(windowId)) targetInNext.windows.push(windowId);
    targetInNext.active = windowId;
    targetInNext.collapsed = false;
  } else {
    next[targetZone] = [
      ...next[targetZone],
      { id: newGroupId(), windows: [windowId], active: windowId, collapsed: false },
    ];
  }
  return next;
}

export function WindowManager({ center, renderWindow }: WindowManagerProps) {
  const [layout, setLayout] = useState<WindowLayout>(initialLayout);
  const [draggingId, setDraggingId] = useState<WorkbenchWindowId | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const draggingLocation = useMemo(
    () => (draggingId ? locateWindow(layout, draggingId) : null),
    [draggingId, layout],
  );

  const moveWindow = (windowId: WorkbenchWindowId, zone: WorkbenchDockZone, groupId?: string) => {
    setLayout((prev) => moveWindowInLayout(prev, windowId, zone, groupId));
  };

  const toggleCollapsed = (zone: WorkbenchDockZone, groupId: string) => {
    setLayout((prev) => ({
      ...prev,
      [zone]: prev[zone].map((group) =>
        group.id === groupId ? { ...group, collapsed: !group.collapsed } : group,
      ),
    }));
  };

  const activateWindow = (zone: WorkbenchDockZone, groupId: string, windowId: WorkbenchWindowId) => {
    setLayout((prev) => ({
      ...prev,
      [zone]: prev[zone].map((group) =>
        group.id === groupId ? { ...group, active: windowId, collapsed: false } : group,
      ),
    }));
  };

  const mergeWithAnotherGroup = (zone: WorkbenchDockZone, group: WindowGroup) => {
    const other = layout[zone].find((candidate) => candidate.id !== group.id);
    if (!other) return;
    moveWindow(group.active, zone, other.id);
  };

  const beginDrag = (event: DragEvent<HTMLElement>, windowId: WorkbenchWindowId) => {
    event.stopPropagation();
    event.dataTransfer.setData('text/plain', windowId);
    event.dataTransfer.effectAllowed = 'move';
    setDraggingId(windowId);
  };

  const endDrag = () => {
    setDraggingId(null);
    setDropTarget(null);
  };

  const dockDragOver = (event: DragEvent<HTMLElement>, zone: WorkbenchDockZone) => {
    if (!draggingId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget(`dock:${zone}`);
  };

  const dockDrop = (event: DragEvent<HTMLElement>, zone: WorkbenchDockZone) => {
    if (!draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    const id = (event.dataTransfer.getData('text/plain') || draggingId) as WorkbenchWindowId;
    moveWindow(id, zone);
    endDrag();
  };

  const groupDragOver = (
    event: DragEvent<HTMLElement>,
    zone: WorkbenchDockZone,
    group: WindowGroup,
  ) => {
    if (!draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    if (draggingLocation?.group.id === group.id) return;
    setDropTarget(`group:${zone}:${group.id}`);
  };

  const groupDrop = (
    event: DragEvent<HTMLElement>,
    zone: WorkbenchDockZone,
    group: WindowGroup,
  ) => {
    if (!draggingId) return;
    event.preventDefault();
    event.stopPropagation();
    const id = (event.dataTransfer.getData('text/plain') || draggingId) as WorkbenchWindowId;
    moveWindow(id, zone, group.id);
    endDrag();
  };

  const renderGroup = (zone: WorkbenchDockZone, group: WindowGroup) => {
    const isDrop = dropTarget === `group:${zone}:${group.id}`;
    const canMerge = layout[zone].length > 1;
    const hasTabs = group.windows.length > 1;
    return (
      <div
        key={group.id}
        className={`window-group${group.collapsed ? ' collapsed' : ''}${isDrop ? ' drop-active' : ''}`}
        data-window-group={group.id}
        data-window-zone={zone}
      >
        <div
          className="window-header"
          onDragOver={(event) => groupDragOver(event, zone, group)}
          onDrop={(event) => groupDrop(event, zone, group)}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node)) return;
            setDropTarget((prev) => (prev === `group:${zone}:${group.id}` ? null : prev));
          }}
        >
          {hasTabs ? (
            <>
              <span className="window-grip" title="Перетащите вкладку, чтобы переместить или объединить окна">
                ⠿
              </span>
              <div className="window-tabs" role="tablist">
                {group.windows.map((windowId) => (
                  <button
                    key={windowId}
                    type="button"
                    role="tab"
                    aria-selected={group.active === windowId}
                    className={`window-tab${group.active === windowId ? ' active' : ''}`}
                    draggable
                    onDragStart={(event) => beginDrag(event, windowId)}
                    onDragEnd={endDrag}
                    onClick={() => activateWindow(zone, group.id, windowId)}
                    title={`${WINDOW_TITLES[windowId]}: перетащите, чтобы переместить вкладку`}
                  >
                    <span>{WINDOW_ICONS[windowId]}</span>
                    {WINDOW_TITLES[windowId]}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div
              className="window-title"
              draggable
              onDragStart={(event) => beginDrag(event, group.active)}
              onDragEnd={endDrag}
              title="Перетащите окно, чтобы переместить его или объединить во вкладку"
            >
              <span className="window-grip">⠿</span>
              <span className="window-title-icon">{WINDOW_ICONS[group.active]}</span>
              <span>{WINDOW_TITLES[group.active]}</span>
            </div>
          )}
          <div className="window-controls">
            <button
              type="button"
              className="window-control"
              title="Свернуть в вкладку с другим окном"
              disabled={!canMerge}
              onClick={() => mergeWithAnotherGroup(zone, group)}
            >
              ▣
            </button>
            <button
              type="button"
              className="window-control"
              title={`Переместить в ${ZONE_LABELS.left}`}
              disabled={zone === 'left'}
              onClick={() => moveWindow(group.active, 'left')}
            >
              ⇤
            </button>
            <button
              type="button"
              className="window-control"
              title={`Переместить в ${ZONE_LABELS.right}`}
              disabled={zone === 'right'}
              onClick={() => moveWindow(group.active, 'right')}
            >
              ⇥
            </button>
            <button
              type="button"
              className="window-control"
              title={`Переместить в ${ZONE_LABELS.bottom}`}
              disabled={zone === 'bottom'}
              onClick={() => moveWindow(group.active, 'bottom')}
            >
              ⤓
            </button>
            <button
              type="button"
              className="window-control"
              title={group.collapsed ? 'Развернуть окно' : 'Свернуть окно'}
              onClick={() => toggleCollapsed(zone, group.id)}
            >
              {group.collapsed ? '▸' : '▾'}
            </button>
          </div>
        </div>
        {!group.collapsed && (
          <div className="window-body" data-window-content={group.id}>
            {renderWindow(group.active)}
          </div>
        )}
      </div>
    );
  };

  const renderDock = (zone: WorkbenchDockZone) => {
    const groups = layout[zone];
    if (groups.length === 0 && !draggingId) return null;
    const isEmptyDrop = groups.length === 0 && draggingId;
    const classes = [
      'workbench-dock',
      `dock-${zone}`,
      zone === 'left' ? 'sidebar left' : zone === 'right' ? 'sidebar right' : 'sidebar bottom',
      isEmptyDrop ? 'dock-empty' : '',
      dropTarget === `dock:${zone}` ? 'drop-active' : '',
    ]
      .filter(Boolean)
      .join(' ');
    return (
      <aside
        className={classes}
        data-zone={zone}
        onDragOver={(event) => dockDragOver(event, zone)}
        onDrop={(event) => dockDrop(event, zone)}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node)) return;
          setDropTarget((prev) => (prev === `dock:${zone}` ? null : prev));
        }}
      >
        {isEmptyDrop ? (
          <div className="dock-empty-hint">Перетащите окно в {ZONE_LABELS[zone]}</div>
        ) : (
          groups.map((group) => renderGroup(zone, group))
        )}
      </aside>
    );
  };

  return (
    <div className="workbench">
      {renderDock('left')}
      <div className="workbench-center">
        <div className="workbench-center-main">{center}</div>
        {renderDock('bottom')}
      </div>
      {renderDock('right')}
    </div>
  );
}
