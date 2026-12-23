import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api';
import { EditorStore } from '../collab/editorStore';
import { Canvas } from '../editor/Canvas';
import type { Viewport } from '../editor/types';
import { elementLayer, elementTypeDef, relationshipTypeDef } from '../model/archimate';
import {
  normalizeModel,
  type DiagramEdge,
  type DiagramNode,
  type DiagramView,
  type ModelProperty,
  type ModelState,
} from '../model/state';
import { renderMarkdown } from '../report/markdown';

interface EmbedSnapshot {
  projectId: string;
  projectName: string;
  model: unknown;
  seq: number;
}

function propertyRows(properties: ModelProperty[] | undefined) {
  if (!properties || properties.length === 0) return <span className="muted small">Нет свойств</span>;
  return (
    <div className="embed-properties">
      {properties.map((property, index) => (
        <div key={`${property.key}-${index}`} className="embed-property-row">
          <span className="embed-property-key">{property.key || '—'}</span>
          <span>{property.value}</span>
        </div>
      ))}
    </div>
  );
}

function Documentation({ text }: { text?: string }) {
  if (!text || !text.trim()) return <span className="muted small">Нет описания</span>;
  return <div className="markdown-preview" dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;
}

function formatCount(value: number): string {
  return String(value);
}

function renderNodeProperties(node: DiagramNode, model: ModelState, view: DiagramView) {
  const kind = node.kind ?? 'element';
  if (kind === 'element') {
    const element = node.elementId ? model.elements[node.elementId] : undefined;
    if (!element) {
      return (
        <>
          <div className="embed-kind">Элемент</div>
          <h3>Элемент удалён из модели</h3>
        </>
      );
    }
    const def = elementTypeDef(element.type);
    const layer = elementLayer(element.type);
    return (
      <>
        <div className="embed-kind">Элемент · {layer.label}</div>
        <h3>{element.name}</h3>
        <div className="embed-subtitle">{def.label}</div>
        {view.kind === 'c4' && (
          <div className="embed-section">
            <div className="embed-label">C4-представление</div>
            <div className="muted small">
              Объект представляет элемент ArchiMate «{element.name}».
            </div>
          </div>
        )}
        <div className="embed-section">
          <div className="embed-label">Документация</div>
          <Documentation text={element.documentation} />
        </div>
        <div className="embed-section">
          <div className="embed-label">Свойства</div>
          {propertyRows(element.properties)}
        </div>
      </>
    );
  }
  if (kind === 'note') {
    return (
      <>
        <div className="embed-kind">Заметка</div>
        <h3>Заметка</h3>
        <div className="embed-section">
          <Documentation text={node.text} />
        </div>
      </>
    );
  }
  if (kind === 'group') {
    return (
      <>
        <div className="embed-kind">Группа</div>
        <h3>{node.name || 'Группа'}</h3>
      </>
    );
  }
  if (kind === 'reference') {
    const target = node.referencedViewId ? model.views[node.referencedViewId] : undefined;
    return (
      <>
        <div className="embed-kind">Ссылка на диаграмму</div>
        <h3>{target?.name ?? 'Диаграмма не найдена'}</h3>
      </>
    );
  }
  if (kind === 'sticky') {
    return (
      <>
        <div className="embed-kind">Стикер</div>
        <div className="embed-section">
          <Documentation text={node.text} />
        </div>
      </>
    );
  }
  if (kind === 'sketchActor') {
    return (
      <>
        <div className="embed-kind">Персонаж Sketch</div>
        <h3>{node.name || 'Персонаж'}</h3>
      </>
    );
  }
  if (kind === 'image') {
    const image = node.imagePath ? model.images?.[node.imagePath] : undefined;
    return (
      <>
        <div className="embed-kind">Изображение</div>
        <h3>{image?.name || node.imagePath || 'Изображение'}</h3>
      </>
    );
  }
  return null;
}

function renderEdgeProperties(edge: DiagramEdge, model: ModelState, view: DiagramView) {
  const relationship = edge.relationshipId ? model.relationships[edge.relationshipId] : undefined;
  if (!relationship) {
    return (
      <>
        <div className="embed-kind">Связь на диаграмме</div>
        <h3>Соединение без связи модели</h3>
        <div className="muted small">Диаграммное соединение не является связью ArchiMate-модели.</div>
      </>
    );
  }
  const source = model.elements[relationship.sourceId];
  const target = model.elements[relationship.targetId];
  const def = relationshipTypeDef(relationship.type);
  return (
    <>
      <div className="embed-kind">Связь · {def.label}</div>
      <h3>{relationship.name?.trim() || `${source?.name ?? '?'} → ${target?.name ?? '?'}`}</h3>
      <div className="embed-subtitle">
        {source?.name ?? 'Элемент удалён'} → {target?.name ?? 'Элемент удалён'}
      </div>
      {view.kind === 'c4' && (
        <div className="muted small">C4-представление связи ArchiMate.</div>
      )}
      <div className="embed-section">
        <div className="embed-label">Документация</div>
        <Documentation text={relationship.documentation} />
      </div>
      <div className="embed-section">
        <div className="embed-label">Свойства</div>
        {propertyRows(relationship.properties)}
      </div>
    </>
  );
}

export function EmbedPage() {
  const { token = '' } = useParams<{ token: string }>();
  const [snapshot, setSnapshot] = useState<EmbedSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [currentViewId, setCurrentViewId] = useState<string | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [viewport, setViewport] = useState<Viewport>({ x: 40, y: 40, k: 1 });
  const [canvasSize, setCanvasSize] = useState({ w: 800, h: 600 });

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setSnapshot(null);
    api<EmbedSnapshot>(`/api/embed/${encodeURIComponent(token)}`)
      .then((data) => {
        if (!cancelled) setSnapshot(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Не удалось загрузить встроенное представление');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const model = useMemo(
    () => (snapshot ? normalizeModel(snapshot.model, snapshot.projectName) : null),
    [snapshot],
  );
  const store = useMemo(() => {
    if (!snapshot || !model) return null;
    const next = new EditorStore(snapshot.projectId, '');
    next.confirmed = model;
    next.visible = model;
    next.role = 'VIEWER';
    next.modelLoaded = true;
    next.projectName = snapshot.projectName;
    next.seq = snapshot.seq;
    return next;
  }, [snapshot, model]);
  useEffect(() => () => store?.disconnect(), [store]);

  const views = useMemo(
    () => (model ? Object.values(model.views) : []),
    [model],
  );
  const view = useMemo(
    () => (model && currentViewId ? (model.views[currentViewId] ?? null) : null),
    [model, currentViewId],
  );

  useEffect(() => {
    if (!model || !snapshot) return;
    const queryView = new URLSearchParams(window.location.search).get('view');
    const initial =
      queryView && model.views[queryView]
        ? queryView
        : (Object.values(model.views)[0]?.id ?? null);
    setCurrentViewId((prev) => (prev && model.views[prev] ? prev : initial));
    setSelection([]);
    document.title = `${snapshot.projectName} — WebArchi`;
  }, [model, snapshot]);

  useEffect(() => {
    return () => {
      document.title = 'WebArchi — ArchiMate в браузере';
    };
  }, []);

  useEffect(() => {
    if (!view || canvasSize.w <= 0 || canvasSize.h <= 0) return;
    const nodes = Object.values(view.nodes ?? {});
    if (nodes.length === 0) {
      setViewport({ x: 40, y: 40, k: 1 });
      return;
    }
    const minX = Math.min(...nodes.map((node) => node.x));
    const minY = Math.min(...nodes.map((node) => node.y));
    const maxX = Math.max(...nodes.map((node) => node.x + node.w));
    const maxY = Math.max(...nodes.map((node) => node.y + node.h));
    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);
    const padding = 40;
    const k = Math.max(
      0.15,
      Math.min(1.6, (canvasSize.w - padding * 2) / width, (canvasSize.h - padding * 2) / height),
    );
    setViewport({
      k,
      x: (canvasSize.w - width * k) / 2 - minX * k,
      y: (canvasSize.h - height * k) / 2 - minY * k,
    });
  }, [currentViewId, canvasSize.w, canvasSize.h, view]);

  const selectView = (viewId: string) => {
    setCurrentViewId(viewId);
    setSelection([]);
    const url = new URL(window.location.href);
    url.searchParams.set('view', viewId);
    window.history.replaceState(null, '', url);
  };

  const selectedNode =
    selection.length === 1 && view?.nodes?.[selection[0]] ? view.nodes[selection[0]] : null;
  const selectedEdge =
    selection.length === 1 && view?.edges?.[selection[0]] ? view.edges[selection[0]] : null;

  if (error) {
    return (
      <div className="embed-page embed-message">
        <h1>Встроенное представление недоступно</h1>
        <p>{error}</p>
      </div>
    );
  }
  if (!snapshot || !model || !store) {
    return <div className="embed-page embed-message">Загрузка встроенного представления…</div>;
  }

  return (
    <div className="embed-page">
      <header className="embed-topbar">
        <div className="embed-project">
          <strong>{snapshot.projectName}</strong>
          <span className="embed-badge">Только просмотр</span>
        </div>
        <div className="embed-view-select">
          <label htmlFor="embed-view">Диаграмма</label>
          <select
            id="embed-view"
            className="select"
            value={currentViewId ?? ''}
            onChange={(event) => selectView(event.target.value)}
            disabled={views.length === 0}
          >
            {views.length === 0 && <option value="">Нет диаграмм</option>}
            {views.map((item) => (
              <option key={item.id} value={item.id}>
                {item.kind === 'sketch' ? 'Sketch: ' : item.kind === 'c4' ? 'C4: ' : ''}
                {item.name}
              </option>
            ))}
          </select>
        </div>
      </header>
      <div className="embed-body">
        <main className="embed-canvas">
          {view ? (
            <Canvas
              store={store}
              view={view}
              model={model}
              viewport={viewport}
              onViewportChange={setViewport}
              onSizeChange={setCanvasSize}
              selection={selection}
              onSelectionChange={setSelection}
              armedRelType={null}
              connectSourceId={null}
              onConnectSourceChange={() => {}}
              onRequestConnection={() => {}}
              onRelationCreated={() => {}}
              onNotice={() => {}}
              readOnly
            />
          ) : (
            <div className="embed-empty">
              <h3>В проекте нет диаграмм</h3>
              <p className="muted">Модель доступна только для чтения.</p>
            </div>
          )}
        </main>
        <aside className="embed-props">
          <div className="embed-props-title">Свойства</div>
          <div className="embed-props-scroll">
            {selectedNode
              ? renderNodeProperties(selectedNode, model, view!)
              : selectedEdge
                ? renderEdgeProperties(selectedEdge, model, view!)
                : selection.length > 1
                  ? (
                    <>
                      <div className="embed-kind">Выделение</div>
                      <h3>Выбрано объектов: {selection.length}</h3>
                      <p className="muted small">Выберите один объект на диаграмме, чтобы увидеть его свойства.</p>
                    </>
                  )
                  : view
                    ? (
                      <>
                        <div className="embed-kind">Диаграмма</div>
                        <h3>{view.name}</h3>
                        <div className="embed-subtitle">
                          Объектов: {formatCount(Object.keys(view.nodes ?? {}).length)} · Связей:{' '}
                          {formatCount(Object.keys(view.edges ?? {}).length)}
                        </div>
                        <div className="embed-section">
                          <div className="embed-label">Документация</div>
                          <Documentation text={view.documentation} />
                        </div>
                        <div className="embed-section">
                          <div className="embed-label">Свойства</div>
                          {propertyRows(view.properties)}
                        </div>
                        <div className="embed-section">
                          <div className="embed-label">Модель</div>
                          <div>{model.meta.name}</div>
                          <Documentation text={model.meta.documentation} />
                        </div>
                      </>
                    )
                    : (
                      <p className="muted">Выберите диаграмму.</p>
                    )}
          </div>
        </aside>
      </div>
    </div>
  );
}
