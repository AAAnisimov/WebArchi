import { relationshipTypeDef } from './archimate';
import type { ArchiElement, ArchiRelationship, C4ElementType, DiagramNode } from './state';

export interface C4ElementTypeDef {
  id: C4ElementType;
  label: string;
  fill: string;
  stroke: string;
  text: string;
  rx: number;
}

/** Core C4 abstractions used by the C4 representation of an ArchiMate model. */
export const C4_ELEMENT_TYPES: C4ElementTypeDef[] = [
  {
    id: 'person',
    label: 'Person',
    fill: '#08427B',
    stroke: '#052E56',
    text: '#FFFFFF',
    rx: 10,
  },
  {
    id: 'softwareSystem',
    label: 'Software System',
    fill: '#1168BD',
    stroke: '#0B4F8A',
    text: '#FFFFFF',
    rx: 8,
  },
  {
    id: 'container',
    label: 'Container',
    fill: '#438DD5',
    stroke: '#2E6DA4',
    text: '#FFFFFF',
    rx: 8,
  },
  {
    id: 'component',
    label: 'Component',
    fill: '#85BBF0',
    stroke: '#5D8FBD',
    text: '#0F2740',
    rx: 8,
  },
];

export const C4_ELEMENT_TYPE_BY_ID: Record<C4ElementType, C4ElementTypeDef> = Object.fromEntries(
  C4_ELEMENT_TYPES.map((type) => [type.id, type]),
) as Record<C4ElementType, C4ElementTypeDef>;

export function c4TypeDef(type: C4ElementType | undefined): C4ElementTypeDef {
  return (type && C4_ELEMENT_TYPE_BY_ID[type]) || C4_ELEMENT_TYPE_BY_ID.component;
}

/**
 * Deterministic default mapping from ArchiMate element types to C4 abstractions.
 * The mapping is deliberately a profile: it can be overridden per node in a C4 view.
 */
const C4_TYPE_BY_ARCHI_TYPE: Record<string, C4ElementType> = {
  // People / actors
  businessActor: 'person',
  businessRole: 'person',
  stakeholder: 'person',

  // High-level business / strategy / motivation / implementation objects
  businessCollaboration: 'softwareSystem',
  businessProcess: 'softwareSystem',
  businessFunction: 'softwareSystem',
  businessInteraction: 'softwareSystem',
  businessEvent: 'softwareSystem',
  businessService: 'softwareSystem',
  businessObject: 'softwareSystem',
  contract: 'softwareSystem',
  representation: 'softwareSystem',
  product: 'softwareSystem',
  resource: 'softwareSystem',
  capability: 'softwareSystem',
  valueStream: 'softwareSystem',
  courseOfAction: 'softwareSystem',
  driver: 'softwareSystem',
  assessment: 'softwareSystem',
  goal: 'softwareSystem',
  outcome: 'softwareSystem',
  principle: 'softwareSystem',
  requirement: 'softwareSystem',
  constraint: 'softwareSystem',
  meaning: 'softwareSystem',
  value: 'softwareSystem',
  workPackage: 'softwareSystem',
  deliverable: 'softwareSystem',
  implementationEvent: 'softwareSystem',
  plateau: 'softwareSystem',
  gap: 'softwareSystem',
  grouping: 'softwareSystem',

  // Deployable / structural application and technology objects
  applicationComponent: 'container',
  applicationCollaboration: 'container',
  node: 'container',
  device: 'container',
  systemSoftware: 'container',
  artifact: 'container',
  technologyCollaboration: 'container',
  network: 'container',
  path: 'container',
  equipment: 'container',
  facility: 'container',
  distributionNetwork: 'container',
  material: 'container',
  location: 'container',

  // Behavioural / service / interface / data components
  applicationService: 'component',
  applicationFunction: 'component',
  applicationInteraction: 'component',
  applicationProcess: 'component',
  applicationEvent: 'component',
  applicationInterface: 'component',
  dataObject: 'component',
  technologyService: 'component',
  technologyFunction: 'component',
  technologyInteraction: 'component',
  technologyProcess: 'component',
  technologyEvent: 'component',
  technologyInterface: 'component',
  junction: 'component',
};

export function deriveC4Type(archiType: string | undefined): C4ElementType {
  return C4_TYPE_BY_ARCHI_TYPE[archiType ?? ''] ?? 'component';
}

export function effectiveC4Type(
  node: Pick<DiagramNode, 'c4Type'> | undefined,
  element: ArchiElement | undefined,
): C4ElementType {
  if (node?.c4Type && C4_ELEMENT_TYPE_BY_ID[node.c4Type]) return node.c4Type;
  return deriveC4Type(element?.type);
}

/** Reads an optional technology hint from an element's "technology"/"технология" property. */
export function deriveC4Technology(element: ArchiElement | undefined): string | undefined {
  const property = element?.properties?.find((item) =>
    /^(technology|технология)$/i.test(item.key.trim()),
  );
  const value = property?.value?.trim();
  return value || undefined;
}

export function effectiveC4Technology(
  node: Pick<DiagramNode, 'c4Technology'> | undefined,
  element: ArchiElement | undefined,
): string | undefined {
  if (node?.c4Technology !== undefined) return node.c4Technology.trim() || undefined;
  return deriveC4Technology(element);
}

export function c4Header(label: string, technology?: string): string {
  return technology ? `[${label}: ${technology}]` : `[${label}]`;
}

/** Label for a C4 connection: relationship name, or its ArchiMate type label as a fallback. */
export function c4RelationshipLabel(relationship: ArchiRelationship | undefined): string {
  const name = relationship?.name?.trim();
  if (name) return name;
  return relationship ? relationshipTypeDef(relationship.type).label : 'Связь';
}
