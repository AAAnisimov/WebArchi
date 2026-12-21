import { elementTypeDef, relationshipTypeDef } from './archimate';
import type { ModelState } from './state';
import { getValidRelationshipIds } from './validation';
import { getViewpoint, isConceptAllowedByViewpoint } from './viewpoints';

export interface ValidationIssue {
  id: string;
  severity: 'error' | 'warning';
  code:
    | 'empty-name'
    | 'missing-endpoint'
    | 'invalid-relationship'
    | 'missing-element'
    | 'missing-reference'
    | 'missing-relationship'
    | 'orphan-edge'
    | 'viewpoint'
    | 'missing-image';
  message: string;
  viewId?: string;
  nodeId?: string;
  elementId?: string;
  relationshipId?: string;
}

/**
 * Client-side model validation similar to Archi's model checker:
 * relationship matrix, viewpoints, dangling diagram objects and empty names.
 */
export function validateModel(model: ModelState): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  for (const element of Object.values(model.elements)) {
    if (!element.name || !element.name.trim()) {
      issues.push({
        id: `empty-name-${element.id}`,
        severity: 'warning',
        code: 'empty-name',
        message: `Элемент (${elementTypeDef(element.type).label}) без названия`,
        elementId: element.id,
      });
    }
  }

  for (const relationship of Object.values(model.relationships)) {
    const source = model.elements[relationship.sourceId];
    const target = model.elements[relationship.targetId];
    if (!source || !target) {
      issues.push({
        id: `endpoint-${relationship.id}`,
        severity: 'error',
        code: 'missing-endpoint',
        message: `Связь «${relationship.name || relationshipTypeDef(relationship.type).label}» ссылается на удалённый элемент`,
        relationshipId: relationship.id,
      });
      continue;
    }
    const allowed = getValidRelationshipIds(source.type, target.type);
    if (allowed !== null && !allowed.includes(relationship.type)) {
      issues.push({
        id: `rel-type-${relationship.id}`,
        severity: 'error',
        code: 'invalid-relationship',
        message: `Недопустимый тип связи «${relationshipTypeDef(relationship.type).label}» между «${source.name}» и «${target.name}»`,
        relationshipId: relationship.id,
      });
    }
  }

  for (const view of Object.values(model.views)) {
    const viewpointName = view.viewpoint ? (getViewpoint(view.viewpoint)?.name ?? view.viewpoint) : '';
    const nodes = view.nodes ?? {};
    for (const node of Object.values(nodes)) {
      const kind = node.kind ?? 'element';
      if (kind === 'element') {
        const element = node.elementId ? model.elements[node.elementId] : undefined;
        if (!element) {
          issues.push({
            id: `node-element-${view.id}-${node.id}`,
            severity: 'error',
            code: 'missing-element',
            message: `Объект на диаграмме «${view.name}» ссылается на удалённый элемент`,
            viewId: view.id,
            nodeId: node.id,
          });
        } else if (view.viewpoint && !isConceptAllowedByViewpoint(view.viewpoint, element.type)) {
          issues.push({
            id: `node-viewpoint-${view.id}-${node.id}`,
            severity: 'warning',
            code: 'viewpoint',
            message: `Элемент «${element.name}» (${elementTypeDef(element.type).label}) не входит в точку зрения «${viewpointName}» диаграммы «${view.name}»`,
            viewId: view.id,
            nodeId: node.id,
            elementId: element.id,
          });
        }
      } else if (kind === 'image') {
        if (!node.imagePath || !model.images?.[node.imagePath]) {
          issues.push({
            id: `node-image-${view.id}-${node.id}`,
            severity: 'warning',
            code: 'missing-image',
            message: `Изображение на диаграмме «${view.name}» недоступно (данные изображения не найдены)`,
            viewId: view.id,
            nodeId: node.id,
          });
        }
      } else if (kind === 'reference') {
        if (!node.referencedViewId || !model.views[node.referencedViewId]) {
          issues.push({
            id: `node-reference-${view.id}-${node.id}`,
            severity: 'warning',
            code: 'missing-reference',
            message: `Ссылка на диаграмму на диаграмме «${view.name}» указывает на отсутствующую диаграмму`,
            viewId: view.id,
            nodeId: node.id,
          });
        }
      }
    }
    for (const edge of Object.values(view.edges ?? {})) {
      const sourceDetached = !edge.sourceNodeId && edge.sourcePoint;
      const targetDetached = !edge.targetNodeId && edge.targetPoint;
      const missingSource = !sourceDetached && (!edge.sourceNodeId || !nodes[edge.sourceNodeId]);
      const missingTarget = !targetDetached && (!edge.targetNodeId || !nodes[edge.targetNodeId]);
      if (missingSource || missingTarget) {
        issues.push({
          id: `edge-nodes-${view.id}-${edge.id}`,
          severity: 'error',
          code: 'orphan-edge',
          message: `Связь на диаграмме «${view.name}» не имеет объекта-источника или объекта-цели`,
          viewId: view.id,
          relationshipId: edge.relationshipId,
        });
      }
      if (edge.relationshipId && !model.relationships[edge.relationshipId]) {
        issues.push({
          id: `edge-rel-${view.id}-${edge.id}`,
          severity: 'warning',
          code: 'missing-relationship',
          message: `Связь на диаграмме «${view.name}» ссылается на отсутствующую связь модели`,
          viewId: view.id,
          relationshipId: edge.relationshipId,
        });
      }
    }
  }

  return issues.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1;
    return a.message.localeCompare(b.message, 'ru');
  });
}
