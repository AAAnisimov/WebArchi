import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
} from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, getToken } from '../api';
import { useAuth } from '../auth';
import { ChangePasswordModal } from '../components/ChangePasswordModal';
import { ConnectionTypeModal } from '../editor/ConnectionTypeModal';
import { CreateElementDiagramModal } from '../editor/CreateElementDiagramModal';
import { EmbedModal } from '../components/EmbedModal';
import { CreateElementModal } from '../editor/CreateElementModal';
import { DeleteConnectionModal } from '../editor/DeleteConnectionModal';
import { AuditModal } from '../editor/AuditModal';
import { ValidationModal } from '../editor/ValidationModal';
import { EditorStore } from '../collab/editorStore';
import { Canvas } from '../editor/Canvas';
import { Inspector } from '../editor/Inspector';
import { MembersModal } from '../editor/MembersModal';
import { ModelExplorer } from '../editor/ModelExplorer';
import { Palette } from '../editor/Palette';
import { WindowManager } from '../editor/WindowManager';
import type { ConnectionRequest, Size, TreeSelection, Viewport } from '../editor/types';
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  relationshipTypeDef,
} from '../model/archimate';
import {
  addExistingElementToView,
  createC4View,
  createElement,
  createElementDiagram,
  createElementInModel,
  createRelationship,
  createFolder,
  createGroup,
  createImageObject,
  createNote,
  createSketchActor,
  createSticky,
  createView,
  defaultSketchName,
  defaultViewName,
  deleteEdgesFromDiagram,
  deleteElementsFromModel,
  deleteFolders,
  deleteNodesFromDiagram,
  deleteRelationshipsFromModel,
  deleteViews,
  duplicateNodes,
  findNodeForElement,
  nextElementName,
  reverseRelationshipDirection,
} from '../model/actions';
import { emptyModel } from '../model/state';
import { validateModel, type ValidationIssue } from '../model/modelValidation';
import { isConceptAllowedByViewpoint } from '../model/viewpoints';
import { downloadHtmlReport, openPrintableReport } from '../report/htmlReport';
import type { ProjectDetails, Role } from '../types';

const EMPTY_MODEL = emptyModel();
const noopSubscribe = () => () => {};
const getZero = () => 0;
const DEFAULT_VIEWPORT: Viewport = { x: 80, y: 60, k: 1 };

interface SavedEditorState {
  viewId?: string | null;
  viewports?: Record<string, Viewport>;
}

const DEFAULT_TITLE = 'WebArchi — ArchiMate в браузере';

const ROLE_LABEL: Record<Role, string> = {
  OWNER: 'Владелец',
  EDITOR: 'Редактор',
  VIEWER: 'Наблюдатель',
};

type Tab = 'views' | 'elements' | 'relationships';

export function EditorPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  const [details, setDetails] = useState<ProjectDetails | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [store, setStore] = useState<EditorStore | null>(null);
  const storeRef = useRef<EditorStore | null>(null);
  storeRef.current = store;

  const [currentViewId, setCurrentViewId] = useState<string | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [treeSelection, setTreeSelection] = useState<TreeSelection | null>(null);
  const [treeReveal, setTreeReveal] = useState<{ id: string; nonce: number } | null>(null);
  const [viewport, setViewport] = useState<Viewport>(DEFAULT_VIEWPORT);
  const [canvasSize, setCanvasSize] = useState<Size>({ w: 1000, h: 700 });
  const [savedEditorViewId, setSavedEditorViewId] = useState<string | null>(null);
  const [editorStateLoaded, setEditorStateLoaded] = useState(false);
  const [restoredProjectId, setRestoredProjectId] = useState<string | null>(null);
  const viewportsByViewRef = useRef<Record<string, Viewport>>({});
  const currentViewIdRef = useRef<string | null>(null);
  const viewportRef = useRef<Viewport>(DEFAULT_VIEWPORT);
  currentViewIdRef.current = currentViewId;
  viewportRef.current = viewport;
  const [armedRelType, setArmedRelType] = useState<string | null>(null);
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [pendingConnection, setPendingConnection] = useState<ConnectionRequest | null>(null);
  const [pendingEdgeDeletion, setPendingEdgeDeletion] = useState<{
    viewId: string;
    edgeIds: string[];
  } | null>(null);
  const [explorerTab, setExplorerTab] = useState<Tab>('views');
  const [showMembers, setShowMembers] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showAudit, setShowAudit] = useState(false);
  const [showValidation, setShowValidation] = useState(false);
  const [showEmbed, setShowEmbed] = useState(false);
  const [showCreateElement, setShowCreateElement] = useState(false);
  const [createElementFolderId, setCreateElementFolderId] = useState<string | null>(null);
  const [elementDiagramTargetId, setElementDiagramTargetId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const storeVersion = useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getVersion : getZero,
  );
  const model = store ? store.visible : EMPTY_MODEL;
  const view = currentViewId ? (model.views[currentViewId] ?? null) : null;
  const validationIssues = useMemo(() => validateModel(model), [model]);

  // Show the open diagram name in the browser tab title.
  useEffect(() => {
    const viewName = view?.name;
    if (!viewName) {
      document.title = DEFAULT_TITLE;
      return;
    }
    const projectLabel = details?.project.name;
    document.title = projectLabel ? `${viewName} — ${projectLabel}` : `${viewName} — WebArchi`;
  }, [view?.name, details?.project.name]);

  useEffect(() => () => {
    document.title = DEFAULT_TITLE;
  }, []);

  // Load project details
  useEffect(() => {
    let cancelled = false;
    setDetails(null);
    setLoadError(null);
    api<ProjectDetails>(`/api/projects/${id}`)
      .then((data) => {
        if (!cancelled) setDetails(data);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : 'Не удалось загрузить проект');
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Create collaboration store when the project is loaded
  const projectId = details?.project.id;
  const projectName = details?.project.name;
  useEffect(() => {
    if (!projectId) return;
    const token = getToken();
    if (!token) return;
    const nextStore = new EditorStore(projectId, token);
    nextStore.projectName = projectName ?? '';
    nextStore.connect();
    setStore(nextStore);
    setCurrentViewId(null);
    setSelection([]);
    setTreeSelection(null);
    setViewport(DEFAULT_VIEWPORT);
    viewportsByViewRef.current = {};
    setSavedEditorViewId(null);
    setEditorStateLoaded(false);
    setRestoredProjectId(null);
    setArmedRelType(null);
    setConnectSourceId(null);
    setExplorerTab('views');
    return () => {
      nextStore.disconnect();
      setStore(null);
    };
    // projectName is intentionally not a dependency: renames come via WebSocket.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const refreshDetails = useCallback(async () => {
    try {
      const data = await api<ProjectDetails>(`/api/projects/${id}`);
      setDetails(data);
      if (storeRef.current) storeRef.current.projectName = data.project.name;
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Не удалось обновить список участников');
    }
  }, [id]);

  // Load the per-user editor state (open view and viewport per view).
  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    setEditorStateLoaded(false);
    api<SavedEditorState>(`/api/projects/${projectId}/editor-state`)
      .then((data) => {
        if (cancelled) return;
        const sanitized: Record<string, Viewport> = {};
        for (const [viewId, value] of Object.entries(data.viewports ?? {})) {
          if (
            value &&
            Number.isFinite(value.x) &&
            Number.isFinite(value.y) &&
            Number.isFinite(value.k) &&
            value.k > 0
          ) {
            sanitized[viewId] = { x: value.x, y: value.y, k: value.k };
          }
        }
        viewportsByViewRef.current = sanitized;
        setSavedEditorViewId(data.viewId ?? null);
        setEditorStateLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        viewportsByViewRef.current = {};
        setSavedEditorViewId(null);
        setEditorStateLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // Restore the saved view and its viewport once both the model snapshot and user state are loaded.
  useEffect(() => {
    if (!store || !editorStateLoaded || !projectId || !store.modelLoaded) return;
    if (restoredProjectId === projectId) return;
    const views = store.visible.views;
    const nextViewId =
      savedEditorViewId && views[savedEditorViewId]
        ? savedEditorViewId
        : Object.keys(views)[0] ?? null;
    const nextViewport = nextViewId
      ? (viewportsByViewRef.current[nextViewId] ?? DEFAULT_VIEWPORT)
      : DEFAULT_VIEWPORT;
    setRestoredProjectId(projectId);
    setCurrentViewId(nextViewId);
    setViewport({ ...nextViewport });
    if (nextViewId) {
      viewportsByViewRef.current = {
        ...viewportsByViewRef.current,
        [nextViewId]: { ...nextViewport },
      };
    }
    setSelection([]);
    setTreeSelection(null);
  }, [store, storeVersion, editorStateLoaded, projectId, savedEditorViewId, restoredProjectId]);

  // Keep currentViewId pointing to an existing view after initial restore.
  useEffect(() => {
    if (!store || !editorStateLoaded || restoredProjectId !== projectId) return;
    const views = store.visible.views;
    if (currentViewId && views[currentViewId]) return;
    const first = Object.keys(views)[0] ?? null;
    if (first !== currentViewId) {
      setCurrentViewId(first);
      setViewport({ ...(first ? (viewportsByViewRef.current[first] ?? DEFAULT_VIEWPORT) : DEFAULT_VIEWPORT) });
      if (first) {
        viewportsByViewRef.current = {
          ...viewportsByViewRef.current,
          [first]: { ...(viewportsByViewRef.current[first] ?? DEFAULT_VIEWPORT) },
        };
      }
      setSelection([]);
      setTreeSelection(null);
    }
  }, [store, storeVersion, currentViewId, editorStateLoaded, restoredProjectId, projectId]);

  // Persist per-user editor state with a short debounce while panning/zooming/switching views.
  useEffect(() => {
    if (!store || !editorStateLoaded || !projectId || restoredProjectId !== projectId) return;
    if (currentViewId) {
      viewportsByViewRef.current = {
        ...viewportsByViewRef.current,
        [currentViewId]: viewport,
      };
    }
    const viewports = { ...viewportsByViewRef.current };
    const timer = window.setTimeout(() => {
      api(`/api/projects/${projectId}/editor-state`, {
        method: 'PUT',
        body: JSON.stringify({ viewId: currentViewId, viewports }),
      }).catch(() => {
        // The editor remains usable if preferences cannot be saved.
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [store, editorStateLoaded, projectId, restoredProjectId, currentViewId, viewport]);

  // Flush the latest viewport on page hide (keepalive survives reload/navigation).
  useEffect(() => {
    if (!projectId) return;
    const flush = () => {
      if (!storeRef.current?.modelLoaded || restoredProjectId !== projectId) return;
      const token = getToken();
      if (!token) return;
      const viewId = currentViewIdRef.current;
      const viewports = {
        ...viewportsByViewRef.current,
        ...(viewId ? { [viewId]: viewportRef.current } : {}),
      };
      void fetch(`/api/projects/${projectId}/editor-state`, {
        method: 'PUT',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ viewId, viewports }),
      }).catch(() => {
        // ignore
      });
    };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [projectId, restoredProjectId]);

  // Broadcast selection presence
  useEffect(() => {
    if (!store) return;
    store.setPresence({
      selection: currentViewId ? { viewId: currentViewId, ids: selection } : null,
    });
  }, [store, currentViewId, selection]);

  // Clear cursor presence when switching views
  useEffect(() => {
    store?.setPresence({ cursor: null });
  }, [store, currentViewId]);

  // Show store errors as a toast
  useEffect(() => {
    if (!store || !store.error) return;
    setToast(store.error);
    const timer = window.setTimeout(() => {
      setToast(null);
      store.clearError();
    }, 4200);
    return () => window.clearTimeout(timer);
  }, [store, storeVersion]);

  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((current) => (current === message ? null : current)), 3000);
  };

  const rememberViewport = (viewId: string | null, value: Viewport = viewport) => {
    if (!viewId) return;
    viewportsByViewRef.current = { ...viewportsByViewRef.current, [viewId]: { ...value } };
  };

  const viewportForView = (viewId: string | null): Viewport =>
    viewId && viewportsByViewRef.current[viewId]
      ? { ...viewportsByViewRef.current[viewId] }
      : { ...DEFAULT_VIEWPORT };

  const handleViewportChange = (next: Viewport) => {
    setViewport(next);
    rememberViewport(currentViewId, next);
  };

  const worldCenter = () => ({
    x: (-viewport.x + canvasSize.w / 2) / viewport.k,
    y: (-viewport.y + canvasSize.h / 2) / viewport.k,
  });

  /** Finds a free spot near the viewport center so new nodes do not cover existing ones. */
  const findFreeNodePosition = (
    nodeWidth: number = DEFAULT_NODE_WIDTH,
    nodeHeight: number = DEFAULT_NODE_HEIGHT,
  ): { x: number; y: number } => {
    const w = nodeWidth;
    const h = nodeHeight;
    const center = worldCenter();
    const baseX = center.x - w / 2;
    const baseY = center.y - h / 2;
    const existing = view ? Object.values(view.nodes ?? {}) : [];
    const margin = 20;
    const stepX = w + margin;
    const stepY = h + margin;
    const collides = (x: number, y: number) =>
      existing.some(
        (node) =>
          x < node.x + node.w + margin &&
          x + w + margin > node.x &&
          y < node.y + node.h + margin &&
          y + h + margin > node.y,
      );
    const candidates: { dx: number; dy: number; distance: number }[] = [];
    for (let dy = -3; dy <= 3; dy += 1) {
      for (let dx = -3; dx <= 3; dx += 1) {
        candidates.push({ dx, dy, distance: dx * dx + dy * dy });
      }
    }
    candidates.sort((a, b) => a.distance - b.distance);
    for (const candidate of candidates) {
      const x = Math.round(baseX + candidate.dx * stepX);
      const y = Math.round(baseY + candidate.dy * stepY);
      if (!collides(x, y)) return { x, y };
    }
    const index = existing.length;
    return { x: Math.round(baseX + (index % 6) * 24), y: Math.round(baseY + (index % 6) * 24) };
  };

  const handleCreateView = (kind: 'diagram' | 'sketch' = 'diagram') => {
    if (!store) return;
    const name = kind === 'sketch' ? defaultSketchName(model) : defaultViewName(model);
    const result = createView(model, name, kind);
    rememberViewport(currentViewId);
    if (store.submit(result.primitives, kind === 'sketch' ? 'Создана Sketch-диаграмма' : 'Создана диаграмма')) {
      viewportsByViewRef.current = {
        ...viewportsByViewRef.current,
        [result.viewId]: { ...DEFAULT_VIEWPORT },
      };
      setCurrentViewId(result.viewId);
      setSelection([]);
      setTreeSelection(null);
      setArmedRelType(null);
      setConnectSourceId(null);
      setExplorerTab('views');
      setViewport({ ...DEFAULT_VIEWPORT });
    }
  };

  const handleCreateC4FromView = (sourceViewId: string) => {
    if (!store) return;
    const sourceView = model.views[sourceViewId];
    if (!sourceView) {
      notify('Диаграмма не найдена');
      return;
    }
    if ((sourceView.kind ?? 'diagram') !== 'diagram') {
      notify('C4-представление создаётся из обычной диаграммы ArchiMate');
      return;
    }
    const result = createC4View(model, sourceViewId);
    if (!result) {
      notify('На диаграмме нет элементов ArchiMate для C4-представления');
      return;
    }
    rememberViewport(currentViewId);
    if (store.submit(result.primitives, 'Создано C4-представление')) {
      viewportsByViewRef.current = {
        ...viewportsByViewRef.current,
        [result.viewId]: { ...DEFAULT_VIEWPORT },
      };
      setCurrentViewId(result.viewId);
      setSelection([]);
      setTreeSelection(null);
      setArmedRelType(null);
      setConnectSourceId(null);
      setExplorerTab('views');
      setViewport({ ...DEFAULT_VIEWPORT });
      notify(
        `C4-представление создано: объектов ${result.nodeCount}, связей ${result.edgeCount}`,
      );
    }
  };

  const handleCreateC4View = () => {
    if (!view) {
      notify('Откройте обычную диаграмму ArchiMate, из которой нужно создать C4-представление');
      return;
    }
    handleCreateC4FromView(view.id);
  };

  const handleOpenCreateElement = () => {
    setCreateElementFolderId(treeSelection?.kind === 'folder' ? treeSelection.id : null);
    setShowCreateElement(true);
  };

  const handleCreateElement = (type: string, name: string, folderId?: string) => {
    if (!store) return;
    const result = createElementInModel(model, type, name, folderId ?? null);
    if (store.submit(result.primitives, 'Создан элемент')) {
      setShowCreateElement(false);
      setExplorerTab('elements');
      setTreeSelection({ kind: 'element', id: result.elementId });
      setSelection([]);
      notify(`Создан элемент «${name}»`);
    }
  };

  const handleRenameElement = (elementId: string, name: string) => {
    if (!store) return;
    store.submit([{ op: 'patch', kind: 'element', id: elementId, data: { name } }], 'Переименование элемента');
  };

  const handleOpenElementDiagram = (elementId: string) => {
    if (!model.elements[elementId]) {
      notify('Элемент не найден');
      return;
    }
    setElementDiagramTargetId(elementId);
  };

  const handleFindElementInTree = (elementId: string) => {
    if (!model.elements[elementId]) {
      notify('Элемент не найден в модели');
      return;
    }
    setSelection([]);
    setTreeSelection({ kind: 'element', id: elementId });
    setExplorerTab('elements');
    setTreeReveal((prev) => ({ id: elementId, nonce: (prev?.nonce ?? 0) + 1 }));
  };

  const handleConfirmElementDiagram = (includedTypes: string[]) => {
    if (!store || !elementDiagramTargetId) return;
    const result = createElementDiagram(model, elementDiagramTargetId, includedTypes);
    setElementDiagramTargetId(null);
    if (!result) {
      notify('Не удалось создать диаграмму по элементу');
      return;
    }
    rememberViewport(currentViewId);
    if (store.submit(result.primitives, 'Создана диаграмма по элементу')) {
      viewportsByViewRef.current = {
        ...viewportsByViewRef.current,
        [result.viewId]: { ...DEFAULT_VIEWPORT },
      };
      setCurrentViewId(result.viewId);
      setSelection([]);
      setTreeSelection(null);
      setArmedRelType(null);
      setConnectSourceId(null);
      setExplorerTab('views');
      setViewport({ ...DEFAULT_VIEWPORT });
      notify(`Диаграмма создана: объектов ${result.nodeCount}, связей ${result.edgeCount}`);
    }
  };

  const handleOpenView = (viewId: string) => {
    if (viewId !== currentViewId) {
      rememberViewport(currentViewId);
      setCurrentViewId(viewId);
      setViewport(viewportForView(viewId));
    }
    setSelection([]);
    setTreeSelection(null);
    setArmedRelType(null);
    setConnectSourceId(null);
  };

  const handleRenameView = (viewId: string, name: string) => {
    if (!store) return;
    store.submit([{ op: 'patch', kind: 'view', id: viewId, data: { name } }], 'Переименование диаграммы');
  };

  const handleDeleteView = (viewId: string) => {
    if (!store) return;
    const primitives = deleteViews(model, [viewId]);
    if (store.submit(primitives, 'Удаление диаграммы')) {
      if (viewportsByViewRef.current[viewId]) {
        const nextMap = { ...viewportsByViewRef.current };
        delete nextMap[viewId];
        viewportsByViewRef.current = nextMap;
      }
      if (currentViewId === viewId) {
        const remaining = Object.keys(model.views).filter((key) => key !== viewId);
        const nextId = remaining[0] ?? null;
        setCurrentViewId(nextId);
        setViewport(viewportForView(nextId));
        setSelection([]);
      }
      if (treeSelection?.kind === 'view' && treeSelection.id === viewId) {
        setTreeSelection(null);
      }
    }
  };

  const handleCreateFolder = () => {
    if (!store) return;
    const result = createFolder(model, null);
    if (store.submit(result.primitives, 'Создана папка')) {
      setTreeSelection({ kind: 'folder', id: result.folderId });
      setSelection([]);
    }
  };

  const handleRenameFolder = (folderId: string, name: string) => {
    if (!store) return;
    store.submit([{ op: 'patch', kind: 'folder', id: folderId, data: { name } }], 'Переименование папки');
  };

  const handleDeleteFolder = (folderId: string) => {
    if (!store) return;
    const primitives = deleteFolders(model, [folderId]);
    if (primitives.length === 0) return;
    if (store.submit(primitives, 'Удаление папки')) {
      setSelection([]);
      if (treeSelection?.kind === 'folder' && treeSelection.id === folderId) {
        setTreeSelection(null);
      }
    }
  };

  const handleAddElement = (type: string) => {
    if (!store) return;
    if (!view || !currentViewId) {
      notify('Создайте или откройте диаграмму');
      return;
    }
    if ((view.kind ?? 'diagram') === 'sketch') {
      notify('Элементы ArchiMate добавляются на обычные диаграммы, а не на Sketch');
      return;
    }
    if (view.viewpoint && !isConceptAllowedByViewpoint(view.viewpoint, type)) {
      notify('Этот тип элемента не входит в выбранную точку зрения диаграммы');
      return;
    }
    if (!store.canEdit()) {
      notify('Проект открыт в режиме просмотра');
      return;
    }
    const position = findFreeNodePosition();
    const name = nextElementName(model, type);
    const result = createElement(
      model,
      currentViewId,
      type,
      position.x,
      position.y,
      name,
    );
    if (store.submit(result.primitives, 'Добавлен элемент')) {
      if (result.nodeId) setSelection([result.nodeId]);
      setTreeSelection(null);
      setArmedRelType(null);
      setConnectSourceId(null);
    }
  };

  const handleAddNote = () => {
    if (!store) return;
    if (!view || !currentViewId) {
      notify('Создайте или откройте диаграмму');
      return;
    }
    if ((view.kind ?? 'diagram') === 'sketch') {
      notify('Заметки добавляются на обычные диаграммы; в Sketch используйте стикеры');
      return;
    }
    if (!store.canEdit()) {
      notify('Проект открыт в режиме просмотра');
      return;
    }
    const position = findFreeNodePosition(180, 90);
    const result = createNote(currentViewId, position.x, position.y);
    if (store.submit(result.primitives, 'Добавлена заметка')) {
      setSelection([result.nodeId]);
      setTreeSelection(null);
      setArmedRelType(null);
      setConnectSourceId(null);
    }
  };

  const handleAddGroup = () => {
    if (!store) return;
    if (!view || !currentViewId) {
      notify('Создайте или откройте диаграмму');
      return;
    }
    if ((view.kind ?? 'diagram') === 'sketch') {
      notify('Группы добавляются на обычные диаграммы; в Sketch используйте стикеры');
      return;
    }
    if (!store.canEdit()) {
      notify('Проект открыт в режиме просмотра');
      return;
    }
    const position = findFreeNodePosition(420, 260);
    const result = createGroup(currentViewId, position.x, position.y);
    if (store.submit(result.primitives, 'Добавлена группа')) {
      setSelection([result.nodeId]);
      setTreeSelection(null);
      setArmedRelType(null);
      setConnectSourceId(null);
    }
  };

  const handleDuplicateSelection = (explicitNodeIds?: string[]) => {
    if (!store) return;
    if (!view || !currentViewId) {
      notify('Создайте или откройте диаграмму');
      return;
    }
    if (!store.canEdit()) {
      notify('Проект открыт в режиме просмотра');
      return;
    }
    const selectedNodeIds = (explicitNodeIds ?? selection).filter((selectedId) => view.nodes?.[selectedId]);
    if (selectedNodeIds.length === 0) {
      notify('Выберите объекты на диаграмме для дублирования');
      return;
    }
    const result = duplicateNodes(model, currentViewId, selectedNodeIds);
    if (!result || result.primitives.length === 0) return;
    if (store.submit(result.primitives, 'Дублирование объектов')) {
      setSelection(result.nodeIds);
      setTreeSelection(null);
      setArmedRelType(null);
      setConnectSourceId(null);
    }
  };

  const handleAddImage = async (file: File) => {
    if (!store) return;
    if (!view || !currentViewId) {
      notify('Создайте или откройте диаграмму');
      return;
    }
    if (!store.canEdit()) {
      notify('Проект открыт в режиме просмотра');
      return;
    }
    const allowed = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'];
    if (!allowed.includes(file.type)) {
      notify('Поддерживаются изображения PNG, JPEG, GIF, WebP и SVG');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      notify('Изображение слишком большое (максимум 4 МБ)');
      return;
    }
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Не удалось прочитать файл изображения'));
        reader.readAsDataURL(file);
      });
      let naturalWidth = 200;
      let naturalHeight = 140;
      if (!file.type.includes('svg')) {
        try {
          await new Promise<void>((resolve, reject) => {
            const image = new Image();
            image.onload = () => {
              naturalWidth = image.naturalWidth || naturalWidth;
              naturalHeight = image.naturalHeight || naturalHeight;
              resolve();
            };
            image.onerror = () => reject(new Error('bad image'));
            image.src = dataUrl;
          });
        } catch {
          // keep default dimensions
        }
      }
      const scale = Math.min(1, 320 / Math.max(1, naturalWidth), 240 / Math.max(1, naturalHeight));
      const width = Math.max(40, Math.round(naturalWidth * scale));
      const height = Math.max(30, Math.round(naturalHeight * scale));
      const extension =
        file.type === 'image/jpeg'
          ? 'jpg'
          : file.type === 'image/svg+xml'
            ? 'svg'
            : file.type.split('/')[1] || 'png';
      const imagePath = `images/${crypto.randomUUID()}.${extension}`;
      const position = findFreeNodePosition(width, height);
      const result = createImageObject(
        currentViewId,
        imagePath,
        dataUrl,
        file.name,
        position.x,
        position.y,
        width,
        height,
      );
      if (store.submit(result.primitives, 'Добавлено изображение')) {
        setSelection([result.nodeId]);
        setTreeSelection(null);
        setArmedRelType(null);
        setConnectSourceId(null);
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Ошибка добавления изображения');
    }
  };

  const handleAddSticky = () => {
    if (!store) return;
    if (!view || !currentViewId) {
      notify('Создайте или откройте диаграмму');
      return;
    }
    if ((view.kind ?? 'diagram') !== 'sketch') {
      notify('Стикеры добавляются на Sketch-диаграммы');
      return;
    }
    if (!store.canEdit()) {
      notify('Проект открыт в режиме просмотра');
      return;
    }
    const position = findFreeNodePosition(180, 100);
    const result = createSticky(currentViewId, position.x, position.y);
    if (store.submit(result.primitives, 'Добавлен стикер')) {
      setSelection([result.nodeId]);
      setTreeSelection(null);
      setArmedRelType(null);
      setConnectSourceId(null);
    }
  };

  const handleAddSketchActor = () => {
    if (!store) return;
    if (!view || !currentViewId) {
      notify('Создайте или откройте диаграмму');
      return;
    }
    if ((view.kind ?? 'diagram') !== 'sketch') {
      notify('Персонажи добавляются на Sketch-диаграммы');
      return;
    }
    if (!store.canEdit()) {
      notify('Проект открыт в режиме просмотра');
      return;
    }
    const position = findFreeNodePosition(90, 120);
    const result = createSketchActor(currentViewId, position.x, position.y);
    if (store.submit(result.primitives, 'Добавлен персонаж')) {
      setSelection([result.nodeId]);
      setTreeSelection(null);
      setArmedRelType(null);
      setConnectSourceId(null);
    }
  };

  const handleAddElementToView = (elementId: string) => {
    if (!store) return;
    if (!view || !currentViewId) {
      notify('Создайте или откройте диаграмму');
      return;
    }
    if ((view.kind ?? 'diagram') === 'sketch') {
      notify('Элементы ArchiMate добавляются на обычные диаграммы, а не на Sketch');
      return;
    }
    const elementToAdd = model.elements[elementId];
    if (view.viewpoint && elementToAdd && !isConceptAllowedByViewpoint(view.viewpoint, elementToAdd.type)) {
      notify('Тип элемента не входит в выбранную точку зрения диаграммы');
      return;
    }
    if (!store.canEdit()) {
      notify('Проект открыт в режиме просмотра');
      return;
    }
    const existingNodeId = findNodeForElement(view, elementId);
    if (existingNodeId) {
      setSelection([existingNodeId]);
      setTreeSelection(null);
      return;
    }
    const position = findFreeNodePosition();
    const primitives = addExistingElementToView(
      model,
      currentViewId,
      elementId,
      position.x,
      position.y,
    );
    if (primitives && primitives.length > 0 && store.submit(primitives, 'Элемент добавлен на диаграмму')) {
      const nodeId = primitives[0].id;
      setSelection(nodeId ? [nodeId] : []);
      setTreeSelection(null);
    }
  };

  const handleDeleteElementFromModel = (elementId: string) => {
    if (!store) return;
    const primitives = deleteElementsFromModel(model, [elementId]);
    if (store.submit(primitives, 'Удаление элемента')) {
      setSelection([]);
      if (treeSelection?.kind === 'element' && treeSelection.id === elementId) {
        setTreeSelection(null);
      }
    }
  };

  const handleDeleteRelationship = (relationshipId: string) => {
    if (!store) return;
    const primitives = deleteRelationshipsFromModel(model, [relationshipId]);
    if (store.submit(primitives, 'Удаление связи')) {
      setSelection([]);
      if (treeSelection?.kind === 'relationship' && treeSelection.id === relationshipId) {
        setTreeSelection(null);
      }
    }
  };

  const handleReverseRelationship = (relationshipId: string) => {
    if (!store) return;
    const primitives = reverseRelationshipDirection(model, relationshipId);
    if (primitives.length === 0) {
      notify('Обратное направление недоступно для этих типов объектов');
      return;
    }
    store.submit(primitives, 'Смена направления связи');
  };

  const handleRemoveFromDiagram = (explicitIds?: string[]) => {
    if (!store || !view || !currentViewId) return;
    const ids = explicitIds ?? selection;
    const nodeIds = ids.filter((selectionId) => view.nodes?.[selectionId]);
    const edgeIds = ids.filter((selectionId) => view.edges?.[selectionId]);
    if (edgeIds.length > 0 && nodeIds.length === 0) {
      setPendingEdgeDeletion({ viewId: currentViewId, edgeIds });
      return;
    }
    const removedNodes = new Set(nodeIds);
    const connectedEdges = new Set(
      Object.values(view.edges ?? {})
        .filter(
          (edge) =>
            (edge.sourceNodeId && removedNodes.has(edge.sourceNodeId)) ||
            (edge.targetNodeId && removedNodes.has(edge.targetNodeId)),
        )
        .map((edge) => edge.id),
    );
    const remainingEdges = edgeIds.filter((edgeId) => !connectedEdges.has(edgeId));
    const primitives = [
      ...deleteNodesFromDiagram(model, currentViewId, nodeIds),
      ...deleteEdgesFromDiagram(model, currentViewId, remainingEdges),
    ];
    if (primitives.length === 0) return;
    if (store.submit(primitives, 'Объекты убраны с диаграммы')) {
      setSelection([]);
    }
  };

  const pendingDeletionEdges = pendingEdgeDeletion
    ? pendingEdgeDeletion.edgeIds
        .map((edgeId) => model.views[pendingEdgeDeletion.viewId]?.edges?.[edgeId])
        .filter((edge): edge is NonNullable<typeof edge> => Boolean(edge))
    : [];
  const pendingDeletionHasModelRelationship = pendingDeletionEdges.some(
    (edge) => edge.relationshipId && Boolean(model.relationships[edge.relationshipId]),
  );

  const handleDeleteEdgesFromDiagram = () => {
    const pending = pendingEdgeDeletion;
    setPendingEdgeDeletion(null);
    if (!pending || !store) return;
    const primitives = deleteEdgesFromDiagram(model, pending.viewId, pending.edgeIds);
    if (primitives.length === 0) return;
    if (store.submit(primitives, 'Связи убраны с диаграммы')) {
      if (currentViewId === pending.viewId) setSelection([]);
      setTreeSelection(null);
    }
  };

  const handleDeleteEdgesFromModel = () => {
    const pending = pendingEdgeDeletion;
    setPendingEdgeDeletion(null);
    if (!pending || !store) return;
    const targetView = model.views[pending.viewId];
    if (!targetView) return;
    const edges = pending.edgeIds
      .map((edgeId) => targetView.edges?.[edgeId])
      .filter((edge): edge is NonNullable<typeof edge> => Boolean(edge));
    const relationshipIds = Array.from(
      new Set(
        edges
          .map((edge) => edge.relationshipId)
          .filter((relationshipId): relationshipId is string =>
            Boolean(relationshipId && model.relationships[relationshipId]),
          ),
      ),
    );
    const diagramOnlyEdgeIds = edges
      .filter((edge) => !edge.relationshipId || !model.relationships[edge.relationshipId])
      .map((edge) => edge.id);
    const primitives = [
      ...deleteRelationshipsFromModel(model, relationshipIds),
      ...deleteEdgesFromDiagram(model, pending.viewId, diagramOnlyEdgeIds),
    ];
    if (primitives.length === 0) return;
    if (
      store.submit(
        primitives,
        relationshipIds.length > 0 ? 'Связи удалены из модели' : 'Связи убраны с диаграммы',
      )
    ) {
      if (currentViewId === pending.viewId) setSelection([]);
      setTreeSelection(null);
    }
  };

  const handleRequestConnection = (request: ConnectionRequest) => {
    setPendingConnection(request);
  };

  const handleConfirmConnectionType = (type: string) => {
    const request = pendingConnection;
    setPendingConnection(null);
    if (!request || !store) return;
    const result = createRelationship(
      model,
      request.viewId,
      request.sourceNodeId,
      request.targetNodeId,
      type,
      request.sourceAnchor,
      request.targetAnchor,
    );
    if (!result) {
      notify('Не удалось создать связь: элементы не найдены в модели');
      return;
    }
    if (result.primitives.length === 0) {
      setSelection([result.edgeId]);
      setTreeSelection(null);
      setArmedRelType(null);
      notify('Такая связь уже есть на диаграмме');
      return;
    }
    const label = `Связь: ${relationshipTypeDef(type).label}${result.reused ? ' (существующая)' : ''}`;
    if (store.submit(result.primitives, label)) {
      setSelection([result.edgeId]);
      setTreeSelection(null);
      setArmedRelType(null);
      if (result.reversed) {
        const requestView = model.views[request.viewId];
        const requestSource = requestView?.nodes?.[request.sourceNodeId];
        const requestTarget = requestView?.nodes?.[request.targetNodeId];
        const sourceName = requestSource?.elementId
          ? model.elements[requestSource.elementId]?.name
          : undefined;
        const targetName = requestTarget?.elementId
          ? model.elements[requestTarget.elementId]?.name
          : undefined;
        notify(
          `Связь направлена «${targetName ?? 'цель'}» → «${sourceName ?? 'источник'}» по нотации ArchiMate`,
        );
      } else if (result.reused) {
        notify('Использована существующая связь модели');
      }
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const isTyping = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (pendingEdgeDeletion || pendingConnection) {
        if (event.key === 'Escape') {
          setPendingEdgeDeletion(null);
          setPendingConnection(null);
        }
        return;
      }
      if (isTyping(event.target) || !store) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.code === 'KeyZ') {
        event.preventDefault();
        if (event.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if (mod && event.code === 'KeyY') {
        event.preventDefault();
        store.redo();
        return;
      }
      if (mod && event.code === 'KeyD') {
        event.preventDefault();
        handleDuplicateSelection();
        return;
      }
      if (event.key === 'Escape') {
        setArmedRelType(null);
        setConnectSourceId(null);
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (selection.length > 0 && view) {
          event.preventDefault();
          handleRemoveFromDiagram();
          return;
        }
        if (treeSelection?.kind === 'element' && model.elements[treeSelection.id]) {
          event.preventDefault();
          const element = model.elements[treeSelection.id];
          if (
            window.confirm(
              `Удалить элемент «${element.name}» из модели со всеми связями и представлениями на диаграммах?`,
            )
          ) {
            handleDeleteElementFromModel(element.id);
          }
          return;
        }
        if (treeSelection?.kind === 'relationship' && model.relationships[treeSelection.id]) {
          event.preventDefault();
          if (window.confirm('Удалить связь из модели? Она исчезнет со всех диаграмм.')) {
            handleDeleteRelationship(treeSelection.id);
          }
          return;
        }
        if (treeSelection?.kind === 'view' && model.views[treeSelection.id]) {
          event.preventDefault();
          const viewData = model.views[treeSelection.id];
          if (window.confirm(`Удалить диаграмму «${viewData.name}»? Элементы модели останутся.`)) {
            handleDeleteView(viewData.id);
          }
          return;
        }
        if (treeSelection?.kind === 'folder' && model.folders[treeSelection.id]) {
          event.preventDefault();
          const folder = model.folders[treeSelection.id];
          if (window.confirm(`Удалить папку «${folder.name}» со всем содержимым?`)) {
            handleDeleteFolder(treeSelection.id);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleCanvasSelection = (ids: string[]) => {
    setSelection(ids);
    setTreeSelection(null);
  };

  const handleArmRelType = (type: string | null) => {
    setArmedRelType(type);
    setConnectSourceId(null);
  };

  const handleExport = async () => {
    if (!store) return;
    setExporting(true);
    try {
      const response = await fetch(`/api/projects/${id}/export`, {
        headers: { Authorization: `Bearer ${getToken() ?? ''}` },
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error((data as { error?: string }).error || 'Не удалось экспортировать модель');
      }
      const blob = await response.blob();
      let filename = `${store.projectName || details?.project.name || 'model'}.archimate`;
      const disposition = response.headers.get('Content-Disposition') ?? '';
      const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
      const plain = /filename="?([^";]+)"?/i.exec(disposition);
      if (star) {
        try {
          filename = decodeURIComponent(star[1]);
        } catch {
          // keep fallback name
        }
      } else if (plain) {
        filename = plain[1];
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      notify('Модель экспортирована в формате Archi (.archimate)');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Ошибка экспорта');
    } finally {
      setExporting(false);
    }
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !store) return;
    if (
      !window.confirm(
        `Импорт файла «${file.name}» заменит текущую модель проекта (элементы, связи и диаграммы) у всех участников. Продолжить?`,
      )
    ) {
      return;
    }
    setImporting(true);
    try {
      const buffer = await file.arrayBuffer();
      const response = await fetch(`/api/projects/${id}/import`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${getToken() ?? ''}`,
          'Content-Type': 'application/octet-stream',
        },
        body: buffer,
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        elements?: number;
        relationships?: number;
        views?: number;
        images?: number;
        warnings?: string[];
      };
      if (!response.ok) {
        throw new Error(data.error || 'Не удалось импортировать модель');
      }
      setSelection([]);
      setTreeSelection(null);
      setArmedRelType(null);
      setConnectSourceId(null);
      const warningCount = Array.isArray(data.warnings) ? data.warnings.length : 0;
      if (warningCount > 0) {
        console.warn('Импорт .archimate: предупреждения', data.warnings);
      }
      notify(
        `Импортировано: элементов ${data.elements ?? 0}, связей ${data.relationships ?? 0}, диаграмм ${data.views ?? 0}` +
          ((data.images ?? 0) > 0 ? `, изображений ${data.images}` : '') +
          (warningCount > 0 ? `, предупреждений: ${warningCount}` : ''),
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Ошибка импорта');
    } finally {
      setImporting(false);
    }
  };

  if (loadError) {
    return (
      <div className="fullscreen-center column">
        <div className="error-banner">{loadError}</div>
        <button className="btn btn-primary" onClick={() => navigate('/projects')}>
          К проектам
        </button>
      </div>
    );
  }

  if (!details || !store) {
    return <div className="fullscreen-center">Загрузка проекта…</div>;
  }

  const role: Role = store.role ?? details.project.role;
  const canEdit = store.canEdit();
  const handleNavigateIssue = (issue: ValidationIssue) => {
    if (issue.viewId) {
      const targetView = model.views[issue.viewId];
      setCurrentViewId(issue.viewId);
      setExplorerTab('views');
      setArmedRelType(null);
      setConnectSourceId(null);
      setSelection(issue.nodeId ? [issue.nodeId] : []);
      const node = issue.nodeId ? targetView?.nodes?.[issue.nodeId] : undefined;
      setTreeSelection(
        node && (node.kind ?? 'element') === 'element' && node.elementId
          ? { kind: 'element', id: node.elementId }
          : null,
      );
    } else if (issue.elementId) {
      setExplorerTab('elements');
      setTreeSelection({ kind: 'element', id: issue.elementId });
    } else if (issue.relationshipId) {
      setExplorerTab('relationships');
      setTreeSelection({ kind: 'relationship', id: issue.relationshipId });
    }
    setShowValidation(false);
  };

  const statusLabel =
    store.status === 'open'
      ? store.pending.length > 0
        ? 'Сохранение…'
        : 'Сохранено'
      : store.status === 'reconnecting'
        ? 'Переподключение…'
        : store.status === 'connecting'
          ? 'Подключение…'
          : 'Отключено';
  const statusClass =
    store.status === 'open'
      ? store.pending.length > 0
        ? 'status saving'
        : 'status ok'
      : store.status === 'reconnecting' || store.status === 'connecting'
        ? 'status warn'
        : 'status bad';
  const onlineUsers = Array.from(store.users.values());
  const visibleAvatars = onlineUsers.slice(0, 8);
  const selectedEdgeForHint = view && selection.length === 1 ? view.edges[selection[0]] : undefined;
  const hint = armedRelType
    ? `Режим связи «${relationshipTypeDef(armedRelType).label}»: кликните исходный элемент, затем целевой. Esc — отмена.`
    : selectedEdgeForHint && canEdit
      ? 'Связь: конец — переподключить (в пустое место — отвязать) · «+» — излом · Ctrl+клик/двойной клик — удалить излом · Delete — удалить с выбором (с диаграммы/из модели)'
      : !canEdit
        ? 'Режим просмотра: редактирование недоступно'
        : 'Колесо — масштаб · Space/средняя кнопка — перемещение · Shift+клик — мультивыбор · Синяя пиктограмма — протянуть связь · Перетащите объект на другой, чтобы вложить · Направляющие выравнивания; Alt — без привязки';

  return (
    <div className="editor">
      <header className="editor-topbar">
        <div className="topbar-left">
          <button className="btn btn-ghost" onClick={() => navigate('/projects')}>
            ← Проекты
          </button>
          <div className="project-title-block">
            <span className="project-title">{store.projectName || details.project.name}</span>
            <span className={`role-badge role-${role.toLowerCase()}`}>{ROLE_LABEL[role]}</span>
          </div>
        </div>
        <div className="topbar-center">
          <span className={statusClass}>
            <span className="status-dot" />
            {statusLabel}
          </span>
        </div>
        <div className="topbar-right">
          <div className="avatars" title={`Онлайн: ${onlineUsers.length}`}>
            {visibleAvatars.map((online) => {
              const initials = (online.displayName || online.username)
                .split(/\s+/)
                .map((part) => part[0])
                .slice(0, 2)
                .join('')
                .toUpperCase();
              return (
                <span
                  key={online.userId}
                  className="avatar"
                  style={{ background: online.color }}
                  title={`${online.displayName} (@${online.username})${online.userId === user?.id ? ' — это вы' : ''}`}
                >
                  {initials}
                </span>
              );
            })}
            {onlineUsers.length > visibleAvatars.length && (
              <span className="avatar avatar-more">+{onlineUsers.length - visibleAvatars.length}</span>
            )}
          </div>
          <button
            className="btn btn-ghost btn-icon"
            title="Отменить (Ctrl+Z)"
            disabled={!canEdit || store.undoStack.length === 0}
            onClick={() => store.undo()}
          >
            ↶
          </button>
          <button
            className="btn btn-ghost btn-icon"
            title="Повторить (Ctrl+Shift+Z)"
            disabled={!canEdit || store.redoStack.length === 0}
            onClick={() => store.redo()}
          >
            ↷
          </button>
          {canEdit && (
            <>
              <button
                className="btn btn-ghost btn-sm"
                title="Импортировать модель из файла Archi (.archimate)"
                disabled={importing}
                onClick={() => importInputRef.current?.click()}
              >
                {importing ? 'Импорт…' : 'Импорт'}
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept=".archimate,.xml,application/xml,text/xml"
                style={{ display: 'none' }}
                onChange={handleImportFile}
              />
            </>
          )}
          <button
            className="btn btn-ghost btn-sm"
            title="Экспортировать модель в файл Archi (.archimate)"
            disabled={exporting}
            onClick={() => void handleExport()}
          >
            {exporting ? 'Экспорт…' : 'Экспорт'}
          </button>
          <button
            className="btn btn-ghost btn-sm"
            title="Скачать HTML-отчёт по модели с диаграммами"
            onClick={() => downloadHtmlReport(model, details.project.name)}
          >
            Отчёт
          </button>
          <button
            className="btn btn-ghost btn-sm"
            title="Открыть отчёт для печати или сохранения в PDF"
            onClick={() => {
              try {
                openPrintableReport(model, details.project.name);
              } catch (error) {
                notify(error instanceof Error ? error.message : 'Не удалось открыть печать');
              }
            }}
          >
            PDF
          </button>
          <button
            className="btn btn-ghost btn-sm"
            title="Проверка модели"
            onClick={() => setShowValidation(true)}
          >
            Проверка{validationIssues.length > 0 ? ` (${validationIssues.length})` : ''}
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => setShowMembers(true)}>
            Участники
          </button>
          {role === 'OWNER' && (
            <button
              className="btn btn-ghost btn-sm"
              title="Получить iframe-код для встраивания в Confluence"
              onClick={() => setShowEmbed(true)}
            >
              Встроить
            </button>
          )}
          {user?.isAdmin && (
            <button
              className="btn btn-ghost btn-sm"
              title="Администрирование пользователей"
              onClick={() => navigate('/admin')}
            >
              Админка
            </button>
          )}
          {role === 'OWNER' && (
            <button
              className="btn btn-ghost btn-sm"
              title="Журнал действий проекта"
              onClick={() => setShowAudit(true)}
            >
              Журнал
            </button>
          )}
          <span className="user-chip" title={user?.username}>
            {user?.displayName || user?.username}
          </span>
          <button className="btn btn-ghost btn-sm" title="Сменить пароль" onClick={() => setShowPassword(true)}>
            Пароль
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              logout();
              navigate('/login', { replace: true });
            }}
          >
            Выйти
          </button>
        </div>
      </header>

      <div className="editor-body">
        <WindowManager
          center={(
            <main className="canvas-area">
              {view ? (
                <Canvas
                  store={store}
                  view={view}
                  model={model}
                  viewport={viewport}
                  onViewportChange={handleViewportChange}
                  onSizeChange={setCanvasSize}
                  selection={selection}
                  onSelectionChange={handleCanvasSelection}
                  armedRelType={armedRelType}
                  connectSourceId={connectSourceId}
                  onConnectSourceChange={setConnectSourceId}
                  onRequestConnection={handleRequestConnection}
                  onRelationCreated={() => setArmedRelType(null)}
                  onNotice={notify}
                  onDuplicateNodes={(nodeIds) => handleDuplicateSelection(nodeIds)}
                  onRemoveObjects={(ids) => handleRemoveFromDiagram(ids)}
                  onFindInElementTree={handleFindElementInTree}
                  onCreateElementDiagram={handleOpenElementDiagram}
                  onDeleteElementFromModel={handleDeleteElementFromModel}
                  onReverseRelationship={handleReverseRelationship}
                  readOnly={!canEdit}
                />
              ) : (
                <div className="canvas-placeholder">
                  <h3>Нет открытой диаграммы</h3>
                  <p className="muted">Создайте диаграмму, чтобы добавлять элементы и связи.</p>
                  {canEdit && (
                    <button className="btn btn-primary" onClick={() => handleCreateView()}>
                      + Создать диаграмму
                    </button>
                  )}
                </div>
              )}
              <div className="statusbar">
                <span className="statusbar-hint">{hint}</span>
                <span className="statusbar-zoom">{Math.round(viewport.k * 100)}%</span>
              </div>
            </main>
          )}
          renderWindow={(windowId) => {
            if (windowId === 'model') {
              return (
                <ModelExplorer
                  model={model}
                  currentViewId={currentViewId}
                  activeTab={explorerTab}
                  onTabChange={setExplorerTab}
                  onOpenView={handleOpenView}
                  onCreateView={() => handleCreateView('diagram')}
                  onCreateSketchView={() => handleCreateView('sketch')}
                  onCreateC4View={handleCreateC4View}
                  onCreateC4FromView={handleCreateC4FromView}
                  onReverseRelationship={handleReverseRelationship}
                  onRenameView={handleRenameView}
                  onDeleteView={handleDeleteView}
                  onCreateFolder={handleCreateFolder}
                  onRenameFolder={handleRenameFolder}
                  onDeleteFolder={handleDeleteFolder}
                  onSelectFolder={(folderId) => {
                    setTreeSelection({ kind: 'folder', id: folderId });
                    setSelection([]);
                  }}
                  onSelectElement={(elementId) => {
                    setTreeSelection({ kind: 'element', id: elementId });
                    setSelection([]);
                  }}
                  onCreateElement={handleOpenCreateElement}
                  onRenameElement={handleRenameElement}
                  onDeleteElement={handleDeleteElementFromModel}
                  onCreateElementDiagram={handleOpenElementDiagram}
                  onAddElementToView={handleAddElementToView}
                  onSelectRelationship={(relationshipId) => {
                    setTreeSelection({ kind: 'relationship', id: relationshipId });
                    setSelection([]);
                  }}
                  onDeleteRelationship={handleDeleteRelationship}
                  treeSelection={treeSelection}
                  revealElement={treeReveal}
                  canEdit={canEdit}
                />
              );
            }
            if (windowId === 'palette') {
              return (
                <Palette
                  armedRelType={armedRelType}
                  onArmRelType={handleArmRelType}
                  onAddElement={handleAddElement}
                  onAddNote={handleAddNote}
                  onAddGroup={handleAddGroup}
                  onAddSticky={handleAddSticky}
                  onAddSketchActor={handleAddSketchActor}
                  onAddImage={(file) => void handleAddImage(file)}
                  viewKind={
                    view?.kind === 'sketch' ? 'sketch' : view?.kind === 'c4' ? 'c4' : 'diagram'
                  }
                  viewpoint={
                    view?.kind === 'sketch' || view?.kind === 'c4' ? undefined : view?.viewpoint
                  }
                  disabled={!view || !canEdit}
                  canEdit={canEdit}
                />
              );
            }
            return (
              <Inspector
                store={store}
                model={model}
                view={view}
                currentViewId={currentViewId}
                selection={selection}
                treeSelection={treeSelection}
                canEdit={canEdit}
                onAddElementToView={handleAddElementToView}
                onCreateElementDiagram={handleOpenElementDiagram}
                onFindInElementTree={handleFindElementInTree}
                onRemoveFromDiagram={() => handleRemoveFromDiagram()}
                onDuplicateSelection={() => handleDuplicateSelection()}
                onDeleteElementFromModel={handleDeleteElementFromModel}
                onDeleteRelationship={handleDeleteRelationship}
                onDeleteView={handleDeleteView}
                onDeleteFolder={handleDeleteFolder}
                onNotice={notify}
              />
            );
          }}
        />
      </div>

      {showCreateElement && (
        <CreateElementModal
          model={model}
          initialFolderId={createElementFolderId}
          onCancel={() => setShowCreateElement(false)}
          onCreate={handleCreateElement}
        />
      )}
      {elementDiagramTargetId && (
        <CreateElementDiagramModal
          model={model}
          elementId={elementDiagramTargetId}
          onCancel={() => setElementDiagramTargetId(null)}
          onCreate={handleConfirmElementDiagram}
        />
      )}
      {pendingConnection && (
        <ConnectionTypeModal
          request={pendingConnection}
          model={model}
          defaultType={armedRelType}
          onCancel={() => setPendingConnection(null)}
          onConfirm={handleConfirmConnectionType}
        />
      )}
      {pendingEdgeDeletion && (
        <DeleteConnectionModal
          count={pendingEdgeDeletion.edgeIds.length}
          hasModelRelationship={pendingDeletionHasModelRelationship}
          onCancel={() => setPendingEdgeDeletion(null)}
          onDeleteFromDiagram={handleDeleteEdgesFromDiagram}
          onDeleteFromModel={handleDeleteEdgesFromModel}
        />
      )}
      {showPassword && <ChangePasswordModal onClose={() => setShowPassword(false)} />}
      {showAudit && <AuditModal projectId={details.project.id} onClose={() => setShowAudit(false)} />}
      {showEmbed && details && (
        <EmbedModal
          projectId={details.project.id}
          currentViewId={currentViewId}
          onClose={() => setShowEmbed(false)}
        />
      )}
      {showValidation && (
        <ValidationModal
          model={model}
          onClose={() => setShowValidation(false)}
          onNavigate={handleNavigateIssue}
        />
      )}
      {showMembers && (
        <MembersModal
          projectId={details.project.id}
          members={details.members}
          isOwner={role === 'OWNER'}
          currentUserId={user?.id}
          onClose={() => setShowMembers(false)}
          onChanged={refreshDetails}
        />
      )}

      {(store.status === 'kicked' || store.status === 'deleted' || store.status === 'closed') && (
        <div className="overlay">
          <div className="overlay-card">
            <h2>{store.status === 'deleted' ? 'Проект удалён' : 'Сессия завершена'}</h2>
            <p>{store.error ?? 'Соединение с проектом потеряно.'}</p>
            <div className="row">
              <button className="btn btn-primary" onClick={() => navigate('/projects')}>
                К проектам
              </button>
              {store.status === 'closed' && (
                <button className="btn btn-outline" onClick={() => store.reconnectNow()}>
                  Переподключиться
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
