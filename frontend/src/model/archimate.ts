export type LayerId =
  | 'strategy'
  | 'business'
  | 'application'
  | 'technology'
  | 'physical'
  | 'motivation'
  | 'implementation'
  | 'composite'
  | 'other';

export type IconKind =
  | 'person'
  | 'box'
  | 'component'
  | 'process'
  | 'service'
  | 'event'
  | 'node'
  | 'database'
  | 'hexagon'
  | 'work'
  | 'group'
  | 'interface'
  | 'artifact'
  | 'location'
  | 'network';

export interface LayerDef {
  id: LayerId;
  label: string;
  fill: string;
  stroke: string;
  text: string;
}

export const LAYERS: LayerDef[] = [
  { id: 'strategy', label: 'Стратегия', fill: '#F8E3F0', stroke: '#B4548C', text: '#5f2b45' },
  { id: 'business', label: 'Бизнес', fill: '#FFF3C4', stroke: '#B59B4B', text: '#5a4b1a' },
  { id: 'application', label: 'Приложения', fill: '#DCE9F7', stroke: '#4A7EBB', text: '#1f3d5c' },
  { id: 'technology', label: 'Технологии', fill: '#D5E8D4', stroke: '#6AA84F', text: '#264a1f' },
  { id: 'physical', label: 'Физический', fill: '#D5E8D4', stroke: '#6AA84F', text: '#264a1f' },
  { id: 'motivation', label: 'Мотивация', fill: '#E8D5F5', stroke: '#8E63B5', text: '#3f2a56' },
  { id: 'implementation', label: 'Внедрение и миграция', fill: '#F6D7C9', stroke: '#C27B66', text: '#5a3227' },
  { id: 'composite', label: 'Композитные', fill: '#E6E6E6', stroke: '#8A8A8A', text: '#333333' },
  { id: 'other', label: 'Прочие', fill: '#FFFFFF', stroke: '#999999', text: '#333333' },
];

export const LAYER_BY_ID: Record<LayerId, LayerDef> = Object.fromEntries(
  LAYERS.map((l) => [l.id, l]),
) as Record<LayerId, LayerDef>;

export interface ElementTypeDef {
  id: string;
  label: string;
  layer: LayerId;
  icon: IconKind;
}

export const ELEMENT_TYPES: ElementTypeDef[] = [
  // Strategy
  { id: 'resource', label: 'Ресурс', layer: 'strategy', icon: 'hexagon' },
  { id: 'capability', label: 'Способность', layer: 'strategy', icon: 'hexagon' },
  { id: 'valueStream', label: 'Поток ценности', layer: 'strategy', icon: 'work' },
  { id: 'courseOfAction', label: 'Курс действий', layer: 'strategy', icon: 'service' },
  // Business
  { id: 'businessActor', label: 'Бизнес-актор', layer: 'business', icon: 'person' },
  { id: 'businessRole', label: 'Бизнес-роль', layer: 'business', icon: 'person' },
  { id: 'businessCollaboration', label: 'Бизнес-коллаборация', layer: 'business', icon: 'group' },
  { id: 'businessInterface', label: 'Бизнес-интерфейс', layer: 'business', icon: 'interface' },
  { id: 'businessProcess', label: 'Бизнес-процесс', layer: 'business', icon: 'process' },
  { id: 'businessFunction', label: 'Бизнес-функция', layer: 'business', icon: 'process' },
  { id: 'businessInteraction', label: 'Бизнес-взаимодействие', layer: 'business', icon: 'process' },
  { id: 'businessEvent', label: 'Бизнес-событие', layer: 'business', icon: 'event' },
  { id: 'businessService', label: 'Бизнес-сервис', layer: 'business', icon: 'service' },
  { id: 'businessObject', label: 'Бизнес-объект', layer: 'business', icon: 'box' },
  { id: 'contract', label: 'Контракт', layer: 'business', icon: 'box' },
  { id: 'representation', label: 'Представление', layer: 'business', icon: 'box' },
  { id: 'product', label: 'Продукт', layer: 'business', icon: 'box' },
  // Application
  { id: 'applicationComponent', label: 'Компонент приложения', layer: 'application', icon: 'component' },
  { id: 'applicationCollaboration', label: 'Коллаборация приложений', layer: 'application', icon: 'group' },
  { id: 'applicationInterface', label: 'Интерфейс приложения', layer: 'application', icon: 'interface' },
  { id: 'applicationFunction', label: 'Функция приложения', layer: 'application', icon: 'process' },
  { id: 'applicationInteraction', label: 'Взаимодействие приложений', layer: 'application', icon: 'process' },
  { id: 'applicationProcess', label: 'Процесс приложения', layer: 'application', icon: 'process' },
  { id: 'applicationEvent', label: 'Событие приложения', layer: 'application', icon: 'event' },
  { id: 'applicationService', label: 'Сервис приложения', layer: 'application', icon: 'service' },
  { id: 'dataObject', label: 'Объект данных', layer: 'application', icon: 'box' },
  // Technology
  { id: 'node', label: 'Узел', layer: 'technology', icon: 'node' },
  { id: 'device', label: 'Устройство', layer: 'technology', icon: 'node' },
  { id: 'systemSoftware', label: 'Системное ПО', layer: 'technology', icon: 'component' },
  { id: 'technologyCollaboration', label: 'Коллаборация технологий', layer: 'technology', icon: 'group' },
  { id: 'technologyInterface', label: 'Интерфейс технологий', layer: 'technology', icon: 'interface' },
  { id: 'technologyFunction', label: 'Функция технологий', layer: 'technology', icon: 'process' },
  { id: 'technologyProcess', label: 'Процесс технологий', layer: 'technology', icon: 'process' },
  { id: 'technologyInteraction', label: 'Взаимодействие технологий', layer: 'technology', icon: 'process' },
  { id: 'technologyEvent', label: 'Событие технологий', layer: 'technology', icon: 'event' },
  { id: 'technologyService', label: 'Сервис технологий', layer: 'technology', icon: 'service' },
  { id: 'artifact', label: 'Артефакт', layer: 'technology', icon: 'artifact' },
  { id: 'network', label: 'Сеть', layer: 'technology', icon: 'network' },
  { id: 'path', label: 'Путь', layer: 'technology', icon: 'network' },
  // Physical
  { id: 'equipment', label: 'Оборудование', layer: 'physical', icon: 'node' },
  { id: 'facility', label: 'Сооружение', layer: 'physical', icon: 'location' },
  { id: 'distributionNetwork', label: 'Сеть распределения', layer: 'physical', icon: 'network' },
  { id: 'material', label: 'Материал', layer: 'physical', icon: 'box' },
  // Motivation
  { id: 'stakeholder', label: 'Стейкхолдер', layer: 'motivation', icon: 'person' },
  { id: 'driver', label: 'Драйвер', layer: 'motivation', icon: 'hexagon' },
  { id: 'assessment', label: 'Оценка', layer: 'motivation', icon: 'hexagon' },
  { id: 'goal', label: 'Цель', layer: 'motivation', icon: 'hexagon' },
  { id: 'outcome', label: 'Результат', layer: 'motivation', icon: 'hexagon' },
  { id: 'principle', label: 'Принцип', layer: 'motivation', icon: 'hexagon' },
  { id: 'requirement', label: 'Требование', layer: 'motivation', icon: 'hexagon' },
  { id: 'constraint', label: 'Ограничение', layer: 'motivation', icon: 'hexagon' },
  { id: 'meaning', label: 'Смысл', layer: 'motivation', icon: 'hexagon' },
  { id: 'value', label: 'Ценность', layer: 'motivation', icon: 'hexagon' },
  // Implementation & migration
  { id: 'workPackage', label: 'Рабочий пакет', layer: 'implementation', icon: 'work' },
  { id: 'deliverable', label: 'Результат работы', layer: 'implementation', icon: 'box' },
  { id: 'implementationEvent', label: 'Событие внедрения', layer: 'implementation', icon: 'event' },
  { id: 'plateau', label: 'Плато', layer: 'implementation', icon: 'work' },
  { id: 'gap', label: 'Разрыв', layer: 'implementation', icon: 'work' },
  // Composite
  { id: 'grouping', label: 'Группировка', layer: 'composite', icon: 'group' },
  { id: 'location', label: 'Локация', layer: 'composite', icon: 'location' },
  { id: 'junction', label: 'Узел-соединение', layer: 'composite', icon: 'hexagon' },
];

export const ELEMENT_TYPE_BY_ID: Record<string, ElementTypeDef> = Object.fromEntries(
  ELEMENT_TYPES.map((t) => [t.id, t]),
);

export function elementTypeDef(type: string | undefined): ElementTypeDef {
  return ELEMENT_TYPE_BY_ID[type ?? ''] ?? { id: type ?? 'element', label: type ?? 'Элемент', layer: 'other', icon: 'box' };
}

export function elementLayer(type: string | undefined): LayerDef {
  return LAYER_BY_ID[elementTypeDef(type).layer];
}

/** Archi default folder type (FolderType) for an element type. */
export function folderTypeForElement(type: string | undefined): string {
  const value = elementTypeDef(type).id;
  if (value.startsWith('business')) return 'business';
  if (value.startsWith('application') || value === 'dataObject') return 'application';
  if (
    value.startsWith('technology') ||
    ['node', 'device', 'systemSoftware', 'artifact', 'network', 'path', 'equipment', 'facility', 'distributionNetwork', 'material'].includes(value)
  ) {
    return 'technology';
  }
  if (['resource', 'capability', 'valueStream', 'courseOfAction'].includes(value)) return 'strategy';
  if (
    ['stakeholder', 'driver', 'assessment', 'goal', 'outcome', 'principle', 'requirement', 'constraint', 'meaning', 'value'].includes(value)
  ) {
    return 'motivation';
  }
  if (['workPackage', 'deliverable', 'implementationEvent', 'plateau', 'gap'].includes(value)) {
    return 'implementation_migration';
  }
  return 'other';
}

export type MarkerKind = 'none' | 'arrow' | 'open' | 'triangle' | 'diamond-hollow' | 'diamond-filled';

export interface RelationshipTypeDef {
  id: string;
  label: string;
  dashed: boolean;
  endMarker: MarkerKind;
  startMarker: MarkerKind;
}

export const RELATIONSHIP_TYPES: RelationshipTypeDef[] = [
  { id: 'association', label: 'Ассоциация', dashed: false, endMarker: 'none', startMarker: 'none' },
  { id: 'realization', label: 'Реализация', dashed: true, endMarker: 'triangle', startMarker: 'none' },
  { id: 'serving', label: 'Обслуживание', dashed: true, endMarker: 'open', startMarker: 'none' },
  { id: 'access', label: 'Доступ', dashed: true, endMarker: 'open', startMarker: 'none' },
  { id: 'influence', label: 'Влияние', dashed: true, endMarker: 'open', startMarker: 'none' },
  { id: 'triggering', label: 'Триггер', dashed: false, endMarker: 'arrow', startMarker: 'none' },
  { id: 'flow', label: 'Поток', dashed: true, endMarker: 'arrow', startMarker: 'none' },
  { id: 'specialization', label: 'Специализация', dashed: false, endMarker: 'triangle', startMarker: 'none' },
  { id: 'aggregation', label: 'Агрегация', dashed: false, endMarker: 'none', startMarker: 'diamond-hollow' },
  { id: 'composition', label: 'Композиция', dashed: false, endMarker: 'none', startMarker: 'diamond-filled' },
  { id: 'assignment', label: 'Назначение', dashed: false, endMarker: 'arrow', startMarker: 'none' },
];

export const RELATIONSHIP_TYPE_BY_ID: Record<string, RelationshipTypeDef> = Object.fromEntries(
  RELATIONSHIP_TYPES.map((t) => [t.id, t]),
);

export function relationshipTypeDef(type: string | undefined): RelationshipTypeDef {
  return (
    RELATIONSHIP_TYPE_BY_ID[type ?? ''] ?? {
      id: type ?? 'association',
      label: type ?? 'Связь',
      dashed: false,
      endMarker: 'none',
      startMarker: 'none',
    }
  );
}

export const DEFAULT_NODE_WIDTH = 160;
export const DEFAULT_NODE_HEIGHT = 76;
