import matrix from './relationshipsMatrix.json';

/**
 * ArchiMate relationship matrix derived from Archi 5.0.2
 * (com.archimatetool.model/model/relationships.xml + relationships-keys.xml).
 * Values are key letters: a=access, c=composition, f=flow, g=aggregation, i=assignment,
 * n=influence, o=association, r=realization, s=specialization, t=triggering, v=serving.
 */
const CHAR_TO_RELATIONSHIP: Record<string, string> = {
  a: 'access',
  c: 'composition',
  f: 'flow',
  g: 'aggregation',
  i: 'assignment',
  n: 'influence',
  o: 'association',
  r: 'realization',
  s: 'specialization',
  t: 'triggering',
  v: 'serving',
};

const MATRIX = matrix as Record<string, Record<string, string>>;

/**
 * Returns the list of relationship types allowed by the ArchiMate matrix for the given
 * source and target element types. Returns null when the pair is unknown (e.g. custom
 * element types), meaning "no restriction".
 */
export function getValidRelationshipIds(
  sourceType: string | undefined,
  targetType: string | undefined,
): string[] | null {
  if (!sourceType || !targetType) return null;
  const row = MATRIX[sourceType];
  if (!row) return null;
  const encoded = row[targetType];
  if (encoded === undefined) return null;
  const result: string[] = [];
  for (const ch of encoded) {
    const relationship = CHAR_TO_RELATIONSHIP[ch];
    if (relationship) result.push(relationship);
  }
  return result;
}

export function isValidRelationship(
  sourceType: string | undefined,
  targetType: string | undefined,
  relationshipType: string,
): boolean {
  const valid = getValidRelationshipIds(sourceType, targetType);
  if (valid === null) return true;
  return valid.includes(relationshipType);
}

/** Relationship types that are not directed in the ArchiMate notation. */
export const UNDIRECTED_RELATIONSHIP_TYPES = new Set(['association']);

export function isUndirectedRelationshipType(relationshipType: string): boolean {
  return UNDIRECTED_RELATIONSHIP_TYPES.has(relationshipType);
}

/**
 * Relationship types available for a pair of elements in either direction.
 * Used by the relationship picker so a directed type can be chosen even when
 * the drag started from what is semantically the target.
 */
export function getSelectableRelationshipIds(
  sourceType: string | undefined,
  targetType: string | undefined,
): string[] | null {
  const forward = getValidRelationshipIds(sourceType, targetType);
  const reverse = getValidRelationshipIds(targetType, sourceType);
  if (forward === null || reverse === null) return null;
  return Array.from(new Set([...forward, ...reverse]));
}

export type RelationshipOrientation = 'forward' | 'reverse';

/**
 * Resolves the semantic direction of a relationship between two element types
 * according to the ArchiMate matrix. Returns null when the relationship is not
 * allowed in either direction.
 */
export function relationshipOrientation(
  sourceType: string | undefined,
  targetType: string | undefined,
  relationshipType: string,
): RelationshipOrientation | null {
  const forward = getValidRelationshipIds(sourceType, targetType);
  const reverse = getValidRelationshipIds(targetType, sourceType);
  if (forward === null || reverse === null) {
    if (isValidRelationship(sourceType, targetType, relationshipType)) return 'forward';
    if (isValidRelationship(targetType, sourceType, relationshipType)) return 'reverse';
    return null;
  }
  if (forward.includes(relationshipType)) return 'forward';
  if (reverse.includes(relationshipType)) return 'reverse';
  return null;
}
