export interface ModelProperty {
  key: string;
  value: string;
}

export interface Folder {
  id: string;
  name: string;
  parentId?: string | null;
  /** Archi FolderType: strategy, business, application, technology, motivation, implementation_migration, other, relations, diagrams; absent for user folders. */
  type?: string;
}

export interface ArchiElement {
  id: string;
  type: string;
  name: string;
  folderId?: string;
  documentation?: string;
  properties?: ModelProperty[];
  /** Extra attributes imported from .archimate (e.g. Junction type, AccessRelationship accessType). */
  archiAttrs?: Record<string, string>;
}

export interface ArchiRelationship {
  id: string;
  type: string;
  name: string;
  folderId?: string;
  documentation?: string;
  sourceId: string;
  targetId: string;
  properties?: ModelProperty[];
  archiAttrs?: Record<string, string>;
}

export interface Point {
  x: number;
  y: number;
}

/** Raw Archi bendpoint segment (kept for .archimate round-tripping). */
export interface ArchiBendpoint {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

export type DiagramNodeKind = 'element' | 'note' | 'group' | 'reference' | 'sticky' | 'sketchActor' | 'image';

export type C4ElementType = 'person' | 'softwareSystem' | 'container' | 'component';

export type DiagramViewKind = 'diagram' | 'sketch' | 'c4';

/** Vertical alignment of a diagram object's label. */
export type VerticalTextAlignment = 'top' | 'middle' | 'bottom';

/**
 * Connection point on the perimeter of a diagram object.
 * Corner names (nw/ne/se/sw) and legacy side midpoints (n/e/s/w) are preserved
 * for backward compatibility; dense interior points use "side:index" (1..15).
 */
export type AnchorSide =
  | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw'
  | `${'n' | 'e' | 's' | 'w'}:${number}`;

export interface DiagramNode {
  id: string;
  /** Absent means "element" (backward compatible with earlier models). */
  kind?: DiagramNodeKind;
  elementId?: string;
  /** Group name. */
  name?: string;
  /** Note text. */
  text?: string;
  /** Target view id for diagram references. */
  referencedViewId?: string;
  /** Image path (images/...) for kind "image"; data lives in ModelState.images. */
  imagePath?: string;
  /** Parent group / container diagram object in Archi; coordinates stay absolute in the model. */
  parentId?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fillColor?: string;
  lineColor?: string;
  fontColor?: string;
  lineWidth?: number;
  alpha?: number;
  fontSize?: number;
  fontBold?: boolean;
  fontItalic?: boolean;
  fontFamily?: string;
  textAlignment?: number;
  verticalTextAlignment?: VerticalTextAlignment;
  /** C4 representation type for nodes in a C4 view. Absent means derive from the ArchiMate element type. */
  c4Type?: C4ElementType;
  /** Technology shown in the C4 representation (override for the element's "technology" property). */
  c4Technology?: string;
  archiAttrs?: Record<string, string>;
}

export interface DiagramEdge {
  id: string;
  relationshipId?: string;
  /** Absent when this end was detached from a diagram object. */
  sourceNodeId?: string;
  /** Absent when this end was detached from a diagram object. */
  targetNodeId?: string;
  /** Free world position of a detached source end. */
  sourcePoint?: Point;
  /** Free world position of a detached target end. */
  targetPoint?: Point;
  lineColor?: string;
  lineWidth?: number;
  fontColor?: string;
  fontSize?: number;
  fontBold?: boolean;
  fontItalic?: boolean;
  fontFamily?: string;
  textAlignment?: number;
  bendpoints?: Point[];
  /** Network anchor on the source object perimeter; absent means auto-selected toward the target. */
  sourceAnchor?: AnchorSide;
  /** Network anchor on the target object perimeter; absent means auto-selected toward the source. */
  targetAnchor?: AnchorSide;
  archiBendpoints?: ArchiBendpoint[];
  archiAttrs?: Record<string, string>;
}

export interface DiagramView {
  id: string;
  name: string;
  /** Absent means a standard ArchiMate diagram; "sketch" is an Archi Sketch view; "c4" is a C4 representation view. */
  kind?: DiagramViewKind;
  folderId?: string;
  documentation?: string;
  viewpoint?: string;
  properties?: ModelProperty[];
  archiAttrs?: Record<string, string>;
  nodes: Record<string, DiagramNode>;
  edges: Record<string, DiagramEdge>;
}

export interface ModelMeta {
  id?: string;
  name: string;
  version?: string;
  documentation?: string;
  properties?: ModelProperty[];
}

export interface ModelImage {
  id?: string;
  dataUrl: string;
  name?: string;
}

export interface ModelState {
  meta: ModelMeta;
  folders: Record<string, Folder>;
  elements: Record<string, ArchiElement>;
  relationships: Record<string, ArchiRelationship>;
  views: Record<string, DiagramView>;
  images?: Record<string, ModelImage>;
}

export function emptyModel(name = 'Новая модель'): ModelState {
  return {
    meta: { name, version: '1.0', documentation: '' },
    folders: {},
    elements: {},
    relationships: {},
    views: {},
  };
}

export function normalizeModel(raw: unknown, fallbackName = 'Модель'): ModelState {
  const model = (raw && typeof raw === 'object' ? raw : {}) as Partial<ModelState>;
  const rawMeta = (model.meta && typeof model.meta === 'object' ? model.meta : {}) as Partial<ModelMeta>;
  const images = model.images && typeof model.images === 'object' ? model.images : undefined;
  return {
    meta: {
      ...rawMeta,
      name: rawMeta.name ?? fallbackName,
      version: rawMeta.version ?? '1.0',
      documentation: rawMeta.documentation ?? '',
    },
    folders: model.folders && typeof model.folders === 'object' ? model.folders : {},
    elements: model.elements && typeof model.elements === 'object' ? model.elements : {},
    relationships: model.relationships && typeof model.relationships === 'object' ? model.relationships : {},
    views: model.views && typeof model.views === 'object' ? model.views : {},
    ...(images ? { images } : {}),
  };
}
