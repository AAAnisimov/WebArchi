import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { EditorStore } from '../collab/editorStore';
import { LAYER_BY_ID, elementTypeDef, relationshipTypeDef } from '../model/archimate';
import { canNestNodes, collectNodeDescendants, createRelationship, syncContainment } from '../model/actions';
import { computeNodeAlignment, type AlignmentGuide } from '../model/alignmentGuides';
import {
  c4Header,
  c4RelationshipLabel,
  c4TypeDef,
  effectiveC4Technology,
  effectiveC4Type,
} from '../model/c4';
import { effectiveFont } from '../model/font';
import {
  alignmentAnchor,
  defaultVerticalTextAlignment,
  effectiveTextAlignment,
  effectiveVerticalTextAlignment,
  verticalTextY,
} from '../model/alignment';
import {
  ANCHOR_SEGMENTS_PER_SIDE,
  ANCHOR_SIDES,
  anchorPoint,
  clamp,
  edgePoints,
  isAnchorSide,
  nearestAnchor,
  pickAnchor,
  polylineMidpoint,
  rectsIntersect,
  round2,
  snapPointToOrthogonal,
  wrapText,
  type Rect,
} from '../model/diagramGeometry';
import {
  anchorDirection,
  autoRouteEdgeAdaptive,
  type EdgeRoute,
  type RoutingObstacle,
} from '../model/edgeRouting';
import type { Primitive } from '../model/ops';
import type { AnchorSide, DiagramEdge, DiagramNode, DiagramView, ModelState, Point } from '../model/state';
import {
  isUndirectedRelationshipType,
  isValidRelationship,
  relationshipOrientation,
} from '../model/validation';
import { ContextMenu, type ContextMenuItem } from '../components/ContextMenu';
import { ArchiIcon } from './icons';
import type { ConnectionRequest, Size, Viewport } from './types';

interface CanvasProps {
  store: EditorStore;
  view: DiagramView;
  model: ModelState;
  viewport: Viewport;
  onViewportChange: (viewport: Viewport) => void;
  onSizeChange: (size: Size) => void;
  selection: string[];
  onSelectionChange: (ids: string[]) => void;
  armedRelType: string | null;
  connectSourceId: string | null;
  onConnectSourceChange: (id: string | null) => void;
  onRequestConnection: (request: ConnectionRequest) => void;
  onRelationCreated: () => void;
  onNotice: (message: string) => void;
  onDuplicateNodes?: (nodeIds: string[]) => void;
  onRemoveObjects?: (ids: string[]) => void;
  onFindInElementTree?: (elementId: string) => void;
  onCreateElementDiagram?: (elementId: string) => void;
  onDeleteElementFromModel?: (elementId: string) => void;
  onReverseRelationship?: (relationshipId: string) => void;
  readOnly: boolean;
}

type Interaction =
  | { type: 'pan'; startX: number; startY: number; vx: number; vy: number }
  | { type: 'marquee'; startWorld: Point; currentWorld: Point; additive: boolean }
  | {
      type: 'nodes';
      startClient: Point;
      items: { id: string; x: number; y: number }[];
      rootIds: string[];
      moved: boolean;
      dx: number;
      dy: number;
      guides: AlignmentGuide[];
    }
  | { type: 'bendpoint'; edgeId: string; index: number; points: Point[]; original: Point[] }
  | { type: 'resize'; nodeId: string; startClient: Point; startW: number; startH: number; w: number; h: number }
  | {
      type: 'connect';
      sourceNodeId: string;
      sourceAnchor: AnchorSide | null;
      currentWorld: Point;
    }
  | {
      type: 'endpoint';
      edgeId: string;
      end: 'source' | 'target';
      currentWorld: Point;
    };

function orderNodesForRender(nodes: Record<string, DiagramNode>): DiagramNode[] {
  const list = Object.values(nodes);
  const groups = list.filter((node) => (node.kind ?? 'element') === 'group');
  const others = list.filter((node) => (node.kind ?? 'element') !== 'group');
  const ordered: DiagramNode[] = [];
  const children = new Map<string, DiagramNode[]>();
  const roots: DiagramNode[] = [];
  for (const node of others) {
    const parentId = node.parentId;
    const parentNode = parentId ? nodes[parentId] : undefined;
    const parentKind = parentNode ? (parentNode.kind ?? 'element') : undefined;
    if (parentId && parentKind === 'element' && parentId !== node.id) {
      const bucket = children.get(parentId) ?? [];
      bucket.push(node);
      children.set(parentId, bucket);
    } else {
      roots.push(node);
    }
  }
  const seen = new Set<string>();
  const visit = (node: DiagramNode) => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    ordered.push(node);
    for (const child of children.get(node.id) ?? []) visit(child);
  };
  for (const node of roots) visit(node);
  for (const node of others) {
    if (!seen.has(node.id)) visit(node);
  }
  return [...groups, ...ordered];
}

function isNodeDescendant(
  nodes: Record<string, DiagramNode>,
  node: DiagramNode,
  ancestorId: string,
): boolean {
  const seen = new Set<string>();
  let current = node.parentId;
  while (current && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = nodes[current]?.parentId;
  }
  return false;
}

export function Canvas({
  store,
  view,
  model,
  viewport,
  onViewportChange,
  onSizeChange,
  selection,
  onSelectionChange,
  armedRelType,
  connectSourceId,
  onConnectSourceChange,
  onRequestConnection,
  onRelationCreated,
  onNotice,
  onDuplicateNodes,
  onRemoveObjects,
  onFindInElementTree,
  onCreateElementDiagram,
  onDeleteElementFromModel,
  onReverseRelationship,
  readOnly,
}: CanvasProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const viewportRef = useRef(viewport);
  const onViewportChangeRef = useRef(onViewportChange);
  const onSizeChangeRef = useRef(onSizeChange);
  const spaceRef = useRef(false);
  const [interaction, setInteraction] = useState<Interaction | null>(null);
  const [previewPoint, setPreviewPoint] = useState<Point | null>(null);

  viewportRef.current = viewport;
  onViewportChangeRef.current = onViewportChange;
  onSizeChangeRef.current = onSizeChange;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const cx = event.clientX - rect.left;
      const cy = event.clientY - rect.top;
      const v = viewportRef.current;
      const k = clamp(v.k * Math.exp(-event.deltaY * 0.0015), 0.15, 4);
      const wx = (cx - v.x) / v.k;
      const wy = (cy - v.y) / v.k;
      onViewportChangeRef.current({ k, x: cx - wx * k, y: cy - wy * k });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0].contentRect;
      onSizeChangeRef.current({ w: rect.width, h: rect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const isTyping = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'Space' && !isTyping(event.target)) {
        spaceRef.current = true;
        event.preventDefault();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        spaceRef.current = false;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const screenToWorld = (clientX: number, clientY: number): Point => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - viewport.x) / viewport.k,
      y: (clientY - rect.top - viewport.y) / viewport.k,
    };
  };

  const nodeRects = new Map<string, Rect>();
  for (const node of Object.values(view.nodes ?? {})) {
    let x = node.x;
    let y = node.y;
    if (
      interaction?.type === 'nodes' &&
      interaction.moved &&
      interaction.items.some((item) => item.id === node.id)
    ) {
      x += interaction.dx;
      y += interaction.dy;
    }
    let w = node.w;
    let h = node.h;
    if (interaction?.type === 'resize' && interaction.nodeId === node.id) {
      w = interaction.w;
      h = interaction.h;
    }
    nodeRects.set(node.id, { x, y, w, h });
  }

  const nodeRenderOrder = orderNodesForRender(view.nodes ?? {});
  const nodeRenderRank = new Map(nodeRenderOrder.map((node, index) => [node.id, index]));

  const otherSelections = new Map<string, string[]>();
  for (const [userId, presence] of store.presence.entries()) {
    if (userId === store.you?.userId) continue;
    const sel = presence.selection;
    if (!sel || sel.viewId !== view.id) continue;
    const color = store.users.get(userId)?.color;
    if (!color) continue;
    for (const id of sel.ids) {
      const list = otherSelections.get(id) ?? [];
      list.push(color);
      otherSelections.set(id, list);
    }
  }

  const isConnectable = (node: DiagramNode | undefined): boolean =>
    !!node && (node.kind ?? 'element') === 'element' && !!node.elementId && !!model.elements[node.elementId];

  const pointInRect = (point: Point, rect: Rect): boolean =>
    point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y && point.y <= rect.y + rect.h;

  interface ConnectionTarget {
    node: DiagramNode;
    rect: Rect;
    anchor: AnchorSide;
    point: Point;
  }

  /**
   * Finds the target object under the cursor. Nested objects take precedence over
   * their containers, then the nearest connection point on the chosen object is used.
   */
  const findConnectionTarget = (
    world: Point,
    options: { requireConnectable: boolean; excludeNodeId?: string | null },
  ): ConnectionTarget | null => {
    const pad = 10 / viewport.k;
    const snapRadius = 16 / viewport.k;
    interface Candidate extends ConnectionTarget {
      distance: number;
      inside: boolean;
      rank: number;
    }
    const active: Candidate[] = [];
    for (const node of Object.values(view.nodes ?? {})) {
      if (options.excludeNodeId && node.id === options.excludeNodeId) continue;
      if (options.requireConnectable && !isConnectable(node)) continue;
      const rect = nodeRects.get(node.id);
      if (!rect) continue;
      let bestAnchor = ANCHOR_SIDES[0];
      let bestPoint = anchorPoint(rect, bestAnchor);
      let bestDistance = Math.hypot(bestPoint.x - world.x, bestPoint.y - world.y);
      for (let i = 1; i < ANCHOR_SIDES.length; i += 1) {
        const anchor = ANCHOR_SIDES[i];
        const point = anchorPoint(rect, anchor);
        const distance = Math.hypot(point.x - world.x, point.y - world.y);
        if (distance < bestDistance) {
          bestAnchor = anchor;
          bestPoint = point;
          bestDistance = distance;
        }
      }
      const inside = pointInRect(world, {
        x: rect.x - pad,
        y: rect.y - pad,
        w: rect.w + pad * 2,
        h: rect.h + pad * 2,
      });
      if (!inside && bestDistance > snapRadius) continue;
      active.push({
        node,
        rect,
        anchor: bestAnchor,
        point: bestPoint,
        distance: bestDistance,
        inside,
        rank: nodeRenderRank.get(node.id) ?? 0,
      });
    }
    if (active.length === 0) return null;
    const insideCandidates = active.filter((candidate) => candidate.inside);
    let chosen: Candidate;
    if (insideCandidates.length > 0) {
      const insideIds = new Set(insideCandidates.map((candidate) => candidate.node.id));
      const related = active.filter(
        (candidate) =>
          insideIds.has(candidate.node.id) ||
          Array.from(insideIds).some((id) =>
            isNodeDescendant(view.nodes ?? {}, candidate.node, id),
          ),
      );
      related.sort((a, b) => b.rank - a.rank);
      chosen = related[0];
    } else {
      active.sort((a, b) => a.distance - b.distance || b.rank - a.rank);
      chosen = active[0];
    }
    return { node: chosen.node, rect: chosen.rect, anchor: chosen.anchor, point: chosen.point };
  };

  interface ConnectResolution {
    sourceNode: DiagramNode;
    sourceRect: Rect;
    sourceAnchor: AnchorSide;
    sourcePoint: Point;
    targetNode?: DiagramNode;
    targetRect?: Rect;
    targetAnchor?: AnchorSide;
    targetPoint?: Point;
    currentWorld: Point;
  }

  const resolveConnect = (
    connect: Extract<Interaction, { type: 'connect' }>,
  ): ConnectResolution | null => {
    const sourceNode = view.nodes?.[connect.sourceNodeId];
    const sourceRect = sourceNode ? nodeRects.get(sourceNode.id) : undefined;
    if (!sourceNode || !sourceRect) return null;
    const sourceAnchor = connect.sourceAnchor ?? pickAnchor(sourceRect, connect.currentWorld);
    const sourcePoint = anchorPoint(sourceRect, sourceAnchor);
    const target = findConnectionTarget(connect.currentWorld, {
      requireConnectable: true,
      excludeNodeId: connect.sourceNodeId,
    });
    return {
      sourceNode,
      sourceRect,
      sourceAnchor,
      sourcePoint,
      targetNode: target?.node,
      targetRect: target?.rect,
      targetAnchor: target?.anchor,
      targetPoint: target?.point,
      currentWorld: connect.currentWorld,
    };
  };

  interface EndpointResolution {
    fixedPoint: Point;
    targetNode?: DiagramNode;
    targetRect?: Rect;
    targetAnchor?: AnchorSide;
    targetPoint?: Point;
    currentWorld: Point;
  }

  const resolveEndpoint = (
    interaction: Extract<Interaction, { type: 'endpoint' }>,
  ): EndpointResolution | null => {
    const edge = view.edges?.[interaction.edgeId];
    if (!edge) return null;
    const fixedNodeId = interaction.end === 'source' ? edge.targetNodeId : edge.sourceNodeId;
    const fixedNode = fixedNodeId ? view.nodes?.[fixedNodeId] : undefined;
    const fixedRect = fixedNodeId ? nodeRects.get(fixedNodeId) : undefined;
    const fixedFree = interaction.end === 'source' ? edge.targetPoint : edge.sourcePoint;
    let fixedPoint: Point;
    if (fixedNode && fixedRect) {
      const fixedAnchorField = interaction.end === 'source' ? 'targetAnchor' : 'sourceAnchor';
      const explicitFixedAnchor = edge[fixedAnchorField];
      const fixedAnchor = isAnchorSide(explicitFixedAnchor)
        ? explicitFixedAnchor
        : pickAnchor(fixedRect, interaction.currentWorld);
      fixedPoint = anchorPoint(fixedRect, fixedAnchor);
    } else if (fixedFree) {
      fixedPoint = { x: round2(fixedFree.x), y: round2(fixedFree.y) };
    } else {
      return null;
    }
    const relationshipEdge = Boolean(edge.relationshipId);
    const target = findConnectionTarget(interaction.currentWorld, {
      requireConnectable: relationshipEdge,
      excludeNodeId: fixedNodeId ?? null,
    });
    return {
      fixedPoint,
      targetNode: target?.node,
      targetRect: target?.rect,
      targetAnchor: target?.anchor,
      targetPoint: target?.point,
      currentWorld: interaction.currentWorld,
    };
  };

  const onEndpointPointerDown = (
    event: ReactPointerEvent<SVGGElement>,
    edgeId: string,
    end: 'source' | 'target',
  ) => {
    if (event.button === 1 || spaceRef.current) return;
    if (event.button !== 0) return;
    event.stopPropagation();
    if (readOnly) return;
    if (!view.edges?.[edgeId]) return;
    svgRef.current?.setPointerCapture(event.pointerId);
    setInteraction({
      type: 'endpoint',
      edgeId,
      end,
      currentWorld: screenToWorld(event.clientX, event.clientY),
    });
  };

  const startConnect = (
    event: ReactPointerEvent<SVGElement>,
    nodeId: string,
    sourceAnchor: AnchorSide | null,
  ) => {
    // Middle-button / space pan gestures must bubble to the SVG handler.
    if (event.button === 1 || spaceRef.current) return;
    if (event.button !== 0) return;
    event.stopPropagation();
    if (readOnly) return;
    if (!isConnectable(view.nodes?.[nodeId])) return;
    svgRef.current?.setPointerCapture(event.pointerId);
    setInteraction({
      type: 'connect',
      sourceNodeId: nodeId,
      sourceAnchor,
      currentWorld: screenToWorld(event.clientX, event.clientY),
    });
  };

  const onPortPointerDown = (
    event: ReactPointerEvent<SVGGElement>,
    nodeId: string,
    anchor: AnchorSide,
  ) => {
    if (event.button === 1 || spaceRef.current) return;
    if (event.button !== 0) return;
    event.stopPropagation();
    if (readOnly) return;
    // Dense port hit areas overlap: pick the anchor nearest to the actual pointer.
    const node = view.nodes?.[nodeId];
    const rect = nodeRects.get(nodeId);
    const world = screenToWorld(event.clientX, event.clientY);
    const chosen = node && rect ? (nearestAnchor(rect, world, 20 / viewport.k) ?? anchor) : anchor;
    startConnect(event, nodeId, chosen);
  };

  const onConnectHandlePointerDown = (event: ReactPointerEvent<SVGGElement>, nodeId: string) => {
    startConnect(event, nodeId, null);
  };

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button === 1 || spaceRef.current) {
      event.preventDefault();
      svgRef.current?.setPointerCapture(event.pointerId);
      setInteraction({
        type: 'pan',
        startX: event.clientX,
        startY: event.clientY,
        vx: viewport.x,
        vy: viewport.y,
      });
      return;
    }
    if (event.button !== 0) return;
    if (armedRelType) {
      onConnectSourceChange(null);
      return;
    }
    svgRef.current?.setPointerCapture(event.pointerId);
    const world = screenToWorld(event.clientX, event.clientY);
    setInteraction({ type: 'marquee', startWorld: world, currentWorld: world, additive: event.shiftKey });
    if (!event.shiftKey) {
      onSelectionChange([]);
    }
  };

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const world = screenToWorld(event.clientX, event.clientY);
    store.setPresence({ cursor: { viewId: view.id, x: Math.round(world.x), y: Math.round(world.y) } });
    if (connectSourceId) {
      setPreviewPoint(world);
    } else if (previewPoint !== null) {
      setPreviewPoint(null);
    }
    if (!interaction) return;
    if (!svgRef.current?.hasPointerCapture(event.pointerId)) {
      svgRef.current?.setPointerCapture(event.pointerId);
    }
    if (interaction.type === 'marquee') {
      setInteraction({ ...interaction, currentWorld: world });
    } else if (interaction.type === 'pan') {
      onViewportChange({
        ...viewport,
        x: interaction.vx + (event.clientX - interaction.startX),
        y: interaction.vy + (event.clientY - interaction.startY),
      });
    } else if (interaction.type === 'nodes') {
      const rawDx = (event.clientX - interaction.startClient.x) / viewport.k;
      const rawDy = (event.clientY - interaction.startClient.y) / viewport.k;
      const moved = interaction.moved || Math.abs(rawDx) + Math.abs(rawDy) > 1;
      if (moved && !event.altKey) {
        const nodes = view.nodes ?? {};
        const rootNodes = interaction.rootIds
          .map((id) => nodes[id])
          .filter((node): node is DiagramNode => Boolean(node));
        const movingIds = new Set(interaction.items.map((item) => item.id));
        const stationaryRects = Object.values(nodes)
          .filter((node) => !movingIds.has(node.id))
          .map((node) => ({ x: node.x, y: node.y, w: node.w, h: node.h }));
        const aligned = computeNodeAlignment(
          rootNodes,
          stationaryRects,
          rawDx,
          rawDy,
          6 / viewport.k,
          10 / viewport.k,
        );
        setInteraction({
          ...interaction,
          moved,
          dx: aligned.dx,
          dy: aligned.dy,
          guides: aligned.guides,
        });
      } else {
        setInteraction({ ...interaction, moved, dx: rawDx, dy: rawDy, guides: [] });
      }
    } else if (interaction.type === 'bendpoint') {
      const points = interaction.points.map((point, index) =>
        index === interaction.index ? { x: round2(world.x), y: round2(world.y) } : point,
      );
      const edge = view.edges?.[interaction.edgeId];
      const source = edge?.sourceNodeId ? nodeRects.get(edge.sourceNodeId) : undefined;
      const target = edge?.targetNodeId ? nodeRects.get(edge.targetNodeId) : undefined;
      if (edge) {
        const full = edgePoints({ ...edge, bendpoints: points }, source, target);
        const index = interaction.index + 1;
        const previous = full[index - 1];
        const next = full[index + 1];
        if (previous && next) {
          points[interaction.index] = snapPointToOrthogonal(points[interaction.index], [previous, next]);
        }
      }
      setInteraction({ ...interaction, points });
    } else if (interaction.type === 'resize') {
      const w = Math.max(40, Math.round(interaction.startW + (event.clientX - interaction.startClient.x) / viewport.k));
      const h = Math.max(30, Math.round(interaction.startH + (event.clientY - interaction.startClient.y) / viewport.k));
      setInteraction({ ...interaction, w, h });
    } else if (interaction.type === 'connect' || interaction.type === 'endpoint') {
      setInteraction({ ...interaction, currentWorld: world });
    }
  };

  const onPointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (svgRef.current?.hasPointerCapture(event.pointerId)) {
      svgRef.current.releasePointerCapture(event.pointerId);
    }
    if (!interaction) return;
    if (interaction.type === 'marquee') {
      const a = interaction.startWorld;
      const b = interaction.currentWorld;
      if (Math.abs(a.x - b.x) > 3 || Math.abs(a.y - b.y) > 3) {
        const box: Rect = {
          x: Math.min(a.x, b.x),
          y: Math.min(a.y, b.y),
          w: Math.abs(a.x - b.x),
          h: Math.abs(a.y - b.y),
        };
        const hits = Object.values(view.nodes ?? {})
          .filter((node) => rectsIntersect(nodeRects.get(node.id) ?? node, box))
          .map((node) => node.id);
        onSelectionChange(interaction.additive ? Array.from(new Set([...selection, ...hits])) : hits);
      }
    } else if (interaction.type === 'nodes') {
      if (interaction.moved && !readOnly) {
        const dx = Math.round(interaction.dx);
        const dy = Math.round(interaction.dy);
        if (dx !== 0 || dy !== 0) {
          const existing = view.nodes ?? {};
          const movePrimitives: Primitive[] = interaction.items
            .filter((item) => existing[item.id])
            .map((item) => ({
              op: 'patch' as const,
              kind: 'node' as const,
              viewId: view.id,
              id: item.id,
              data: { x: Math.round(item.x + dx), y: Math.round(item.y + dy) },
            }));
          let label = 'Перемещение элементов';
          const primitives = [...movePrimitives];
          if (interaction.rootIds.length === 1) {
            const rootId = interaction.rootIds[0];
            const root = existing[rootId];
            const rootItem = interaction.items.find((item) => item.id === rootId);
            if (root && rootItem && (root.kind ?? 'element') !== 'group') {
              const center = {
                x: rootItem.x + dx + root.w / 2,
                y: rootItem.y + dy + root.h / 2,
              };
              const excluded = collectNodeDescendants(existing, [rootId]);
              const candidates = Object.values(existing).filter((candidate) => {
                if (excluded.has(candidate.id)) return false;
                const kind = candidate.kind ?? 'element';
                if (kind !== 'element' && kind !== 'group') return false;
                return (
                  center.x >= candidate.x &&
                  center.x <= candidate.x + candidate.w &&
                  center.y >= candidate.y &&
                  center.y <= candidate.y + candidate.h
                );
              });
              candidates.sort((a, b) => {
                const aElement = (a.kind ?? 'element') === 'element' ? 0 : 1;
                const bElement = (b.kind ?? 'element') === 'element' ? 0 : 1;
                return aElement - bElement || a.w * a.h - b.w * b.h;
              });
              let container: DiagramNode | undefined;
              let invalidMessage: string | null = null;
              for (const candidate of candidates) {
                const check = canNestNodes(model, candidate, root);
                if (check.allowed) {
                  container = candidate;
                  break;
                }
                if (!invalidMessage) invalidMessage = check.message ?? null;
              }
              if (invalidMessage) onNotice(invalidMessage);
              const newParentId = container ? container.id : null;
              const oldParentId = root.parentId && existing[root.parentId] ? root.parentId : null;
              if (newParentId !== oldParentId) {
                const containment = syncContainment(model, view.id, rootId, newParentId);
                if (containment.length > 0) {
                  primitives.push(...containment);
                  label = newParentId ? 'Вложение объекта' : 'Извлечение объекта';
                }
              }
            }
          }
          if (primitives.length > 0) {
            store.submit(primitives, label);
          }
        }
      }
    } else if (interaction.type === 'bendpoint') {
      const changed = interaction.points.some(
        (point, index) =>
          Math.abs(point.x - interaction.original[index].x) > 0.01 ||
          Math.abs(point.y - interaction.original[index].y) > 0.01,
      );
      if (changed && !readOnly) {
        store.submit(
          [
            {
              op: 'patch',
              kind: 'edge',
              viewId: view.id,
              id: interaction.edgeId,
              data: { bendpoints: interaction.points.map((point) => ({ x: round2(point.x), y: round2(point.y) })) },
            },
          ],
          'Перемещение излома связи',
        );
      }
    } else if (interaction.type === 'resize') {
      if (!readOnly) {
        const node = view.nodes?.[interaction.nodeId];
        if (node && (interaction.w !== node.w || interaction.h !== node.h)) {
          store.submit(
            [
              {
                op: 'patch',
                kind: 'node',
                viewId: view.id,
                id: interaction.nodeId,
                data: { w: interaction.w, h: interaction.h },
              },
            ],
            'Изменение размера объекта',
          );
        }
      }
    } else if (interaction.type === 'connect') {
      const world = screenToWorld(event.clientX, event.clientY);
      const resolved = resolveConnect({ ...interaction, currentWorld: world });
      if (resolved?.targetNode && resolved.targetAnchor && !readOnly) {
        onRequestConnection({
          viewId: view.id,
          sourceNodeId: resolved.sourceNode.id,
          targetNodeId: resolved.targetNode.id,
          sourceAnchor: resolved.sourceAnchor,
          targetAnchor: resolved.targetAnchor,
        });
      }
    } else if (interaction.type === 'endpoint') {
      const world = screenToWorld(event.clientX, event.clientY);
      const resolved = resolveEndpoint({ ...interaction, currentWorld: world });
      const edge = view.edges?.[interaction.edgeId];
      if (edge && !readOnly) {
        const movingSide = interaction.end;
        const oldNodeId = movingSide === 'source' ? edge.sourceNodeId : edge.targetNodeId;
        const oldPoint = movingSide === 'source' ? edge.sourcePoint : edge.targetPoint;
        const nodeField = movingSide === 'source' ? 'sourceNodeId' : 'targetNodeId';
        const anchorField = movingSide === 'source' ? 'sourceAnchor' : 'targetAnchor';
        const pointField = movingSide === 'source' ? 'sourcePoint' : 'targetPoint';
        const fixedNodeId = movingSide === 'source' ? edge.targetNodeId : edge.sourceNodeId;
        if (resolved?.targetNode && resolved.targetAnchor) {
          const target = resolved.targetNode;
          if (target.id !== fixedNodeId) {
            const fixedNode = fixedNodeId ? view.nodes?.[fixedNodeId] : undefined;
            const relationship = edge.relationshipId ? model.relationships[edge.relationshipId] : undefined;
            const movingElementId = target.elementId;
            let newSourceElementId: string | undefined;
            let newTargetElementId: string | undefined;
            if (relationship) {
              newSourceElementId =
                movingSide === 'source' ? movingElementId : fixedNode?.elementId ?? relationship.sourceId;
              newTargetElementId =
                movingSide === 'target' ? movingElementId : fixedNode?.elementId ?? relationship.targetId;
            }
            let valid = true;
            if (relationship) {
              if (!isConnectable(target) || !movingElementId || !newSourceElementId || !newTargetElementId) {
                valid = false;
              } else {
                const sourceType = model.elements[newSourceElementId]?.type;
                const targetType = model.elements[newTargetElementId]?.type;
                if (!isValidRelationship(sourceType, targetType, relationship.type)) {
                  valid = false;
                  const relDef = relationshipTypeDef(relationship.type);
                  onNotice(
                    `Связь «${relDef.label}» недопустима между «${elementTypeDef(sourceType).label}» и «${elementTypeDef(targetType).label}»`,
                  );
                }
              }
            }
            if (valid) {
              const primitives: Primitive[] = [];
              if (
                relationship &&
                (relationship.sourceId !== newSourceElementId || relationship.targetId !== newTargetElementId)
              ) {
                primitives.push({
                  op: 'patch',
                  kind: 'relationship',
                  id: relationship.id,
                  data: { sourceId: newSourceElementId, targetId: newTargetElementId },
                });
              }
              const nodeChanged = target.id !== oldNodeId;
              const oldAnchor = movingSide === 'source' ? edge.sourceAnchor : edge.targetAnchor;
              if (nodeChanged || oldAnchor !== resolved.targetAnchor || oldPoint !== undefined) {
                primitives.push({
                  op: 'patch',
                  kind: 'edge',
                  viewId: view.id,
                  id: edge.id,
                  data: {
                    [nodeField]: target.id,
                    [anchorField]: resolved.targetAnchor,
                    ...(nodeChanged || oldPoint !== undefined ? { bendpoints: [] } : {}),
                  },
                });
              }
              if (oldPoint !== undefined) {
                primitives.push({
                  op: 'unset',
                  kind: 'edge',
                  viewId: view.id,
                  id: edge.id,
                  keys: [pointField],
                });
              }
              if (primitives.length > 0) {
                store.submit(primitives, 'Переподключение связи');
              }
            }
          }
        } else {
          // Dropped onto empty canvas: detach the end (or move an already free end).
          const wasDetached = !oldNodeId;
          const point = { x: round2(world.x), y: round2(world.y) };
          const primitives: Primitive[] = [];
          if (!wasDetached) {
            primitives.push({
              op: 'unset',
              kind: 'edge',
              viewId: view.id,
              id: edge.id,
              keys: [nodeField, anchorField],
            });
          }
          primitives.push({
            op: 'patch',
            kind: 'edge',
            viewId: view.id,
            id: edge.id,
            data: {
              [pointField]: point,
              ...(wasDetached ? {} : { bendpoints: [] }),
            },
          });
          store.submit(primitives, wasDetached ? 'Перемещение конца связи' : 'Отвязка связи');
        }
      }
    }
    setInteraction(null);
  };

  const onPointerLeave = () => {
    if (!interaction) {
      store.setPresence({ cursor: null });
    }
  };

  const onNodePointerDown = (event: ReactPointerEvent<SVGGElement>, nodeId: string) => {
    // Middle-button (or space+left) panning must reach the SVG pan handler.
    if (event.button === 1 || spaceRef.current) return;
    event.stopPropagation();
    if (event.button !== 0) return;
    if (armedRelType) {
      const clickedNode = view.nodes?.[nodeId];
      const clickedKind = clickedNode?.kind ?? 'element';
      if (clickedKind !== 'element') {
        onNotice('Связи можно создавать только между элементами модели (заметки, группы и ссылки не участвуют)');
        return;
      }
      if (!connectSourceId) {
        onConnectSourceChange(nodeId);
      } else if (connectSourceId !== nodeId) {
        const sourceNode = view.nodes?.[connectSourceId];
        const targetNode = view.nodes?.[nodeId];
        const sourceElement = sourceNode?.elementId ? model.elements[sourceNode.elementId] : undefined;
        const targetElement = targetNode?.elementId ? model.elements[targetNode.elementId] : undefined;
        const relDef = relationshipTypeDef(armedRelType);
        if (!relationshipOrientation(sourceElement?.type, targetElement?.type, armedRelType)) {
          onNotice(
            `Связь «${relDef.label}» недопустима между «${elementTypeDef(sourceElement?.type).label}» и «${elementTypeDef(targetElement?.type).label}»`,
          );
          return;
        }
        const result = createRelationship(model, view.id, connectSourceId, nodeId, armedRelType);
        if (result) {
          if (result.primitives.length === 0) {
            onSelectionChange([result.edgeId]);
            onConnectSourceChange(null);
            onRelationCreated();
            onNotice('Такая связь уже есть на диаграмме');
          } else if (store.submit(result.primitives, `Связь: ${relDef.label}`)) {
            onSelectionChange([result.edgeId]);
            onConnectSourceChange(null);
            onRelationCreated();
            if (result.reversed) {
              onNotice(
                `Связь направлена «${targetElement?.name ?? 'цель'}» → «${sourceElement?.name ?? 'источник'}» по нотации ArchiMate`,
              );
            }
          }
        } else {
          onNotice('Не удалось создать связь: элементы не найдены в модели');
        }
      } else {
        onConnectSourceChange(null);
      }
      return;
    }
    const additive = event.shiftKey;
    let nextSelection: string[];
    if (additive) {
      nextSelection = selection.includes(nodeId)
        ? selection.filter((id) => id !== nodeId)
        : [...selection, nodeId];
    } else if (selection.includes(nodeId)) {
      nextSelection = selection;
    } else {
      nextSelection = [nodeId];
    }
    onSelectionChange(nextSelection);
    if (readOnly) return;
    svgRef.current?.setPointerCapture(event.pointerId);
    const selectedNodeIds = nextSelection.filter((id) => view.nodes?.[id]);
    const movingIds = collectNodeDescendants(view.nodes ?? {}, selectedNodeIds);
    const items = Array.from(movingIds).map((id) => ({ id, x: view.nodes[id].x, y: view.nodes[id].y }));
    setInteraction({
      type: 'nodes',
      startClient: { x: event.clientX, y: event.clientY },
      items,
      rootIds: selectedNodeIds,
      moved: false,
      dx: 0,
      dy: 0,
      guides: [],
    });
  };

  const onEdgePointerDown = (event: ReactPointerEvent<SVGPathElement>, edgeId: string) => {
    if (event.button === 1 || spaceRef.current) return;
    event.stopPropagation();
    if (event.button !== 0) return;
    if (armedRelType) {
      onConnectSourceChange(null);
      return;
    }
    onSelectionChange(event.shiftKey ? Array.from(new Set([...selection, edgeId])) : [edgeId]);
  };

  const onBendpointPointerDown = (
    event: ReactPointerEvent<SVGGElement>,
    edgeId: string,
    index: number,
    bendpoints: Point[],
  ) => {
    if (event.button === 1 || spaceRef.current) return;
    event.stopPropagation();
    if (event.button !== 0 || armedRelType) return;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      onBendpointRemove(edgeId, index, bendpoints);
      return;
    }
    // Capture is deferred until the first move so that a plain double-click on the
    // handle is still delivered to the handle element (used to remove the bendpoint).
    setInteraction({
      type: 'bendpoint',
      edgeId,
      index,
      points: bendpoints.map((point) => ({ ...point })),
      original: bendpoints.map((point) => ({ ...point })),
    });
  };

  const onBendpointAdd = (
    event: ReactPointerEvent<SVGGElement>,
    edgeId: string,
    insertIndex: number,
    bendpoints: Point[],
    mid: Point,
  ) => {
    if (event.button === 1 || spaceRef.current) return;
    event.stopPropagation();
    if (event.button !== 0 || armedRelType || readOnly) return;
    const next = bendpoints.map((point) => ({ ...point }));
    next.splice(insertIndex, 0, { x: round2(mid.x), y: round2(mid.y) });
    store.submit(
      [{ op: 'patch', kind: 'edge', viewId: view.id, id: edgeId, data: { bendpoints: next } }],
      'Добавлен излом связи',
    );
  };

  const onBendpointRemove = (edgeId: string, index: number, bendpoints: Point[]) => {
    if (readOnly) return;
    const next = bendpoints.filter((_, i) => i !== index).map((point) => ({ ...point }));
    store.submit(
      [{ op: 'patch', kind: 'edge', viewId: view.id, id: edgeId, data: { bendpoints: next } }],
      'Удалён излом связи',
    );
  };

  const onResizePointerDown = (event: ReactPointerEvent<SVGRectElement>, node: DiagramNode) => {
    if (event.button === 1 || spaceRef.current) return;
    event.stopPropagation();
    if (event.button !== 0 || armedRelType || readOnly) return;
    setInteraction({
      type: 'resize',
      nodeId: node.id,
      startClient: { x: event.clientX, y: event.clientY },
      startW: node.w,
      startH: node.h,
      w: node.w,
      h: node.h,
    });
  };

  const edges = Object.values(view.edges ?? {});
  const connecting = Boolean(armedRelType) || interaction?.type === 'connect' || interaction?.type === 'endpoint';
  const cursorClass = connecting ? 'canvas crosshair' : spaceRef.current ? 'canvas grabbing' : 'canvas';

  const edgeGeometries: { edge: DiagramEdge; points: Point[]; bendpoints: Point[] }[] = [];
  for (const edge of edges) {
    const source = edge.sourceNodeId ? nodeRects.get(edge.sourceNodeId) : undefined;
    const target = edge.targetNodeId ? nodeRects.get(edge.targetNodeId) : undefined;
    const bendpoints =
      interaction?.type === 'bendpoint' && interaction.edgeId === edge.id
        ? interaction.points
        : (edge.bendpoints ?? []);
    const points = edgePoints({ ...edge, bendpoints }, source, target);
    if (points.length < 2) continue;
    edgeGeometries.push({ edge, points, bendpoints });
  }

  let previewStart: Point | null = null;
  if (armedRelType && connectSourceId && previewPoint) {
    const node = view.nodes?.[connectSourceId];
    if (node && nodeRects.has(connectSourceId)) {
      const rect = nodeRects.get(connectSourceId)!;
      previewStart = anchorPoint(rect, pickAnchor(rect, previewPoint));
    }
  }

  const connectResolution = interaction?.type === 'connect' ? resolveConnect(interaction) : null;
  const endpointResolution = interaction?.type === 'endpoint' ? resolveEndpoint(interaction) : null;
  const connectionPreview = connectResolution
    ? {
        from: connectResolution.sourcePoint,
        to: connectResolution.targetPoint ?? connectResolution.currentWorld,
        targetRect: connectResolution.targetRect,
      }
    : endpointResolution
      ? {
          from: endpointResolution.fixedPoint,
          to: endpointResolution.targetPoint ?? endpointResolution.currentWorld,
          targetRect: endpointResolution.targetRect,
        }
      : null;

  const nodeList = Object.values(view.nodes ?? {});
  const groupNodes = nodeRenderOrder.filter((node) => (node.kind ?? 'element') === 'group');
  const orderedNodes = nodeRenderOrder.filter((node) => (node.kind ?? 'element') !== 'group');

  const renderNode = (node: DiagramNode) => {
    const rect = nodeRects.get(node.id);
    if (!rect) return null;
    const kind = node.kind ?? 'element';
    const verticalAlignment = effectiveVerticalTextAlignment(node, defaultVerticalTextAlignment(kind));
    const selected = selection.includes(node.id);
    const others = otherSelections.get(node.id) ?? [];
    const isConnectSource = connectSourceId === node.id;
    const dragging =
      interaction?.type === 'nodes' &&
      interaction.moved &&
      interaction.items.some((item) => item.id === node.id);
    const common = {
      transform: `translate(${rect.x} ${rect.y})`,
      className: `diagram-node${selected ? ' selected' : ''}${dragging ? ' dragging' : ''}`,
      onPointerDown: (event: ReactPointerEvent<SVGGElement>) => onNodePointerDown(event, node.id),
      onContextMenu: (event: ReactMouseEvent<SVGGElement>) => openNodeContextMenu(event, node),
    };
    const nodeStrokeWidth = node.lineWidth != null ? Math.max(1, node.lineWidth) : 1.4;
    const fillOpacity = node.alpha != null ? Math.max(0, Math.min(1, node.alpha / 255)) : undefined;
    const outline = (
      <>
        {selected && (
          <rect
            className="selection-outline"
            x={-3}
            y={-3}
            width={node.w + 6}
            height={node.h + 6}
            rx={10}
            fill="none"
            stroke="#2563eb"
            strokeWidth={2}
            pointerEvents="none"
          />
        )}
        {others.map((color, index) => (
          <rect
            key={`${color}-${index}`}
            className="remote-selection-outline"
            x={-5 - index * 3}
            y={-5 - index * 3}
            width={node.w + 10 + index * 6}
            height={node.h + 10 + index * 6}
            rx={12}
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeDasharray="7 5"
            pointerEvents="none"
          />
        ))}
      </>
    );

    if (kind === 'group') {
      const font = effectiveFont(node, 12, true);
      const align = alignmentAnchor(effectiveTextAlignment(node, 1), node.w, 10);
      return (
        <g key={node.id} {...common}>
          <rect
            width={node.w}
            height={node.h}
            rx={10}
            fill={node.fillColor ?? '#eef1f5'}
            fillOpacity={fillOpacity ?? 0.55}
            stroke={isConnectSource ? '#2563eb' : (node.lineColor ?? '#9aa3ae')}
            strokeWidth={isConnectSource ? Math.max(2.5, nodeStrokeWidth) : nodeStrokeWidth}
          />
          <text
            x={align.x}
            y={verticalTextY(node.h, 1, 0, font.size, verticalAlignment)}
            textAnchor={align.anchor}
            fontFamily={font.family}
            fontSize={font.size}
            fontWeight={font.bold ? 700 : 400}
            fontStyle={font.italic ? 'italic' : 'normal'}
            fill={node.fontColor ?? '#4b5563'}
            pointerEvents="none"
          >
            {node.name || 'Группа'}
          </text>
          {outline}
        </g>
      );
    }

    if (kind === 'note' || kind === 'sticky') {
      const font = effectiveFont(node, 12);
      const align = alignmentAnchor(effectiveTextAlignment(node, 1), node.w, 10);
      const approxChar = font.size * (font.bold ? 0.58 : 0.53);
      const lines = wrapText(node.text ?? '', Math.max(8, Math.floor((node.w - 20) / approxChar)));
      const lineHeight = Math.round(font.size * 1.25);
      const fold = Math.min(14, node.w / 3, node.h / 3);
      return (
        <g key={node.id} {...common}>
          <rect
            width={node.w}
            height={node.h}
            rx={4}
            fill={node.fillColor ?? (kind === 'sticky' ? '#FFF9C4' : '#FFFDE7')}
            fillOpacity={fillOpacity}
            stroke={isConnectSource ? '#2563eb' : (node.lineColor ?? '#C9B458')}
            strokeWidth={isConnectSource ? Math.max(2.5, nodeStrokeWidth) : nodeStrokeWidth}
          />
          <path
            d={`M ${node.w - fold} 0 L ${node.w} ${fold} L ${node.w - fold} ${fold} Z`}
            fill="#f0e6b8"
            stroke={node.lineColor ?? '#C9B458'}
            strokeWidth={1}
            pointerEvents="none"
          />
          <text
            x={align.x}
            y={verticalTextY(node.h, lines.length, lineHeight, font.size, verticalAlignment)}
            textAnchor={align.anchor}
            fontFamily={font.family}
            fontSize={font.size}
            fontWeight={font.bold ? 700 : 400}
            fontStyle={font.italic ? 'italic' : 'normal'}
            fill={node.fontColor ?? '#3f3f3f'}
            pointerEvents="none"
          >
            {lines.map((line, index) => (
              <tspan key={index} x={align.x} dy={index === 0 ? 0 : lineHeight}>
                {line}
              </tspan>
            ))}
          </text>
          {outline}
        </g>
      );
    }

    if (kind === 'sketchActor') {
      const font = effectiveFont(node, 13, true);
      const align = alignmentAnchor(effectiveTextAlignment(node, 2), node.w, 10);
      const label = node.name || 'Персонаж';
      const approxChar = font.size * (font.bold ? 0.58 : 0.53);
      const lines = wrapText(label, Math.max(6, Math.floor((node.w - 12) / approxChar)));
      const lineHeight = Math.round(font.size * 1.1);
      const startY = verticalTextY(node.h, lines.length, lineHeight, font.size, verticalAlignment);
      return (
        <g key={node.id} {...common}>
          <rect
            width={node.w}
            height={node.h}
            rx={8}
            fill={node.fillColor ?? '#FFF3C4'}
            fillOpacity={fillOpacity}
            stroke={isConnectSource ? '#2563eb' : (node.lineColor ?? '#B59B4B')}
            strokeWidth={isConnectSource ? Math.max(2.5, nodeStrokeWidth) : nodeStrokeWidth}
          />
          <svg x={node.w - 32} y={8} width={22} height={22} viewBox="0 0 24 24" pointerEvents="none">
            <ArchiIcon kind="person" color="#B59B4B" />
          </svg>
          <text
            x={align.x}
            y={startY}
            textAnchor={align.anchor}
            fontFamily={font.family}
            fontSize={font.size}
            fontWeight={font.bold ? 700 : 400}
            fontStyle={font.italic ? 'italic' : 'normal'}
            fill={node.fontColor ?? '#5a4b1a'}
            pointerEvents="none"
          >
            {lines.map((line, index) => (
              <tspan key={index} x={align.x} dy={index === 0 ? 0 : lineHeight}>
                {line}
              </tspan>
            ))}
          </text>
          {outline}
        </g>
      );
    }

    if (kind === 'image') {
      const image = node.imagePath ? model.images?.[node.imagePath] : undefined;
      return (
        <g key={node.id} {...common}>
          {image ? (
            <image
              href={image.dataUrl}
              x={0}
              y={0}
              width={node.w}
              height={node.h}
              preserveAspectRatio="xMidYMid meet"
              pointerEvents="none"
            />
          ) : (
            <rect
              width={node.w}
              height={node.h}
              fill="#f3f4f6"
              stroke={node.lineColor ?? '#9aa3ae'}
              strokeWidth={nodeStrokeWidth}
              strokeDasharray="4 4"
            />
          )}
          {!image && (
            <text x={node.w / 2} y={node.h / 2 + 4} textAnchor="middle" fontSize={12} fill="#6b7280" pointerEvents="none">
              Изображение недоступно
            </text>
          )}
          {image && node.lineColor && (
            <rect
              width={node.w}
              height={node.h}
              fill="none"
              stroke={node.lineColor}
              strokeWidth={nodeStrokeWidth}
              pointerEvents="none"
            />
          )}
          <rect width={node.w} height={node.h} fill="rgba(0,0,0,0)" pointerEvents="all" />
          {outline}
        </g>
      );
    }

    if (kind === 'reference') {
      const font = effectiveFont(node, 12, true);
      const align = alignmentAnchor(effectiveTextAlignment(node, 2), node.w, 10);
      const targetName = node.referencedViewId ? model.views[node.referencedViewId]?.name : undefined;
      const referenceGap = 16;
      const referenceFirstY =
        verticalAlignment === 'top'
          ? 8 + font.size
          : verticalAlignment === 'bottom'
            ? node.h - 8 - referenceGap
            : node.h / 2 - 2;
      return (
        <g key={node.id} {...common}>
          <rect
            width={node.w}
            height={node.h}
            rx={8}
            fill={node.fillColor ?? '#f3f4f6'}
            fillOpacity={fillOpacity}
            stroke={isConnectSource ? '#2563eb' : (node.lineColor ?? '#6b7280')}
            strokeWidth={isConnectSource ? Math.max(2.5, nodeStrokeWidth) : nodeStrokeWidth}
            strokeDasharray="5 4"
          />
          <text
            x={align.x}
            y={referenceFirstY}
            textAnchor={align.anchor}
            fontFamily={font.family}
            fontSize={font.size}
            fontWeight={font.bold ? 700 : 400}
            fontStyle={font.italic ? 'italic' : 'normal'}
            fill={node.fontColor ?? '#374151'}
            pointerEvents="none"
          >
            {targetName ?? 'Диаграмма не найдена'}
          </text>
          <text
            x={align.x}
            y={referenceFirstY + referenceGap}
            textAnchor={align.anchor}
            fontFamily={font.family}
            fontSize={9.5}
            fill="#6b7280"
            pointerEvents="none"
          >
            ссылка на диаграмму
          </text>
          {outline}
        </g>
      );
    }

    const element = node.elementId ? model.elements[node.elementId] : undefined;
    if (view.kind === 'c4') {
      const c4Type = effectiveC4Type(node, element);
      const c4Def = c4TypeDef(c4Type);
      const technology = effectiveC4Technology(node, element);
      const c4Font = effectiveFont(node, 13, true);
      const align = alignmentAnchor(effectiveTextAlignment(node, 2), node.w, 12);
      const label = element?.name ?? 'Элемент удалён';
      const approxChar = c4Font.size * (c4Font.bold ? 0.58 : 0.53);
      const lines = wrapText(label, Math.max(8, Math.floor((node.w - 20) / approxChar)));
      const lineHeight = Math.round(c4Font.size * 1.15);
      const maxNameLines = Math.max(1, Math.floor((node.h - 34) / lineHeight));
      const visibleLines = lines.slice(0, maxNameLines);
      const headerFontSize = 9.5;
      const headerText = c4Header(c4Def.label, technology);
      const maxHeaderChars = Math.max(8, Math.floor((node.w - 16) / (headerFontSize * 0.56)));
      const shownHeader =
        headerText.length > maxHeaderChars
          ? `${headerText.slice(0, maxHeaderChars - 1)}…`
          : headerText;
      const nameStartY = 34;
      const textColor = node.fontColor ?? c4Def.text;
      return (
        <g key={node.id} {...common}>
          <title>{element ? `${c4Def.label}: ${element.name}` : `C4: ${c4Def.label}`}</title>
          <rect
            width={node.w}
            height={node.h}
            rx={c4Def.rx}
            fill={node.fillColor ?? c4Def.fill}
            fillOpacity={fillOpacity}
            stroke={isConnectSource ? '#2563eb' : (node.lineColor ?? c4Def.stroke)}
            strokeWidth={isConnectSource ? Math.max(2.5, nodeStrokeWidth) : nodeStrokeWidth}
          />
          <text
            x={align.x}
            y={17}
            textAnchor={align.anchor}
            fontFamily={c4Font.family}
            fontSize={headerFontSize}
            fontWeight={600}
            fill={textColor}
            fillOpacity={0.85}
            pointerEvents="none"
          >
            {shownHeader}
          </text>
          <text
            x={align.x}
            y={nameStartY}
            textAnchor={align.anchor}
            fontFamily={c4Font.family}
            fontSize={c4Font.size}
            fontWeight={c4Font.bold ? 700 : 400}
            fontStyle={c4Font.italic ? 'italic' : 'normal'}
            fill={textColor}
            pointerEvents="none"
          >
            {visibleLines.map((line, index) => (
              <tspan key={index} x={align.x} dy={index === 0 ? 0 : lineHeight}>
                {line}
              </tspan>
            ))}
          </text>
          {outline}
        </g>
      );
    }
    const def = elementTypeDef(element?.type);
    const layer = LAYER_BY_ID[def.layer];
    const font = effectiveFont(node, 13, true);
    const align = alignmentAnchor(effectiveTextAlignment(node, 2), node.w, 12);
    const label = element?.name ?? 'Элемент удалён';
    const approxChar = font.size * (font.bold ? 0.58 : 0.53);
    const lines = wrapText(label, Math.max(8, Math.floor((node.w - 20) / approxChar)));
    const lineHeight = Math.round(font.size * 1.15);
    const startY = verticalTextY(node.h, lines.length, lineHeight, font.size, verticalAlignment);
    return (
      <g key={node.id} {...common}>
        <rect
          width={node.w}
          height={node.h}
          rx={8}
          fill={node.fillColor ?? layer.fill}
          fillOpacity={fillOpacity}
          stroke={isConnectSource ? '#2563eb' : (node.lineColor ?? layer.stroke)}
          strokeWidth={isConnectSource ? Math.max(2.5, nodeStrokeWidth) : nodeStrokeWidth}
        />
        <svg x={node.w - 30} y={8} width={20} height={20} viewBox="0 0 24 24" pointerEvents="none">
          <ArchiIcon kind={def.icon} color={layer.stroke} />
        </svg>
        <text
          x={align.x}
          y={startY}
          textAnchor={align.anchor}
          fontFamily={font.family}
          fontSize={font.size}
          fontWeight={font.bold ? 700 : 400}
          fontStyle={font.italic ? 'italic' : 'normal'}
          fill={node.fontColor ?? layer.text}
          pointerEvents="none"
        >
          {lines.map((line, index) => (
            <tspan key={index} x={align.x} dy={index === 0 ? 0 : lineHeight}>
              {line}
            </tspan>
          ))}
        </text>
        {outline}
      </g>
    );
  };

  const connectHandleNode =
    selection.length === 1 && !readOnly ? view.nodes?.[selection[0]] : undefined;
  const connectHandleRect =
    connectHandleNode && isConnectable(connectHandleNode) ? nodeRects.get(connectHandleNode.id) : undefined;

  const zoomAtCenter = (factor: number) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const k = clamp(viewport.k * factor, 0.15, 4);
    const wx = (cx - viewport.x) / viewport.k;
    const wy = (cy - viewport.y) / viewport.k;
    onViewportChange({ k, x: cx - wx * k, y: cy - wy * k });
  };

  const resetZoom = () => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const wx = (cx - viewport.x) / viewport.k;
    const wy = (cy - viewport.y) / viewport.k;
    onViewportChange({ k: 1, x: cx - wx, y: cy - wy });
  };

  const fitView = () => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const node of Object.values(view.nodes ?? {})) {
      minX = Math.min(minX, node.x);
      minY = Math.min(minY, node.y);
      maxX = Math.max(maxX, node.x + node.w);
      maxY = Math.max(maxY, node.y + node.h);
    }
    for (const edge of Object.values(view.edges ?? {})) {
      for (const point of [edge.sourcePoint, edge.targetPoint, ...(edge.bendpoints ?? [])]) {
        if (!point) continue;
        minX = Math.min(minX, point.x);
        minY = Math.min(minY, point.y);
        maxX = Math.max(maxX, point.x);
        maxY = Math.max(maxY, point.y);
      }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
      onViewportChange({ x: 80, y: 60, k: 1 });
      return;
    }
    const padding = 60;
    const bw = Math.max(1, maxX - minX + padding * 2);
    const bh = Math.max(1, maxY - minY + padding * 2);
    const k = clamp(Math.min(rect.width / bw, rect.height / bh), 0.15, 2);
    const x = (rect.width - (maxX - minX) * k) / 2 - minX * k;
    const y = (rect.height - (maxY - minY) * k) / 2 - minY * k;
    onViewportChange({ x, y, k });
  };

  const handleAutoRoute = (explicitTargets?: DiagramEdge[]) => {
    if (readOnly) return;
    const selectedEdges = edges.filter((edge) => selection.includes(edge.id));
    const targets = explicitTargets ?? (selectedEdges.length > 0 ? selectedEdges : edges);
    if (targets.length === 0) {
      onNotice('На диаграмме нет связей для трассировки');
      return;
    }
    const obstacleRects: RoutingObstacle[] = Object.values(view.nodes ?? {})
      .filter((node) => (node.kind ?? 'element') !== 'group')
      .map((node) => ({ x: node.x, y: node.y, w: node.w, h: node.h, id: node.id }));
    const isNodeInside = (containerId: string, nodeId: string): boolean => {
      if (containerId === nodeId) return false;
      const nodes = view.nodes ?? {};
      if (collectNodeDescendants(nodes, [containerId]).has(nodeId)) return true;
      const container = nodes[containerId];
      const inner = nodes[nodeId];
      if (!container || !inner) return false;
      const centerX = inner.x + inner.w / 2;
      const centerY = inner.y + inner.h / 2;
      return (
        centerX > container.x &&
        centerX < container.x + container.w &&
        centerY > container.y &&
        centerY < container.y + container.h
      );
    };
    const isRedundantNestedEdge = (edge: DiagramEdge): boolean => {
      const relationship = edge.relationshipId
        ? model.relationships[edge.relationshipId]
        : undefined;
      if (!relationship) return false;
      if (relationship.type !== 'composition' && relationship.type !== 'aggregation') return false;
      if (!edge.sourceNodeId || !edge.targetNodeId) return false;
      return (
        isNodeInside(edge.sourceNodeId, edge.targetNodeId) ||
        isNodeInside(edge.targetNodeId, edge.sourceNodeId)
      );
    };
    const primitives: Primitive[] = [];
    const ancestorsOf = (nodeId: string | undefined): Set<string> => {
      const result = new Set<string>();
      let current = nodeId ? view.nodes?.[nodeId]?.parentId : undefined;
      const seen = new Set<string>();
      while (current && !seen.has(current)) {
        seen.add(current);
        result.add(current);
        current = view.nodes?.[current]?.parentId;
      }
      return result;
    };
    const segmentCrossesInterior = (a: Point, b: Point, rect: Rect): boolean => {
      const eps = 0.001;
      const minX = Math.min(a.x, b.x);
      const maxX = Math.max(a.x, b.x);
      const minY = Math.min(a.y, b.y);
      const maxY = Math.max(a.y, b.y);
      if (Math.abs(a.y - b.y) <= eps) {
        return (
          a.y > rect.y + eps &&
          a.y < rect.y + rect.h - eps &&
          maxX > rect.x + eps &&
          minX < rect.x + rect.w - eps
        );
      }
      if (Math.abs(a.x - b.x) <= eps) {
        return (
          a.x > rect.x + eps &&
          a.x < rect.x + rect.w - eps &&
          maxY > rect.y + eps &&
          minY < rect.y + rect.h - eps
        );
      }
      return true;
    };
    interface RoutedTarget {
      edge: DiagramEdge;
      source: Rect;
      target: Rect;
      sourceNodeId: string;
      targetNodeId: string;
      route: EdgeRoute;
      obstacles: RoutingObstacle[];
      excluded: Set<string>;
    }
    const routed: RoutedTarget[] = [];
    let skippedDetached = 0;
    for (const edge of targets) {
      if (isRedundantNestedEdge(edge)) {
        primitives.push({ op: 'del', kind: 'edge', viewId: view.id, id: edge.id });
        continue;
      }
      const source = edge.sourceNodeId ? nodeRects.get(edge.sourceNodeId) : undefined;
      const target = edge.targetNodeId ? nodeRects.get(edge.targetNodeId) : undefined;
      if (!source || !target || !edge.sourceNodeId || !edge.targetNodeId) {
        skippedDetached += 1;
        continue;
      }
      // Containers of the endpoint objects (by parentId or geometric containment) do not
      // block a route to a nested object: a connection to a child must cross its container.
      const excluded = new Set<string>([
        ...ancestorsOf(edge.sourceNodeId),
        ...ancestorsOf(edge.targetNodeId),
      ]);
      const sourceCenter = { x: source.x + source.w / 2, y: source.y + source.h / 2 };
      const targetCenter = { x: target.x + target.w / 2, y: target.y + target.h / 2 };
      for (const obstacle of obstacleRects) {
        if (!obstacle.id) continue;
        const isSource = obstacle.id === edge.sourceNodeId;
        const isTarget = obstacle.id === edge.targetNodeId;
        // An endpoint container may geometrically contain the other endpoint (even
        // without parentId): it must not block the route into/out of the contained object.
        if (!isSource && pointInRect(sourceCenter, obstacle)) excluded.add(obstacle.id);
        if (!isTarget && pointInRect(targetCenter, obstacle)) excluded.add(obstacle.id);
      }
      const edgeObstacleRects = obstacleRects.filter(
        (obstacle) => !obstacle.id || !excluded.has(obstacle.id),
      );
      const route = autoRouteEdgeAdaptive(edge, source, target, edgeObstacleRects);
      if (!route) continue;
      routed.push({
        edge,
        source,
        target,
        sourceNodeId: edge.sourceNodeId,
        targetNodeId: edge.targetNodeId,
        route,
        obstacles: edgeObstacleRects,
        excluded,
      });
    }

    const finalRoutes = new Map<string, EdgeRoute>();
    for (const item of routed) finalRoutes.set(item.edge.id, item.route);

    // Same-type outgoing connections from one object can be combined into a shared bus:
    // one common connection point and a shared initial segment before branching to targets.
    const groups = new Map<string, RoutedTarget[]>();
    for (const item of routed) {
      const relationship = item.edge.relationshipId
        ? model.relationships[item.edge.relationshipId]
        : undefined;
      if (!relationship) continue;
      const key = `${item.sourceNodeId}\u0000${relationship.type}\u0000${relationship.name ?? ''}`;
      const list = groups.get(key) ?? [];
      list.push(item);
      groups.set(key, list);
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const sourceRect = group[0].source;
      const targetCenterX =
        group.reduce((sum, item) => sum + item.target.x + item.target.w / 2, 0) / group.length;
      const targetCenterY =
        group.reduce((sum, item) => sum + item.target.y + item.target.h / 2, 0) / group.length;
      const targetCentroid = { x: targetCenterX, y: targetCenterY };
      const commonAnchor =
        nearestAnchor(sourceRect, targetCentroid) ?? group[0].route.sourceAnchor;
      const sourcePoint = anchorPoint(sourceRect, commonAnchor);
      const direction = anchorDirection(commonAnchor, sourcePoint, targetCentroid);
      const excluded = new Set<string>();
      for (const item of group) {
        for (const id of item.excluded) excluded.add(id);
      }
      const groupObstacles = obstacleRects.filter(
        (obstacle) => !obstacle.id || !excluded.has(obstacle.id),
      );
      let busPoint: Point | null = null;
      for (const length of [32, 24, 16, 10, 6, 4]) {
        const candidate = {
          x: round2(sourcePoint.x + direction.dx * length),
          y: round2(sourcePoint.y + direction.dy * length),
        };
        if (groupObstacles.some((obstacle) => segmentCrossesInterior(sourcePoint, candidate, obstacle))) {
          continue;
        }
        busPoint = candidate;
        break;
      }
      if (!busPoint) continue;
      for (const item of group) {
        const fakeSourceRect: Rect = { x: busPoint.x, y: busPoint.y, w: 0, h: 0 };
        const branchRoute = autoRouteEdgeAdaptive(
          {
            ...item.edge,
            sourceAnchor: commonAnchor,
            targetAnchor: item.route.targetAnchor,
            bendpoints: [],
          },
          fakeSourceRect,
          item.target,
          item.obstacles,
          { lockSourceAnchor: true, lockTargetAnchor: true, avoidFallback: true },
        );
        if (!branchRoute) continue;
        const points = [
          sourcePoint,
          ...branchRoute.bendpoints,
          anchorPoint(item.target, branchRoute.targetAnchor),
        ];
        let valid = points.length >= 2;
        for (let i = 1; i < points.length && valid; i += 1) {
          const a = points[i - 1];
          const b = points[i];
          if (Math.abs(a.x - b.x) > 0.01 && Math.abs(a.y - b.y) > 0.01) {
            valid = false;
            break;
          }
          if (item.obstacles.some((obstacle) => segmentCrossesInterior(a, b, obstacle))) {
            valid = false;
          }
        }
        if (!valid) continue;
        finalRoutes.set(item.edge.id, {
          sourceAnchor: commonAnchor,
          targetAnchor: branchRoute.targetAnchor,
          bendpoints: branchRoute.bendpoints,
        });
      }
    }

    for (const item of routed) {
      const route = finalRoutes.get(item.edge.id);
      if (!route) continue;
      const current = item.edge.bendpoints ?? [];
      const same =
        item.edge.sourceAnchor === route.sourceAnchor &&
        item.edge.targetAnchor === route.targetAnchor &&
        current.length === route.bendpoints.length &&
        current.every(
          (point, index) =>
            Math.abs(point.x - route.bendpoints[index].x) < 0.01 &&
            Math.abs(point.y - route.bendpoints[index].y) < 0.01,
        );
      if (!same) {
        primitives.push({
          op: 'patch',
          kind: 'edge',
          viewId: view.id,
          id: item.edge.id,
          data: {
            sourceAnchor: route.sourceAnchor,
            targetAnchor: route.targetAnchor,
            bendpoints: route.bendpoints,
          },
        });
      }
    }
    if (primitives.length === 0) {
      onNotice(
        skippedDetached > 0
          ? 'Отвязанные связи не трассируются: привяжите их концы к объектам'
          : 'Связи уже трассированы',
      );
      return;
    }
    store.submit(primitives, 'Автотрассировка связей');
  };

  const exportSvgElement = (): SVGSVGElement | null => {
    const source = svgRef.current;
    if (!source) return null;
    const clone = source.cloneNode(true) as SVGSVGElement;
    clone
      .querySelectorAll(
        '.selection-outline, .remote-selection-outline, .edge-endpoints-layer, .edge-endpoint-handle, .bendpoint-layer, .resize-layer, .presence-cursor, .preview-line, .marquee-rect, .connect-target-outline, .node-overlay, .node-ports, .connect-handle, .alignment-guides, .alignment-guide, .diagram-background, .diagram-grid',
      )
      .forEach((el) => el.remove());
    // remove transient selection outlines in the group layer (groups/notes/elements)
    clone.querySelectorAll('.selection-outline').forEach((el) => el.remove());

    const nodes = Object.values(view.nodes ?? {});
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const node of nodes) {
      minX = Math.min(minX, node.x);
      minY = Math.min(minY, node.y);
      maxX = Math.max(maxX, node.x + node.w);
      maxY = Math.max(maxY, node.y + node.h);
    }
    for (const edge of Object.values(view.edges ?? {})) {
      for (const point of [edge.sourcePoint, edge.targetPoint, ...(edge.bendpoints ?? [])]) {
        if (!point) continue;
        minX = Math.min(minX, point.x);
        minY = Math.min(minY, point.y);
        maxX = Math.max(maxX, point.x);
        maxY = Math.max(maxY, point.y);
      }
    }
    const padding = 40;
    const width = Number.isFinite(minX) ? Math.max(1, Math.ceil(maxX - minX + padding * 2)) : 800;
    const height = Number.isFinite(minY) ? Math.max(1, Math.ceil(maxY - minY + padding * 2)) : 600;
    const minWorldX = Number.isFinite(minX) ? minX - padding : 0;
    const minWorldY = Number.isFinite(minY) ? minY - padding : 0;

    clone.querySelectorAll('g').forEach((g) => {
      if ((g.getAttribute('transform') ?? '').includes('scale(')) {
        g.setAttribute('transform', '');
      }
    });
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('viewBox', `${minWorldX} ${minWorldY} ${width} ${height}`);
    clone.setAttribute('width', String(width));
    clone.setAttribute('height', String(height));
    clone.removeAttribute('class');
    clone.setAttribute('font-family', "Inter, 'Segoe UI', Roboto, Arial, sans-serif");
    // white background for image export
    const bg = clone.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('x', String(minWorldX));
    bg.setAttribute('y', String(minWorldY));
    bg.setAttribute('width', String(width));
    bg.setAttribute('height', String(height));
    bg.setAttribute('fill', '#ffffff');
    const defs = clone.querySelector('defs');
    if (defs) {
      defs.insertAdjacentElement('afterend', bg);
    } else {
      clone.insertBefore(bg, clone.firstChild);
    }
    return clone;
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const exportBaseName = () => {
    const raw = (view.name || 'diagram').trim().replace(/[\\/:*?"<>|\r\n]+/g, '_');
    return raw || 'diagram';
  };

  const handleExportSvg = () => {
    const clone = exportSvgElement();
    if (!clone) return;
    const svg = new XMLSerializer().serializeToString(clone);
    downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${exportBaseName()}.svg`);
  };

  const handleExportPng = async () => {
    const clone = exportSvgElement();
    if (!clone) return;
    const width = Number(clone.getAttribute('width')) || 800;
    const height = Number(clone.getAttribute('height')) || 600;
    const svg = new XMLSerializer().serializeToString(clone);
    const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    const image = new Image();
    try {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('Не удалось отрисовать диаграмму'));
        image.src = dataUrl;
      });
    } catch (error) {
      onNotice(error instanceof Error ? error.message : 'Ошибка экспорта PNG');
      return;
    }
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) {
      onNotice('Canvas недоступен для экспорта PNG');
      return;
    }
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (blob) {
      downloadBlob(blob, `${exportBaseName()}.png`);
    }
  };

  const openNodeContextMenu = (event: ReactMouseEvent<SVGGElement>, node: DiagramNode) => {
    event.preventDefault();
    event.stopPropagation();
    if (!selection.includes(node.id)) onSelectionChange([node.id]);
    const kind = node.kind ?? 'element';
    const element = node.elementId ? model.elements[node.elementId] : undefined;
    const items: ContextMenuItem[] = [];
    if (element && onFindInElementTree) {
      items.push({
        id: 'find',
        label: 'Найти в дереве',
        onSelect: () => onFindInElementTree(element.id),
      });
    }
    if (!readOnly) {
      if (element) {
        items.push({
          id: 'element-diagram',
          label: 'Создать диаграмму по элементу',
          onSelect: () => onCreateElementDiagram?.(element.id),
        });
      }
      items.push({
        id: 'duplicate',
        label: 'Дублировать',
        shortcut: 'Ctrl+D',
        separatorBefore: items.length > 0,
        onSelect: () => onDuplicateNodes?.([node.id]),
      });
      items.push({
        id: 'remove',
        label: kind === 'group' ? 'Убрать с диаграммы (с вложенными)' : 'Убрать с диаграммы',
        onSelect: () => {
          if (kind === 'group' && !window.confirm('Убрать группу с диаграммы вместе с вложенными объектами?')) {
            return;
          }
          onRemoveObjects?.([node.id]);
        },
      });
      if (element) {
        items.push({
          id: 'delete-model',
          label: 'Удалить из модели',
          danger: true,
          onSelect: () => {
            if (
              window.confirm(
                `Удалить элемент «${element.name}» из модели со всеми связями и представлениями на диаграммах?`,
              )
            ) {
              onDeleteElementFromModel?.(element.id);
            }
          },
        });
      }
    }
    if (items.length === 0) return;
    setContextMenu({ x: event.clientX, y: event.clientY, items });
  };

  const openEdgeContextMenu = (event: ReactMouseEvent<SVGGElement>, edge: DiagramEdge) => {
    event.preventDefault();
    event.stopPropagation();
    if (!selection.includes(edge.id)) onSelectionChange([edge.id]);
    const relation = edge.relationshipId ? model.relationships[edge.relationshipId] : undefined;
    const source = relation ? model.elements[relation.sourceId] : undefined;
    const target = relation ? model.elements[relation.targetId] : undefined;
    const items: ContextMenuItem[] = [];
    if (
      !readOnly &&
      relation &&
      source &&
      target &&
      !isUndirectedRelationshipType(relation.type) &&
      isValidRelationship(target.type, source.type, relation.type)
    ) {
      items.push({
        id: 'reverse',
        label: 'Сменить направление',
        onSelect: () => onReverseRelationship?.(relation.id),
      });
    }
    if (!readOnly) {
      items.push({
        id: 'route',
        label: 'Автотрассировка связи',
        separatorBefore: items.length > 0,
        onSelect: () => handleAutoRoute([edge]),
      });
      items.push({
        id: 'remove-edge',
        label: 'Убрать или удалить связь…',
        danger: true,
        onSelect: () => onRemoveObjects?.([edge.id]),
      });
    }
    if (items.length === 0) return;
    setContextMenu({ x: event.clientX, y: event.clientY, items });
  };

  const openCanvasContextMenu = (event: ReactMouseEvent<SVGSVGElement>) => {
    event.preventDefault();
    const items: ContextMenuItem[] = [
      { id: 'fit', label: 'Вписать диаграмму', onSelect: fitView },
      {
        id: 'route-all',
        label: 'Автотрассировка всех связей',
        disabled: readOnly || edges.length === 0,
        onSelect: () => handleAutoRoute(edges),
      },
      {
        id: 'clear-selection',
        label: 'Снять выделение',
        separatorBefore: true,
        disabled: selection.length === 0,
        onSelect: () => onSelectionChange([]),
      },
      {
        id: 'png',
        label: 'Скачать PNG',
        separatorBefore: true,
        onSelect: () => void handleExportPng(),
      },
      { id: 'svg', label: 'Скачать SVG', onSelect: handleExportSvg },
    ];
    setContextMenu({ x: event.clientX, y: event.clientY, items });
  };

  const renderEdge = ({ edge, points }: { edge: DiagramEdge; points: Point[] }) => {

            const relation = edge.relationshipId ? model.relationships[edge.relationshipId] : undefined;
            const def = relationshipTypeDef(relation?.type);
            const c4 = view.kind === 'c4';
            const selected = selection.includes(edge.id);
            const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join(' ');
            const mid = polylineMidpoint(points);
            const startMarker = c4
              ? undefined
              : def.startMarker === 'diamond-hollow'
                ? 'url(#mk-diamond-hollow)'
                : def.startMarker === 'diamond-filled'
                  ? 'url(#mk-diamond-filled)'
                  : undefined;
            const endMarker = c4
              ? 'url(#mk-arrow)'
              : def.endMarker === 'arrow'
                ? 'url(#mk-arrow)'
                : def.endMarker === 'open'
                  ? 'url(#mk-open)'
                  : def.endMarker === 'triangle'
                    ? 'url(#mk-triangle)'
                    : undefined;
            const edgeWidth = edge.lineWidth != null ? Math.max(1, edge.lineWidth) : 1.6;
            const edgeFont = effectiveFont(edge, c4 ? 10.5 : 11);
            const edgeAlignment = effectiveTextAlignment(edge, 2);
            const edgeLabelAnchor = edgeAlignment === 1 ? 'start' : edgeAlignment === 4 ? 'end' : 'middle';
            const stroke = selected ? '#2563eb' : (edge.lineColor ?? (c4 ? '#6b7280' : '#3f4756'));
            const edgeLabel = c4 ? c4RelationshipLabel(relation) : relation?.name?.trim() ?? '';
            return (
              <g
                key={edge.id}
                className="diagram-edge"
                onContextMenu={(event) => openEdgeContextMenu(event, edge)}
              >
                <path
                  d={path}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                  pointerEvents="stroke"
                  onPointerDown={(event) => onEdgePointerDown(event, edge.id)}
                />
                <path
                  d={path}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={selected ? Math.max(2.4, edgeWidth) : edgeWidth}
                  strokeDasharray={c4 ? undefined : def.dashed ? '6 4' : undefined}
                  markerStart={startMarker}
                  markerEnd={endMarker}
                  pointerEvents="none"
                />
                {edgeLabel ? (
                  <text
                    x={mid.x}
                    y={mid.y - 6}
                    textAnchor={edgeLabelAnchor}
                    fontFamily={edgeFont.family}
                    fontSize={edgeFont.size}
                    fontWeight={edgeFont.bold ? 700 : 400}
                    fontStyle={edgeFont.italic ? 'italic' : 'normal'}
                    fill={edge.fontColor ?? '#263041'}
                    paintOrder="stroke"
                    stroke="#f7f9fc"
                    strokeWidth={4}
                    pointerEvents="none"
                  >
                    {edgeLabel}
                  </text>
                ) : null}
              </g>
            );
  };

  const selectedSingleNode =
    selection.length === 1 && view.nodes?.[selection[0]] ? view.nodes[selection[0]] : null;

  // Z-order: groups first, then non-group nodes (parents before nested children).
  // An edge is drawn immediately below the highest-z object it connects to, so it
  // stays above containers/objects below that endpoint but below the endpoint itself.
  const zOrderedNodes = [...groupNodes, ...orderedNodes];
  const nodeZ = new Map<string, number>();
  zOrderedNodes.forEach((node, index) => nodeZ.set(node.id, index + 1));
  const floatingEdgeZ = groupNodes.length + 0.5;
  const renderItems: (
    | { kind: 'node'; z: number; node: DiagramNode }
    | { kind: 'edge'; z: number; geometry: (typeof edgeGeometries)[number] }
  )[] = [
    ...zOrderedNodes.map((node) => ({
      kind: 'node' as const,
      z: nodeZ.get(node.id) ?? 0,
      node,
    })),
    ...edgeGeometries.map((geometry) => {
      const endpointZ = [geometry.edge.sourceNodeId, geometry.edge.targetNodeId]
        .map((nodeId) => (nodeId ? nodeZ.get(nodeId) : undefined))
        .filter((z): z is number => z !== undefined);
      const z = endpointZ.length > 0 ? Math.max(...endpointZ) - 0.5 : floatingEdgeZ;
      return { kind: 'edge' as const, z, geometry };
    }),
  ].sort((a, b) => a.z - b.z);

  return (
    <div className="canvas-wrap" ref={wrapRef}>
      <svg
        ref={svgRef}
        className={`${cursorClass}${connecting ? ' connecting' : ''}`}
        width="100%"
        height="100%"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={onPointerLeave}
        onContextMenu={(e) => openCanvasContextMenu(e)}
      >
        <defs>
          <pattern
            id="grid-pattern"
            width="24"
            height="24"
            patternUnits="userSpaceOnUse"
            patternTransform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.k})`}
          >
            <circle cx="12" cy="12" r="0.9" fill="#cbd2dc" />
          </pattern>
          <marker id="mk-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" fill="#3f4756" />
          </marker>
          <marker id="mk-open" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10" fill="none" stroke="#3f4756" strokeWidth="1.6" />
          </marker>
          <marker id="mk-triangle" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" fill="#ffffff" stroke="#3f4756" strokeWidth="1.2" />
          </marker>
          <marker id="mk-diamond-hollow" viewBox="0 0 12 10" refX="11" refY="5" markerWidth="10" markerHeight="9" orient="auto-start-reverse">
            <path d="M0 5 L5.5 0 L11 5 L5.5 10 z" fill="#ffffff" stroke="#3f4756" strokeWidth="1.2" />
          </marker>
          <marker id="mk-diamond-filled" viewBox="0 0 12 10" refX="11" refY="5" markerWidth="10" markerHeight="9" orient="auto-start-reverse">
            <path d="M0 5 L5.5 0 L11 5 L5.5 10 z" fill="#3f4756" stroke="#3f4756" strokeWidth="1.2" />
          </marker>
        </defs>

        <rect className="diagram-background" width="100%" height="100%" fill="#f7f9fc" />
        <rect className="diagram-grid" width="100%" height="100%" fill="url(#grid-pattern)" pointerEvents="none" />

        <g transform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.k})`}>
          {renderItems.map((item) =>
            item.kind === 'edge' ? renderEdge(item.geometry) : renderNode(item.node),
          )}

          {interaction?.type === 'nodes' && interaction.guides.length > 0 && (
            <g className="alignment-guides" pointerEvents="none">
              {interaction.guides.map((guide, index) => (
                <line
                  key={`${guide.orientation}-${guide.position}-${guide.kind}-${index}`}
                  className={`alignment-guide ${guide.kind}`}
                  x1={guide.orientation === 'vertical' ? guide.position : guide.start}
                  y1={guide.orientation === 'vertical' ? guide.start : guide.position}
                  x2={guide.orientation === 'vertical' ? guide.position : guide.end}
                  y2={guide.orientation === 'vertical' ? guide.end : guide.position}
                  stroke={guide.kind === 'center' ? '#6366f1' : '#e11d48'}
                  strokeWidth={1 / viewport.k}
                  strokeDasharray={guide.kind === 'center' ? `${4 / viewport.k} ${3 / viewport.k}` : undefined}
                  pointerEvents="none"
                />
              ))}
            </g>
          )}

          {nodeList.map((node) => {
            const rect = nodeRects.get(node.id);
            if (!rect) return null;
            const selected = selection.includes(node.id);
            if (!selected && !connecting) return null;
            const portSpacing = Math.min(node.w, node.h) / ANCHOR_SEGMENTS_PER_SIDE;
            const portDotRadius = Math.min(4 / viewport.k, portSpacing * 0.26);
            return (
              <g
                key={`node-ports-${node.id}`}
                className={`node-overlay${selected ? ' selected' : ''}`}
                data-node-id={node.id}
              >
                <g className="node-ports">
                  {ANCHOR_SIDES.map((anchor) => {
                    const point = anchorPoint(rect, anchor);
                    return (
                      <g
                        key={anchor}
                        className="node-port"
                        data-anchor={anchor}
                        transform={`translate(${point.x} ${point.y})`}
                        onPointerDown={(event) => onPortPointerDown(event, node.id, anchor)}
                      >
                        <circle r={9 / viewport.k} fill="transparent" />
                        <circle
                          r={portDotRadius}
                          fill="#ffffff"
                          stroke="#2563eb"
                          strokeWidth={Math.min(1.6 / viewport.k, portDotRadius * 0.55)}
                          pointerEvents="none"
                        />
                      </g>
                    );
                  })}
                </g>
              </g>
            );
          })}

          {connectHandleNode && connectHandleRect && (
            <g
              className="connect-handle"
              transform={`translate(${connectHandleRect.x + connectHandleRect.w + 13 / viewport.k} ${connectHandleRect.y - 13 / viewport.k})`}
              onPointerDown={(event) => onConnectHandlePointerDown(event, connectHandleNode.id)}
            >
              <title>Протянуть связь</title>
              <circle r={10 / viewport.k} fill="#2563eb" stroke="#ffffff" strokeWidth={1.5 / viewport.k} />
              <path
                d={`M ${-4.5 / viewport.k} 0 L ${4.5 / viewport.k} 0 M ${1 / viewport.k} ${-3.5 / viewport.k} L ${4.5 / viewport.k} 0 L ${1 / viewport.k} ${3.5 / viewport.k}`}
                fill="none"
                stroke="#ffffff"
                strokeWidth={1.7 / viewport.k}
                strokeLinecap="round"
                strokeLinejoin="round"
                pointerEvents="none"
              />
            </g>
          )}

          {!readOnly &&
            edgeGeometries.map(({ edge, points }) => {
              if (!selection.includes(edge.id)) return null;
              const sourcePoint = points[0];
              const targetPoint = points[points.length - 1];
              if (!sourcePoint || !targetPoint) return null;
              return (
                <g key={`edge-endpoints-${edge.id}`} className="edge-endpoints-layer">
                  {(['source', 'target'] as const).map((end) => {
                    const point = end === 'source' ? sourcePoint : targetPoint;
                    return (
                      <g
                        key={end}
                        className="edge-endpoint-handle"
                        data-end={end}
                        transform={`translate(${point.x} ${point.y})`}
                        onPointerDown={(event) => onEndpointPointerDown(event, edge.id, end)}
                      >
                        <title>{end === 'source' ? 'Переподключить начало связи' : 'Переподключить конец связи'}</title>
                        <circle r={10 / viewport.k} fill="transparent" />
                        <circle
                          r={5.5 / viewport.k}
                          fill="#ffffff"
                          stroke="#2563eb"
                          strokeWidth={2 / viewport.k}
                          pointerEvents="none"
                        />
                      </g>
                    );
                  })}
                </g>
              );
            })}

          {!readOnly &&
            edgeGeometries.map(({ edge, points, bendpoints }) => {
              if (!selection.includes(edge.id)) return null;
              const handleRadius = 5 / viewport.k;
              const plusRadius = 7 / viewport.k;
              const hitPadding = 5 / viewport.k;
              const strokeWidth = 1.5 / viewport.k;
              const labelSize = 11 / viewport.k;
              return (
                <g key={`bendpoints-${edge.id}`} className="bendpoint-layer">
                  {points.slice(0, -1).map((point, index) => {
                    const next = points[index + 1];
                    const mid = { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 };
                    return (
                      <g
                        key={`add-${index}`}
                        transform={`translate(${mid.x} ${mid.y})`}
                        className="bendpoint-add"
                        onPointerDown={(event) => onBendpointAdd(event, edge.id, index, bendpoints, mid)}
                      >
                        <circle r={plusRadius + hitPadding} fill="transparent" />
                        <circle
                          r={plusRadius}
                          fill="#eff5ff"
                          stroke="#2563eb"
                          strokeWidth={strokeWidth}
                          strokeDasharray={`${3 / viewport.k} ${2.5 / viewport.k}`}
                        />
                        <text
                          textAnchor="middle"
                          y={labelSize * 0.36}
                          fontSize={labelSize}
                          fill="#2563eb"
                          fontWeight={700}
                          pointerEvents="none"
                        >
                          +
                        </text>
                      </g>
                    );
                  })}
                  {bendpoints.map((point, index) => (
                    <g
                      key={`handle-${index}`}
                      transform={`translate(${point.x} ${point.y})`}
                      className="bendpoint-handle"
                      onPointerDown={(event) => onBendpointPointerDown(event, edge.id, index, bendpoints)}
                      onDoubleClick={(event) => {
                        event.stopPropagation();
                        onBendpointRemove(edge.id, index, bendpoints);
                      }}
                      onContextMenu={(event) => {
                        if (event.ctrlKey || event.metaKey) {
                          event.preventDefault();
                          event.stopPropagation();
                          onBendpointRemove(edge.id, index, bendpoints);
                        }
                      }}
                    >
                      <circle r={handleRadius + hitPadding} fill="transparent" />
                      <circle r={handleRadius} fill="#ffffff" stroke="#2563eb" strokeWidth={strokeWidth} />
                    </g>
                  ))}
                </g>
              );
            })}

          {!readOnly && selectedSingleNode && (
            (() => {
              const rect = nodeRects.get(selectedSingleNode.id);
              if (!rect) return null;
              const size = 11 / viewport.k;
              return (
                <g className="resize-layer">
                  <rect
                    className="resize-handle"
                    x={rect.x + rect.w - size / 2}
                    y={rect.y + rect.h - size / 2}
                    width={size}
                    height={size}
                    rx={2 / viewport.k}
                    fill="#ffffff"
                    stroke="#2563eb"
                    strokeWidth={1.5 / viewport.k}
                    onPointerDown={(event) => onResizePointerDown(event, selectedSingleNode)}
                  />
                </g>
              );
            })()
          )}

          {previewStart && previewPoint && (
            <line
              className="preview-line"
              x1={previewStart.x}
              y1={previewStart.y}
              x2={previewPoint.x}
              y2={previewPoint.y}
              stroke="#2563eb"
              strokeWidth={1.8}
              strokeDasharray="6 4"
              pointerEvents="none"
            />
          )}

          {connectionPreview && (
            <>
              <line
                className="preview-line"
                x1={connectionPreview.from.x}
                y1={connectionPreview.from.y}
                x2={connectionPreview.to.x}
                y2={connectionPreview.to.y}
                stroke="#2563eb"
                strokeWidth={2 / viewport.k}
                strokeDasharray={`${6 / viewport.k} ${4 / viewport.k}`}
                pointerEvents="none"
              />
              {connectionPreview.targetRect && (
                <rect
                  className="connect-target-outline"
                  x={connectionPreview.targetRect.x - 3 / viewport.k}
                  y={connectionPreview.targetRect.y - 3 / viewport.k}
                  width={connectionPreview.targetRect.w + 6 / viewport.k}
                  height={connectionPreview.targetRect.h + 6 / viewport.k}
                  rx={10 / viewport.k}
                  fill="none"
                  stroke="#2563eb"
                  strokeWidth={2 / viewport.k}
                  strokeDasharray={`${6 / viewport.k} ${4 / viewport.k}`}
                  pointerEvents="none"
                />
              )}
            </>
          )}

          {interaction?.type === 'marquee' && (
            <rect
              className="marquee-rect"
              x={Math.min(interaction.startWorld.x, interaction.currentWorld.x)}
              y={Math.min(interaction.startWorld.y, interaction.currentWorld.y)}
              width={Math.abs(interaction.currentWorld.x - interaction.startWorld.x)}
              height={Math.abs(interaction.currentWorld.y - interaction.startWorld.y)}
              fill="rgba(37,99,235,0.08)"
              stroke="#2563eb"
              strokeWidth={1 / viewport.k}
              pointerEvents="none"
            />
          )}
        </g>

        {Array.from(store.presence.entries()).map(([userId, presence]) => {
          if (userId === store.you?.userId) return null;
          const cursor = presence.cursor;
          if (!cursor || cursor.viewId !== view.id) return null;
          const user = store.users.get(userId);
          if (!user) return null;
          const x = viewport.x + cursor.x * viewport.k;
          const y = viewport.y + cursor.y * viewport.k;
          const label = user.displayName || user.username;
          const width = Math.max(28, label.length * 6.6 + 14);
          return (
            <g key={userId} className="presence-cursor" transform={`translate(${x} ${y})`} pointerEvents="none">
              <path d="M0 0 L0 16 L4.4 12.3 L7.4 18.8 L9.9 17.6 L7 11.4 L12.4 11.4 Z" fill={user.color} stroke="#ffffff" strokeWidth={1} />
              <rect x={12} y={13} width={width} height={18} rx={4} fill={user.color} />
              <text x={12 + width / 2} y={26} textAnchor="middle" fontSize={11} fill="#ffffff" fontWeight={600}>
                {label}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="canvas-toolbar">
        <button className="btn btn-sm btn-ghost" title="Уменьшить масштаб" onClick={() => zoomAtCenter(1 / 1.2)}>
          −
        </button>
        <button className="btn btn-sm btn-ghost canvas-zoom" title="Сбросить масштаб до 100%" onClick={resetZoom}>
          {Math.round(viewport.k * 100)}%
        </button>
        <button className="btn btn-sm btn-ghost" title="Увеличить масштаб" onClick={() => zoomAtCenter(1.2)}>
          +
        </button>
        <button className="btn btn-sm btn-ghost" title="Вписать диаграмму в окно" onClick={fitView}>
          Вписать
        </button>
        <button
          className="btn btn-sm btn-ghost"
          title="Автотрассировка связей (выделенных или всех): обход объектов, перенос коннекторов, удаление избыточных вложенных композиций/агрегаций, объединение однотипных связей в шину"
          disabled={readOnly || edges.length === 0}
          onClick={() => handleAutoRoute()}
        >
          Автотрассировка
        </button>
        <span className="canvas-toolbar-sep" />
        <button className="btn btn-sm btn-ghost" title="Скачать диаграмму в PNG" onClick={() => void handleExportPng()}>
          PNG
        </button>
        <button className="btn btn-sm btn-ghost" title="Скачать диаграмму в SVG" onClick={handleExportSvg}>
          SVG
        </button>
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
