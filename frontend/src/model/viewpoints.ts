import raw from './viewpoints.json';

export interface ViewpointDef {
  id: string;
  name: string;
  concepts: string[];
  all: boolean;
}

export const VIEWPOINTS = raw as ViewpointDef[];
const BY_ID = new Map(VIEWPOINTS.map((viewpoint) => [viewpoint.id, viewpoint]));

export function getViewpoint(id?: string): ViewpointDef | undefined {
  return id ? BY_ID.get(id) : undefined;
}

/**
 * Matches Archi's ViewpointManager rules: an empty/unknown viewpoint allows everything;
 * Junction and Grouping are always allowed; a viewpoint with no concepts allows everything.
 */
export function isConceptAllowedByViewpoint(viewpointId: string | undefined, typeId: string): boolean {
  if (!viewpointId) return true;
  const viewpoint = getViewpoint(viewpointId);
  if (!viewpoint || viewpoint.all || viewpoint.concepts.length === 0) return true;
  return typeId === 'junction' || typeId === 'grouping' || viewpoint.concepts.includes(typeId);
}
