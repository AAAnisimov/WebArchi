import { applyPrimitive, type Primitive } from './ops';
import type { AnchorSide, DiagramEdge, DiagramNode, DiagramView, ModelState } from './state';
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  LAYERS,
  elementTypeDef,
  folderTypeForElement,
} from './archimate';
import { autoRouteEdge, type RoutingObstacle } from './edgeRouting';
import {
  isUndirectedRelationshipType,
  isValidRelationship,
  relationshipOrientation,
} from './validation';

export function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface CreateC4ViewResult {
  viewId: string;
  primitives: Primitive[];
  nodeCount: number;
  edgeCount: number;
}

function uniqueViewName(state: ModelState, base: string): string {
  let name = base;
  let suffix = 2;
  while (Object.values(state.views).some((view) => view.name === name)) {
    name = `${base} (${suffix})`;
    suffix += 1;
  }
  return name;
}

/**
 * Creates a C4 representation of an ordinary ArchiMate diagram.
 * Element diagram objects and their edges are copied as representations that keep
 * the same elementId / relationshipId references, so no model objects or links are
 * duplicated: editing the ArchiMate element or relationship updates the C4 view.
 */
export function createC4View(state: ModelState, sourceViewId: string): CreateC4ViewResult | null {
  const sourceView = state.views[sourceViewId];
  if (!sourceView || (sourceView.kind ?? 'diagram') !== 'diagram') return null;
  const nodeIdMap = new Map<string, string>();
  const elementToNodeId = new Map<string, string>();
  const pendingNodes: { oldId: string; node: DiagramNode }[] = [];
  for (const [oldId, node] of Object.entries(sourceView.nodes ?? {})) {
    if ((node.kind ?? 'element') !== 'element') continue;
    const element = node.elementId ? state.elements[node.elementId] : undefined;
    if (!element) continue;
    const newId = uid();
    nodeIdMap.set(oldId, newId);
    if (node.elementId && !elementToNodeId.has(node.elementId)) {
      elementToNodeId.set(node.elementId, newId);
    }
    pendingNodes.push({
      oldId,
      node: {
        id: newId,
        ...(node.elementId ? { elementId: node.elementId } : {}),
        x: node.x,
        y: node.y,
        w: node.w,
        h: node.h,
        ...(node.c4Type ? { c4Type: node.c4Type } : {}),
        ...(node.c4Technology !== undefined ? { c4Technology: node.c4Technology } : {}),
      },
    });
  }
  if (pendingNodes.length === 0) return null;
  const nodes: Record<string, DiagramNode> = {};
  for (const { oldId, node } of pendingNodes) {
    const sourceNode = sourceView.nodes?.[oldId];
    const mappedParent = sourceNode?.parentId ? nodeIdMap.get(sourceNode.parentId) : undefined;
    if (mappedParent) node.parentId = mappedParent;
    nodes[node.id] = node;
  }

  const edges: Record<string, DiagramEdge> = {};
  const representedRelationshipIds = new Set<string>();
  for (const edge of Object.values(sourceView.edges ?? {})) {
    const sourceNodeId = edge.sourceNodeId ? nodeIdMap.get(edge.sourceNodeId) : undefined;
    const targetNodeId = edge.targetNodeId ? nodeIdMap.get(edge.targetNodeId) : undefined;
    if (!sourceNodeId || !targetNodeId) continue;
    const newId = uid();
    if (edge.relationshipId) representedRelationshipIds.add(edge.relationshipId);
    edges[newId] = {
      id: newId,
      ...(edge.relationshipId ? { relationshipId: edge.relationshipId } : {}),
      sourceNodeId,
      targetNodeId,
      ...(edge.sourceAnchor ? { sourceAnchor: edge.sourceAnchor } : {}),
      ...(edge.targetAnchor ? { targetAnchor: edge.targetAnchor } : {}),
      ...(edge.bendpoints && edge.bendpoints.length > 0
        ? { bendpoints: edge.bendpoints.map((point) => ({ ...point })) }
        : {}),
      ...(edge.sourcePoint ? { sourcePoint: { ...edge.sourcePoint } } : {}),
      ...(edge.targetPoint ? { targetPoint: { ...edge.targetPoint } } : {}),
    };
  }
  // C4 represents the model subset, not only the drawn edges: include all model
  // relationships whose source and target elements are represented in this view.
  for (const relationship of Object.values(state.relationships)) {
    if (representedRelationshipIds.has(relationship.id)) continue;
    const sourceNodeId = elementToNodeId.get(relationship.sourceId);
    const targetNodeId = elementToNodeId.get(relationship.targetId);
    if (!sourceNodeId || !targetNodeId) continue;
    const newId = uid();
    edges[newId] = {
      id: newId,
      relationshipId: relationship.id,
      sourceNodeId,
      targetNodeId,
    };
  }

  const viewId = uid();
  const folderId = defaultFolderId(state, 'diagrams');
  const name = uniqueViewName(state, `C4: ${sourceView.name}`);
  return {
    viewId,
    nodeCount: Object.keys(nodes).length,
    edgeCount: Object.keys(edges).length,
    primitives: [
      {
        op: 'set',
        kind: 'view',
        id: viewId,
        data: {
          name,
          kind: 'c4',
          ...(folderId ? { folderId } : {}),
          documentation: `C4-представление диаграммы «${sourceView.name}». Объекты и связи ссылаются на элементы и отношения ArchiMate.`,
          nodes,
          edges,
        },
      },
    ],
  };
}

export interface CreateElementDiagramResult {
  viewId: string;
  primitives: Primitive[];
  nodeCount: number;
  edgeCount: number;
}

/**
 * Creates a regular ArchiMate diagram around a model element.
 * The selected element is always placed in the center; direct neighbors (one
 * relationship away) of the selected element types are placed around it.
 * Only relationships directly connecting the center to an included neighbor
 * are represented, and edges are auto-routed around the generated nodes.
 */
export function createElementDiagram(
  state: ModelState,
  elementId: string,
  includedTypes: string[],
): CreateElementDiagramResult | null {
  const center = state.elements[elementId];
  if (!center) return null;
  const includedTypeSet = new Set(includedTypes);
  const directRelationships = Object.values(state.relationships).filter(
    (relationship) => relationship.sourceId === elementId || relationship.targetId === elementId,
  );
  const neighborIds = new Set<string>();
  for (const relationship of directRelationships) {
    const otherId = relationship.sourceId === elementId ? relationship.targetId : relationship.sourceId;
    const other = state.elements[otherId];
    if (otherId !== elementId && other && includedTypeSet.has(other.type)) {
      neighborIds.add(otherId);
    }
  }
  const layerOrder = new Map(LAYERS.map((layer, index) => [layer.id, index]));
  const neighbors = Array.from(neighborIds, (id) => state.elements[id]).sort((a, b) => {
    const layerDiff =
      (layerOrder.get(elementTypeDef(a.type).layer) ?? 999) -
      (layerOrder.get(elementTypeDef(b.type).layer) ?? 999);
    if (layerDiff !== 0) return layerDiff;
    return a.name.localeCompare(b.name, 'ru');
  });

  const nodes: Record<string, DiagramNode> = {};
  const nodeIdByElement = new Map<string, string>();
  const centerNodeId = uid();
  nodes[centerNodeId] = {
    id: centerNodeId,
    elementId,
    x: -DEFAULT_NODE_WIDTH / 2,
    y: -DEFAULT_NODE_HEIGHT / 2,
    w: DEFAULT_NODE_WIDTH,
    h: DEFAULT_NODE_HEIGHT,
  };
  nodeIdByElement.set(elementId, centerNodeId);

  let placed = 0;
  let ring = 0;
  while (placed < neighbors.length) {
    const capacity = 8 + 8 * ring;
    const count = Math.min(capacity, neighbors.length - placed);
    const radiusX = 360 * (ring + 1);
    const radiusY = 260 * (ring + 1);
    const startAngle = -Math.PI / 2 + (ring % 2 === 1 ? Math.PI / count : 0);
    for (let index = 0; index < count; index += 1) {
      const element = neighbors[placed + index];
      const nodeId = uid();
      const angle = startAngle + (2 * Math.PI * index) / count;
      nodes[nodeId] = {
        id: nodeId,
        elementId: element.id,
        x: Math.round(Math.cos(angle) * radiusX - DEFAULT_NODE_WIDTH / 2),
        y: Math.round(Math.sin(angle) * radiusY - DEFAULT_NODE_HEIGHT / 2),
        w: DEFAULT_NODE_WIDTH,
        h: DEFAULT_NODE_HEIGHT,
      };
      nodeIdByElement.set(element.id, nodeId);
    }
    placed += count;
    ring += 1;
  }

  // Place the generated graph in positive coordinates so it is visible in the
  // default viewport (users can still press «Вписать» for a larger graph).
  const minX = Math.min(...Object.values(nodes).map((node) => node.x));
  const minY = Math.min(...Object.values(nodes).map((node) => node.y));
  for (const node of Object.values(nodes)) {
    node.x += 120 - minX;
    node.y += 120 - minY;
  }

  const obstacles: RoutingObstacle[] = Object.values(nodes).map((node) => ({
    id: node.id,
    x: node.x,
    y: node.y,
    w: node.w,
    h: node.h,
  }));
  const edges: Record<string, DiagramEdge> = {};
  for (const relationship of directRelationships) {
    const otherId = relationship.sourceId === elementId ? relationship.targetId : relationship.sourceId;
    const otherNodeId = nodeIdByElement.get(otherId);
    if (!otherNodeId || otherId === elementId) continue;
    const sourceNodeId = relationship.sourceId === elementId ? centerNodeId : otherNodeId;
    const targetNodeId = relationship.targetId === elementId ? centerNodeId : otherNodeId;
    if (sourceNodeId === targetNodeId) continue;
    const sourceRect = nodes[sourceNodeId];
    const targetRect = nodes[targetNodeId];
    if (!sourceRect || !targetRect) continue;
    const route = autoRouteEdge(
      { sourceNodeId, targetNodeId },
      sourceRect,
      targetRect,
      obstacles,
    );
    const edgeId = uid();
    edges[edgeId] = {
      id: edgeId,
      relationshipId: relationship.id,
      sourceNodeId,
      targetNodeId,
      ...(route
        ? {
            sourceAnchor: route.sourceAnchor,
            targetAnchor: route.targetAnchor,
            ...(route.bendpoints.length > 0 ? { bendpoints: route.bendpoints } : {}),
          }
        : {}),
    };
  }

  const viewId = uid();
  const folderId = defaultFolderId(state, 'diagrams');
  const name = uniqueViewName(state, `Диаграмма по элементу: ${center.name}`);
  const primitive: Primitive = {
    op: 'set',
    kind: 'view',
    id: viewId,
    data: {
      name,
      ...(folderId ? { folderId } : {}),
      documentation: `Диаграмма по элементу «${center.name}». Включены напрямую связанные элементы выбранных типов.`,
      nodes,
      edges,
    },
  };
  return {
    viewId,
    nodeCount: Object.keys(nodes).length,
    edgeCount: Object.keys(edges).length,
    primitives: [primitive],
  };
}

export interface CreateViewResult {
  viewId: string;
  primitives: Primitive[];
}

export function createView(
  state: ModelState,
  name: string,
  kind: 'diagram' | 'sketch' = 'diagram',
): CreateViewResult {
  const viewId = uid();
  const finalName = name.trim() || (kind === 'sketch' ? defaultSketchName(state) : defaultViewName(state));
  const folderId = defaultFolderId(state, 'diagrams');
  return {
    viewId,
    primitives: [
      {
        op: 'set',
        kind: 'view',
        id: viewId,
        data: {
          name: finalName,
          ...(kind === 'sketch' ? { kind: 'sketch' } : {}),
          ...(folderId ? { folderId } : {}),
          documentation: '',
          nodes: {},
          edges: {},
        },
      },
    ],
  };
}

export function defaultSketchName(state: ModelState): string {
  const count = Object.values(state.views).filter((view) => view.kind === 'sketch').length + 1;
  return `Sketch ${count}`;
}

export function defaultViewName(state: ModelState): string {
  const count = Object.keys(state.views).length + 1;
  return `Диаграмма ${count}`;
}

export interface CreateElementResult {
  elementId: string;
  nodeId?: string;
  primitives: Primitive[];
}

/** Creates an element in the model without placing it on a diagram. */
export function createElementInModel(
  state: ModelState,
  type: string,
  name?: string,
  folderId?: string | null,
): CreateElementResult {
  const def = elementTypeDef(type);
  const elementId = uid();
  const targetFolder =
    folderId && state.folders[folderId]
      ? folderId
      : defaultFolderId(state, folderTypeForElement(def.id));
  return {
    elementId,
    primitives: [
      {
        op: 'set',
        kind: 'element',
        id: elementId,
        data: {
          type: def.id,
          name: name?.trim() || def.label,
          ...(targetFolder ? { folderId: targetFolder } : {}),
          documentation: '',
        },
      },
    ],
  };
}

export function createElement(
  state: ModelState,
  viewId: string | null,
  type: string,
  x: number,
  y: number,
  name?: string,
): CreateElementResult {
  const def = elementTypeDef(type);
  const elementId = uid();
  const folderId = defaultFolderId(state, folderTypeForElement(def.id));
  const primitives: Primitive[] = [
    {
      op: 'set',
      kind: 'element',
      id: elementId,
      data: {
        type: def.id,
        name: name?.trim() || def.label,
        ...(folderId ? { folderId } : {}),
        documentation: '',
      },
    },
  ];
  let nodeId: string | undefined;
  const view = viewId ? state.views[viewId] : undefined;
  if (viewId && view) {
    nodeId = uid();
    primitives.push({
      op: 'set',
      kind: 'node',
      viewId,
      id: nodeId,
      data: {
        elementId,
        x: Math.round(x),
        y: Math.round(y),
        w: DEFAULT_NODE_WIDTH,
        h: DEFAULT_NODE_HEIGHT,
      },
    });
  }
  return { elementId, nodeId, primitives };
}

export function findNodeForElement(view: DiagramView | undefined, elementId: string): string | null {
  if (!view) return null;
  for (const node of Object.values(view.nodes ?? {})) {
    if (node.elementId === elementId) return node.id;
  }
  return null;
}

export function addExistingElementToView(
  state: ModelState,
  viewId: string,
  elementId: string,
  x: number,
  y: number,
): Primitive[] | null {
  const view = state.views[viewId];
  if (!view || !state.elements[elementId]) return null;
  const existing = findNodeForElement(view, elementId);
  if (existing) return null;
  return [
    {
      op: 'set',
      kind: 'node',
      viewId,
      id: uid(),
      data: {
        elementId,
        x: Math.round(x),
        y: Math.round(y),
        w: DEFAULT_NODE_WIDTH,
        h: DEFAULT_NODE_HEIGHT,
      },
    },
  ];
}

export interface CreateRelationshipResult {
  relationshipId: string;
  edgeId: string;
  primitives: Primitive[];
  /** True when an existing relationship of the same type/endpoints was reused. */
  reused: boolean;
  /** True when the relationship is already visualized on this diagram. */
  edgeExists: boolean;
  /** True when source/target were swapped to follow the ArchiMate notation. */
  reversed: boolean;
}

export function createRelationship(
  state: ModelState,
  viewId: string,
  sourceNodeId: string,
  targetNodeId: string,
  type: string,
  sourceAnchor?: AnchorSide,
  targetAnchor?: AnchorSide,
): CreateRelationshipResult | null {
  const view = state.views[viewId];
  if (!view) return null;
  const sourceNode = view.nodes?.[sourceNodeId];
  const targetNode = view.nodes?.[targetNodeId];
  if (!sourceNode || !targetNode) return null;
  const sourceElementId = sourceNode.elementId;
  const targetElementId = targetNode.elementId;
  if (!sourceElementId || !targetElementId) return null;
  if (!state.elements[sourceElementId] || !state.elements[targetElementId]) return null;
  if (sourceNodeId === targetNodeId) return null;
  const originSourceElement = state.elements[sourceElementId];
  const originTargetElement = state.elements[targetElementId];
  const orientation = relationshipOrientation(
    originSourceElement.type,
    originTargetElement.type,
    type,
  );
  if (!orientation) return null;
  const reversed = orientation === 'reverse';
  const orientedSourceElementId = reversed ? targetElementId : sourceElementId;
  const orientedTargetElementId = reversed ? sourceElementId : targetElementId;
  const orientedSourceNodeId = reversed ? targetNodeId : sourceNodeId;
  const orientedTargetNodeId = reversed ? sourceNodeId : targetNodeId;
  const orientedSourceAnchor = reversed ? targetAnchor : sourceAnchor;
  const orientedTargetAnchor = reversed ? sourceAnchor : targetAnchor;
  const primitives: Primitive[] = [];
  const undirected = isUndirectedRelationshipType(type);
  const existingRelationship = Object.values(state.relationships).find((relationship) => {
    if (relationship.type !== type) return false;
    if (
      relationship.sourceId === orientedSourceElementId &&
      relationship.targetId === orientedTargetElementId
    ) {
      return true;
    }
    return (
      undirected &&
      relationship.sourceId === orientedTargetElementId &&
      relationship.targetId === orientedSourceElementId
    );
  });
  const reused = Boolean(existingRelationship);
  let relationshipId: string;
  if (existingRelationship) {
    relationshipId = existingRelationship.id;
  } else {
    relationshipId = uid();
    const relationsFolderId = defaultFolderId(state, 'relations');
    primitives.push({
      op: 'set',
      kind: 'relationship',
      id: relationshipId,
      data: {
        type,
        name: '',
        ...(relationsFolderId ? { folderId: relationsFolderId } : {}),
        documentation: '',
        sourceId: orientedSourceElementId,
        targetId: orientedTargetElementId,
      },
    });
  }
  const existingEdge = Object.values(view.edges ?? {}).find(
    (edge) =>
      edge.relationshipId === relationshipId &&
      ((edge.sourceNodeId === orientedSourceNodeId &&
        edge.targetNodeId === orientedTargetNodeId) ||
        (edge.sourceNodeId === orientedTargetNodeId &&
          edge.targetNodeId === orientedSourceNodeId)),
  );
  if (existingEdge) {
    return {
      relationshipId,
      edgeId: existingEdge.id,
      primitives: [],
      reused,
      edgeExists: true,
      reversed,
    };
  }
  const edgeId = uid();
  primitives.push({
    op: 'set',
    kind: 'edge',
    viewId,
    id: edgeId,
    data: {
      relationshipId,
      sourceNodeId: orientedSourceNodeId,
      targetNodeId: orientedTargetNodeId,
      bendpoints: [],
      ...(orientedSourceAnchor ? { sourceAnchor: orientedSourceAnchor } : {}),
      ...(orientedTargetAnchor ? { targetAnchor: orientedTargetAnchor } : {}),
    },
  });
  return {
    relationshipId,
    edgeId,
    primitives,
    reused,
    edgeExists: false,
    reversed,
  };
}

export interface ContainmentCheck {
  allowed: boolean;
  message?: string;
}

/**
 * ArchiMate notation control for nesting one diagram object inside another.
 * Element → element nesting implies composition, so the composition relationship
 * must be allowed by the ArchiMate relationship matrix. Groups and non-element
 * objects are visual containers and do not create semantic relationships.
 */
export function canNestNodes(
  model: ModelState,
  parentNode: DiagramNode | undefined,
  childNode: DiagramNode | undefined,
): ContainmentCheck {
  if (!parentNode || !childNode) {
    return { allowed: false, message: 'Объект-контейнер не найден' };
  }
  if (parentNode.id === childNode.id) {
    return { allowed: false, message: 'Объект нельзя вложить сам в себя' };
  }
  const parentKind = parentNode.kind ?? 'element';
  const childKind = childNode.kind ?? 'element';
  if (parentKind === 'element' && childKind === 'element') {
    const parentElement = parentNode.elementId ? model.elements[parentNode.elementId] : undefined;
    const childElement = childNode.elementId ? model.elements[childNode.elementId] : undefined;
    if (parentElement && childElement && !isValidRelationship(parentElement.type, childElement.type, 'composition')) {
      return {
        allowed: false,
        message: `Вложение невозможно: композиция недопустима между «${elementTypeDef(parentElement.type).label}» и «${elementTypeDef(childElement.type).label}»`,
      };
    }
  }
  return { allowed: true };
}

/**
 * Synchronizes diagram containment (parentId) with model composition relationships
 * and their visualization on the current view.
 *
 * - nesting a model element into another model element ensures a composition
 *   relationship parent -> child exists and hides its edge(s) on this view;
 * - un-nesting ensures the composition relationship exists and creates its edge
 *   visualization if it is not shown;
 * - groups and non-element objects only receive/lose parentId (visual nesting).
 *
 * The returned primitives include the parentId patch/unset as well as
 * relationship/edge changes and are meant to be submitted in one batch with the
 * node movement.
 */
export function syncContainment(
  state: ModelState,
  viewId: string,
  nodeId: string,
  newParentId: string | null,
): Primitive[] {
  const view = state.views[viewId];
  if (!view) return [];
  const node = view.nodes?.[nodeId];
  if (!node || newParentId === nodeId) return [];
  const oldParentId = node.parentId && view.nodes?.[node.parentId] ? node.parentId : null;
  if (oldParentId === newParentId) return [];
  if (newParentId) {
    const parent = view.nodes?.[newParentId];
    if (!parent) return [];
    const descendants = collectNodeDescendants(view.nodes ?? {}, [nodeId]);
    if (descendants.has(newParentId)) return [];
    const check = canNestNodes(state, parent, node);
    if (!check.allowed) return [];
  }

  const primitives: Primitive[] = [];
  const relationsFolderId = defaultFolderId(state, 'relations');

  const compositionRelations = (parentNode: DiagramNode, childNode: DiagramNode) => {
    if ((parentNode.kind ?? 'element') !== 'element' || (childNode.kind ?? 'element') !== 'element') return [];
    if (!parentNode.elementId || !childNode.elementId) return [];
    if (!state.elements[parentNode.elementId] || !state.elements[childNode.elementId]) return [];
    return Object.values(state.relationships).filter(
      (relationship) =>
        relationship.type === 'composition' &&
        relationship.sourceId === parentNode.elementId &&
        relationship.targetId === childNode.elementId,
    );
  };

  const ensureCompositionRelationship = (parentNode: DiagramNode, childNode: DiagramNode): string | null => {
    const relations = compositionRelations(parentNode, childNode);
    if (relations.length > 0) return relations[0].id;
    if ((parentNode.kind ?? 'element') !== 'element' || (childNode.kind ?? 'element') !== 'element') return null;
    if (!parentNode.elementId || !childNode.elementId) return null;
    const parentElement = state.elements[parentNode.elementId];
    const childElement = state.elements[childNode.elementId];
    if (!parentElement || !childElement) return null;
    if (!isValidRelationship(parentElement.type, childElement.type, 'composition')) return null;
    const relationshipId = uid();
    primitives.push({
      op: 'set',
      kind: 'relationship',
      id: relationshipId,
      data: {
        type: 'composition',
        name: '',
        ...(relationsFolderId ? { folderId: relationsFolderId } : {}),
        documentation: '',
        sourceId: parentNode.elementId,
        targetId: childNode.elementId,
      },
    });
    return relationshipId;
  };

  const hideCompositionEdges = (parentId: string, childId: string) => {
    const parentNode = view.nodes?.[parentId];
    const childNode = view.nodes?.[childId];
    if (!parentNode || !childNode) return;
    const relationshipId = ensureCompositionRelationship(parentNode, childNode);
    if (!relationshipId) return;
    for (const edge of Object.values(view.edges ?? {})) {
      if (edge.relationshipId === relationshipId) {
        primitives.push({ op: 'del', kind: 'edge', viewId, id: edge.id });
      }
    }
  };

  const showCompositionEdge = (parentId: string, childId: string) => {
    const parentNode = view.nodes?.[parentId];
    const childNode = view.nodes?.[childId];
    if (!parentNode || !childNode) return;
    const relationshipId = ensureCompositionRelationship(parentNode, childNode);
    if (!relationshipId) return;
    const alreadyShown = Object.values(view.edges ?? {}).some(
      (edge) =>
        edge.relationshipId === relationshipId &&
        edge.sourceNodeId === parentId &&
        edge.targetNodeId === childId,
    );
    if (alreadyShown) return;
    primitives.push({
      op: 'set',
      kind: 'edge',
      viewId,
      id: uid(),
      data: {
        relationshipId,
        sourceNodeId: parentId,
        targetNodeId: childId,
        bendpoints: [],
      },
    });
  };

  if (oldParentId) {
    showCompositionEdge(oldParentId, nodeId);
  }
  if (newParentId) {
    hideCompositionEdges(newParentId, nodeId);
    primitives.push({
      op: 'patch',
      kind: 'node',
      viewId,
      id: nodeId,
      data: { parentId: newParentId, verticalTextAlignment: 'top' },
    });
  } else {
    primitives.push({
      op: 'unset',
      kind: 'node',
      viewId,
      id: nodeId,
      keys: ['parentId'],
    });
  }
  return primitives;
}

/** Removes nodes (and their connections) from one diagram. Model elements/relationships stay. */
export function deleteNodesFromDiagram(state: ModelState, viewId: string, nodeIds: string[]): Primitive[] {
  const view = state.views[viewId];
  if (!view) return [];
  // Deleting a group / container also deletes its nested diagram objects.
  const idSet = collectNodeDescendants(view.nodes ?? {}, nodeIds);
  const primitives: Primitive[] = [];
  for (const edge of Object.values(view.edges ?? {})) {
    if (
      (edge.sourceNodeId && idSet.has(edge.sourceNodeId)) ||
      (edge.targetNodeId && idSet.has(edge.targetNodeId))
    ) {
      primitives.push({ op: 'del', kind: 'edge', viewId, id: edge.id });
    }
  }
  for (const nodeId of idSet) {
    if (view.nodes?.[nodeId]) {
      primitives.push({ op: 'del', kind: 'node', viewId, id: nodeId });
    }
  }
  return primitives;
}

/** Removes edges from a diagram. Their relationships remain in the model. */
export function deleteEdgesFromDiagram(state: ModelState, viewId: string, edgeIds: string[]): Primitive[] {
  const view = state.views[viewId];
  if (!view) return [];
  const primitives: Primitive[] = [];
  for (const edgeId of edgeIds) {
    if (view.edges?.[edgeId]) {
      primitives.push({ op: 'del', kind: 'edge', viewId, id: edgeId });
    }
  }
  return primitives;
}

/**
 * Reverses a directed relationship (source <-> target) when the ArchiMate matrix
 * allows the relationship in the opposite direction for the same element types.
 * All diagram edges of the relationship are re-oriented as well so anchors,
 * detached points and bendpoint order remain consistent with the new direction.
 */
export function reverseRelationshipDirection(
  state: ModelState,
  relationshipId: string,
): Primitive[] {
  const relationship = state.relationships[relationshipId];
  if (!relationship) return [];
  const source = state.elements[relationship.sourceId];
  const target = state.elements[relationship.targetId];
  if (!source || !target) return [];
  if (isUndirectedRelationshipType(relationship.type)) return [];
  if (!isValidRelationship(target.type, source.type, relationship.type)) return [];

  const primitives: Primitive[] = [
    {
      op: 'patch',
      kind: 'relationship',
      id: relationship.id,
      data: { sourceId: relationship.targetId, targetId: relationship.sourceId },
    },
  ];
  for (const view of Object.values(state.views)) {
    for (const edge of Object.values(view.edges ?? {})) {
      if (edge.relationshipId !== relationshipId) continue;
      const data: Record<string, unknown> = {};
      const unsetKeys: string[] = [];
      if (edge.targetNodeId !== undefined) data.sourceNodeId = edge.targetNodeId;
      else if (edge.sourceNodeId !== undefined) unsetKeys.push('sourceNodeId');
      if (edge.sourceNodeId !== undefined) data.targetNodeId = edge.sourceNodeId;
      else if (edge.targetNodeId !== undefined) unsetKeys.push('targetNodeId');
      if (edge.targetAnchor !== undefined) data.sourceAnchor = edge.targetAnchor;
      else if (edge.sourceAnchor !== undefined) unsetKeys.push('sourceAnchor');
      if (edge.sourceAnchor !== undefined) data.targetAnchor = edge.sourceAnchor;
      else if (edge.targetAnchor !== undefined) unsetKeys.push('targetAnchor');
      if (edge.targetPoint !== undefined) data.sourcePoint = edge.targetPoint;
      else if (edge.sourcePoint !== undefined) unsetKeys.push('sourcePoint');
      if (edge.sourcePoint !== undefined) data.targetPoint = edge.sourcePoint;
      else if (edge.targetPoint !== undefined) unsetKeys.push('targetPoint');
      if (edge.bendpoints && edge.bendpoints.length > 0) {
        data.bendpoints = [...edge.bendpoints].reverse().map((point) => ({ ...point }));
      }
      if (Object.keys(data).length > 0) {
        primitives.push({ op: 'patch', kind: 'edge', viewId: view.id, id: edge.id, data });
      }
      if (unsetKeys.length > 0) {
        primitives.push({ op: 'unset', kind: 'edge', viewId: view.id, id: edge.id, keys: unsetKeys });
      }
    }
  }
  return primitives;
}

/** Deletes relationships from the model, along with all their connections in every diagram. */
export function deleteRelationshipsFromModel(state: ModelState, relationshipIds: string[]): Primitive[] {
  const relSet = new Set(relationshipIds);
  const primitives: Primitive[] = [];
  for (const view of Object.values(state.views)) {
    for (const edge of Object.values(view.edges ?? {})) {
      if (edge.relationshipId && relSet.has(edge.relationshipId)) {
        primitives.push({ op: 'del', kind: 'edge', viewId: view.id, id: edge.id });
      }
    }
  }
  for (const relationshipId of relSet) {
    if (state.relationships[relationshipId]) {
      primitives.push({ op: 'del', kind: 'relationship', id: relationshipId });
    }
  }
  return primitives;
}

/** Deletes model elements with all relationships, diagram nodes and connections referencing them. */
export function deleteElementsFromModel(state: ModelState, elementIds: string[]): Primitive[] {
  const elementSet = new Set(elementIds);
  const relationshipIds = new Set<string>();
  for (const relationship of Object.values(state.relationships)) {
    if (elementSet.has(relationship.sourceId) || elementSet.has(relationship.targetId)) {
      relationshipIds.add(relationship.id);
    }
  }
  const nodeKeys: { viewId: string; nodeId: string }[] = [];
  for (const view of Object.values(state.views)) {
    const roots: string[] = [];
    for (const node of Object.values(view.nodes ?? {})) {
      if (node.elementId && elementSet.has(node.elementId)) {
        roots.push(node.id);
      }
    }
    const allIds = collectNodeDescendants(view.nodes ?? {}, roots);
    for (const nodeId of allIds) {
      nodeKeys.push({ viewId: view.id, nodeId });
    }
  }
  const nodeKeySet = new Set(nodeKeys.map((n) => `${n.viewId}:${n.nodeId}`));
  const primitives: Primitive[] = [];
  for (const view of Object.values(state.views)) {
    for (const edge of Object.values(view.edges ?? {})) {
      const touchesNode =
        nodeKeySet.has(`${view.id}:${edge.sourceNodeId}`) || nodeKeySet.has(`${view.id}:${edge.targetNodeId}`);
      const touchesRel = edge.relationshipId ? relationshipIds.has(edge.relationshipId) : false;
      if (touchesNode || touchesRel) {
        primitives.push({ op: 'del', kind: 'edge', viewId: view.id, id: edge.id });
      }
    }
  }
  for (const { viewId, nodeId } of nodeKeys) {
    primitives.push({ op: 'del', kind: 'node', viewId, id: nodeId });
  }
  for (const relationshipId of relationshipIds) {
    primitives.push({ op: 'del', kind: 'relationship', id: relationshipId });
  }
  for (const elementId of elementSet) {
    if (state.elements[elementId]) {
      primitives.push({ op: 'del', kind: 'element', id: elementId });
    }
  }
  return primitives;
}

export function deleteViews(state: ModelState, viewIds: string[]): Primitive[] {
  return viewIds
    .filter((id) => state.views[id])
    .map((id) => ({ op: 'del', kind: 'view', id }) as Primitive);
}

/** Returns an unused "Element N" style name for a type. */
export function nextElementName(state: ModelState, type: string): string {
  const def = elementTypeDef(type);
  const count = Object.values(state.elements).filter((e) => e.type === def.id).length + 1;
  return `${def.label} ${count}`;
}

// ------------------------------------------------------------------ folders

/** Finds the first folder with the given Archi FolderType (e.g. "business", "diagrams"). */
export function defaultFolderId(state: ModelState, folderType: string): string | undefined {
  for (const folder of Object.values(state.folders ?? {})) {
    if (folder.type === folderType) return folder.id;
  }
  return undefined;
}

export interface CreateFolderResult {
  folderId: string;
  primitives: Primitive[];
}

export function createFolder(state: ModelState, parentId: string | null, name?: string): CreateFolderResult {
  const folderId = uid();
  const baseName = name?.trim() || 'Новая папка';
  const parent = parentId && state.folders[parentId] ? parentId : null;
  return {
    folderId,
    primitives: [
      {
        op: 'set',
        kind: 'folder',
        id: folderId,
        data: { name: baseName, ...(parent ? { parentId: parent } : {}) },
      },
    ],
  };
}

/** Depth-first folder list with path labels, used by inspector selects and the explorer. */
export function folderOptions(state: ModelState): { id: string; label: string }[] {
  const folders = state.folders ?? {};
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  for (const id of Object.keys(folders)) {
    const parentId = folders[id].parentId;
    if (parentId && parentId !== id && folders[parentId]) {
      const list = children.get(parentId) ?? [];
      list.push(id);
      children.set(parentId, list);
    } else {
      roots.push(id);
    }
  }
  const result: { id: string; label: string }[] = [];
  const seen = new Set<string>();
  const visit = (id: string, prefix: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const name = folders[id].name || 'Папка';
    const label = prefix ? `${prefix} / ${name}` : name;
    result.push({ id, label });
    for (const childId of children.get(id) ?? []) visit(childId, label);
  };
  for (const root of roots) visit(root, '');
  for (const id of Object.keys(folders)) {
    if (!seen.has(id)) visit(id, '');
  }
  return result;
}

/** True if folderId is equal to ancestorId or is nested inside it. */
export function isFolderWithin(state: ModelState, folderId: string, ancestorId: string): boolean {
  let current: string | null | undefined = folderId;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = state.folders[current]?.parentId ?? null;
  }
  return false;
}

/**
 * Deletes folders with all nested folders, elements, relationships and views they contain.
 * Element deletion cascades to its relationships and diagram nodes/edges.
 */
export function deleteFolders(state: ModelState, folderIds: string[]): Primitive[] {
  const allFolderIds = new Set<string>();
  const collect = (id: string) => {
    if (allFolderIds.has(id) || !state.folders[id]) return;
    allFolderIds.add(id);
    for (const folder of Object.values(state.folders)) {
      if (folder.parentId === id) collect(folder.id);
    }
  };
  folderIds.forEach(collect);
  if (allFolderIds.size === 0) return [];

  const work = structuredClone(state);
  const primitives: Primitive[] = [];
  const run = (ops: Primitive[]) => {
    for (const op of ops) {
      primitives.push(op);
      applyPrimitive(work, op);
    }
  };

  for (const view of Object.values(work.views)) {
    if (view.folderId && allFolderIds.has(view.folderId)) {
      run(deleteViews(work, [view.id]));
    }
  }
  for (const element of Object.values(work.elements)) {
    if (element.folderId && allFolderIds.has(element.folderId)) {
      if (work.elements[element.id]) {
        run(deleteElementsFromModel(work, [element.id]));
      }
    }
  }
  for (const relationship of Object.values(work.relationships)) {
    if (relationship.folderId && allFolderIds.has(relationship.folderId)) {
      if (work.relationships[relationship.id]) {
        run(deleteRelationshipsFromModel(work, [relationship.id]));
      }
    }
  }
  for (const folderId of Array.from(allFolderIds).reverse()) {
    if (work.folders[folderId]) {
      run([{ op: 'del', kind: 'folder', id: folderId }]);
    }
  }
  return primitives;
}

// ------------------------------------------------------------------ diagram objects (notes, groups)

/** Returns the given node ids plus all nested descendants (by parentId). */
export function collectNodeDescendants(nodes: Record<string, DiagramNode>, rootIds: string[]): Set<string> {
  const result = new Set<string>();
  const add = (id: string) => {
    if (result.has(id) || !nodes[id]) return;
    result.add(id);
    for (const node of Object.values(nodes)) {
      if (node.parentId === id) add(node.id);
    }
  };
  for (const id of rootIds) add(id);
  return result;
}

export interface CreateDiagramObjectResult {
  nodeId: string;
  primitives: Primitive[];
}

export function createNote(viewId: string, x: number, y: number): CreateDiagramObjectResult {
  const nodeId = uid();
  return {
    nodeId,
    primitives: [
      {
        op: 'set',
        kind: 'node',
        viewId,
        id: nodeId,
        data: {
          kind: 'note',
          text: 'Текст заметки',
          x: Math.round(x),
          y: Math.round(y),
          w: 180,
          h: 90,
        },
      },
    ],
  };
}

export function createGroup(viewId: string, x: number, y: number): CreateDiagramObjectResult {
  const nodeId = uid();
  return {
    nodeId,
    primitives: [
      {
        op: 'set',
        kind: 'node',
        viewId,
        id: nodeId,
        data: {
          kind: 'group',
          name: 'Группа',
          x: Math.round(x),
          y: Math.round(y),
          w: 420,
          h: 260,
        },
      },
    ],
  };
}

export function createSticky(viewId: string, x: number, y: number): CreateDiagramObjectResult {
  const nodeId = uid();
  return {
    nodeId,
    primitives: [
      {
        op: 'set',
        kind: 'node',
        viewId,
        id: nodeId,
        data: {
          kind: 'sticky',
          text: 'Текст стикера',
          x: Math.round(x),
          y: Math.round(y),
          w: 180,
          h: 100,
        },
      },
    ],
  };
}

export function createSketchActor(viewId: string, x: number, y: number): CreateDiagramObjectResult {
  const nodeId = uid();
  return {
    nodeId,
    primitives: [
      {
        op: 'set',
        kind: 'node',
        viewId,
        id: nodeId,
        data: {
          kind: 'sketchActor',
          name: 'Персонаж',
          x: Math.round(x),
          y: Math.round(y),
          w: 90,
          h: 120,
        },
      },
    ],
  };
}

export function createImageObject(
  viewId: string,
  imagePath: string,
  dataUrl: string,
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
): CreateDiagramObjectResult {
  const nodeId = uid();
  return {
    nodeId,
    primitives: [
      { op: 'set', kind: 'image', id: imagePath, data: { dataUrl, name } },
      {
        op: 'set',
        kind: 'node',
        viewId,
        id: nodeId,
        data: {
          kind: 'image',
          imagePath,
          x: Math.round(x),
          y: Math.round(y),
          w: Math.round(w),
          h: Math.round(h),
        },
      },
    ],
  };
}

function cloneWithoutId(value: { id?: string }): Record<string, unknown> {
  const copy = structuredClone(value) as unknown as Record<string, unknown>;
  delete copy.id;
  return copy;
}

export interface DuplicateNodesResult {
  nodeIds: string[];
  primitives: Primitive[];
}

/**
 * Duplicates selected diagram nodes (including children of groups/stickies), their model
 * elements, relationships and edges between copied nodes. Everything is returned as one batch.
 */
export function duplicateNodes(
  state: ModelState,
  viewId: string,
  selectedNodeIds: string[],
): DuplicateNodesResult | null {
  const view = state.views[viewId];
  if (!view) return null;
  const allNodes = view.nodes ?? {};
  const rootIds = selectedNodeIds.filter((id) => allNodes[id]);
  if (rootIds.length === 0) return null;

  const nodeIdsToCopy = new Set<string>();
  for (const rootId of rootIds) {
    for (const id of collectNodeDescendants(allNodes, [rootId])) nodeIdsToCopy.add(id);
  }

  const nodeMap = new Map<string, string>();
  for (const id of nodeIdsToCopy) nodeMap.set(id, uid());

  const elementMap = new Map<string, string>();
  for (const nodeId of nodeIdsToCopy) {
    const node = allNodes[nodeId];
    if ((node.kind ?? 'element') === 'element' && node.elementId && state.elements[node.elementId]) {
      if (!elementMap.has(node.elementId)) elementMap.set(node.elementId, uid());
    }
  }

  const copiedEdges: string[] = [];
  for (const edge of Object.values(view.edges ?? {})) {
    if (
      edge.sourceNodeId &&
      edge.targetNodeId &&
      nodeIdsToCopy.has(edge.sourceNodeId) &&
      nodeIdsToCopy.has(edge.targetNodeId)
    ) {
      copiedEdges.push(edge.id);
    }
  }

  const relationshipMap = new Map<string, string>();
  for (const edgeId of copiedEdges) {
    const edge = view.edges![edgeId];
    if (!edge.sourceNodeId || !edge.targetNodeId) continue;
    if (!edge.relationshipId || !state.relationships[edge.relationshipId]) continue;
    if (relationshipMap.has(edge.relationshipId)) continue;
    const sourceElement = allNodes[edge.sourceNodeId]?.elementId;
    const targetElement = allNodes[edge.targetNodeId]?.elementId;
    if (
      sourceElement &&
      targetElement &&
      elementMap.has(sourceElement) &&
      elementMap.has(targetElement)
    ) {
      relationshipMap.set(edge.relationshipId, uid());
    }
  }

  const primitives: Primitive[] = [];

  for (const [oldElementId, newElementId] of elementMap) {
    const element = state.elements[oldElementId];
    const data = cloneWithoutId(element);
    data.name = `${element.name} (копия)`;
    primitives.push({ op: 'set', kind: 'element', id: newElementId, data });
  }

  for (const [oldNodeId, newNodeId] of nodeMap) {
    const node = allNodes[oldNodeId];
    const data = cloneWithoutId(node);
    data.x = node.x + 30;
    data.y = node.y + 30;
    if (node.parentId && nodeMap.has(node.parentId)) {
      data.parentId = nodeMap.get(node.parentId);
    }
    if ((node.kind ?? 'element') === 'element' && node.elementId && elementMap.has(node.elementId)) {
      data.elementId = elementMap.get(node.elementId);
    }
    primitives.push({ op: 'set', kind: 'node', viewId, id: newNodeId, data });
  }

  for (const [oldRelationshipId, newRelationshipId] of relationshipMap) {
    const relationship = state.relationships[oldRelationshipId];
    const data = cloneWithoutId(relationship);
    data.sourceId = elementMap.get(relationship.sourceId) ?? relationship.sourceId;
    data.targetId = elementMap.get(relationship.targetId) ?? relationship.targetId;
    primitives.push({ op: 'set', kind: 'relationship', id: newRelationshipId, data });
  }

  for (const edgeId of copiedEdges) {
    const edge = view.edges![edgeId];
    if (!edge.sourceNodeId || !edge.targetNodeId) continue;
    if (edge.relationshipId && !relationshipMap.has(edge.relationshipId)) continue;
    const data = cloneWithoutId(edge);
    data.sourceNodeId = nodeMap.get(edge.sourceNodeId);
    data.targetNodeId = nodeMap.get(edge.targetNodeId);
    if (edge.relationshipId) {
      data.relationshipId = relationshipMap.get(edge.relationshipId);
    } else {
      delete data.relationshipId;
    }
    if (edge.bendpoints) {
      data.bendpoints = edge.bendpoints.map((point) => ({ x: point.x + 30, y: point.y + 30 }));
    }
    delete data.archiBendpoints;
    primitives.push({ op: 'set', kind: 'edge', viewId, id: uid(), data });
  }

  return {
    nodeIds: rootIds.map((id) => nodeMap.get(id)!).filter(Boolean),
    primitives,
  };
}
