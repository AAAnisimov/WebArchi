import type { Rect } from './diagramGeometry';

export interface AlignmentGuide {
  orientation: 'vertical' | 'horizontal';
  position: number;
  start: number;
  end: number;
  kind: 'edge' | 'center';
}

export interface NodeAlignmentResult {
  dx: number;
  dy: number;
  guides: AlignmentGuide[];
}

interface RectLike {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Line {
  position: number;
  kind: 'edge' | 'center';
}

function rectLines(rect: RectLike, orientation: 'vertical' | 'horizontal'): Line[] {
  if (orientation === 'vertical') {
    return [
      { position: rect.x, kind: 'edge' },
      { position: rect.x + rect.w, kind: 'edge' },
      { position: rect.x + rect.w / 2, kind: 'center' },
    ];
  }
  return [
    { position: rect.y, kind: 'edge' },
    { position: rect.y + rect.h, kind: 'edge' },
    { position: rect.y + rect.h / 2, kind: 'center' },
  ];
}

function bestDelta(
  movingLines: Line[],
  targetLines: Line[],
  tolerance: number,
): number | null {
  let best: number | null = null;
  for (const moving of movingLines) {
    for (const target of targetLines) {
      const delta = target.position - moving.position;
      if (Math.abs(delta) > tolerance) continue;
      if (best === null || Math.abs(delta) < Math.abs(best) - 0.0001) {
        best = delta;
      }
    }
  }
  return best;
}

function collectGuides(
  orientation: 'vertical' | 'horizontal',
  movingRect: RectLike,
  stationaryRects: Rect[],
  margin: number,
): AlignmentGuide[] {
  const movingLines = rectLines(movingRect, orientation);
  const groups = new Map<number, { position: number; kind: 'edge' | 'center'; rects: Rect[] }>();
  for (const rect of stationaryRects) {
    for (const target of rectLines(rect, orientation)) {
      for (const moving of movingLines) {
        if (Math.abs(moving.position - target.position) > 0.01) continue;
        const key = Math.round(target.position * 1000) / 1000;
        const kind = moving.kind === 'center' || target.kind === 'center' ? 'center' : 'edge';
        const existing = groups.get(key);
        if (existing) {
          existing.rects.push(rect);
          if (kind === 'center') existing.kind = 'center';
        } else {
          groups.set(key, { position: target.position, kind, rects: [rect] });
        }
      }
    }
  }
  return Array.from(groups.values()).map((group) => {
    const xs = [
      movingRect.x,
      movingRect.x + movingRect.w,
      ...group.rects.flatMap((rect) => [rect.x, rect.x + rect.w]),
    ];
    const ys = [
      movingRect.y,
      movingRect.y + movingRect.h,
      ...group.rects.flatMap((rect) => [rect.y, rect.y + rect.h]),
    ];
    if (orientation === 'vertical') {
      return {
        orientation,
        position: group.position,
        start: Math.min(...ys) - margin,
        end: Math.max(...ys) + margin,
        kind: group.kind,
      };
    }
    return {
      orientation,
      position: group.position,
      start: Math.min(...xs) - margin,
      end: Math.max(...xs) + margin,
      kind: group.kind,
    };
  });
}

/**
 * Computes smart alignment guides and snapping for a node move.
 * rootNodes are the selected root figures; their bounding box is aligned by
 * left/center/right and top/center/bottom against stationary figures.
 */
export function computeNodeAlignment(
  rootNodes: RectLike[],
  stationaryRects: Rect[],
  rawDx: number,
  rawDy: number,
  tolerance: number,
  margin: number,
): NodeAlignmentResult {
  if (rootNodes.length === 0 || stationaryRects.length === 0) {
    return { dx: rawDx, dy: rawDy, guides: [] };
  }
  const minX = Math.min(...rootNodes.map((node) => node.x));
  const minY = Math.min(...rootNodes.map((node) => node.y));
  const maxX = Math.max(...rootNodes.map((node) => node.x + node.w));
  const maxY = Math.max(...rootNodes.map((node) => node.y + node.h));
  const rawRect: RectLike = {
    x: minX + rawDx,
    y: minY + rawDy,
    w: maxX - minX,
    h: maxY - minY,
  };
  const stationaryLines = {
    vertical: stationaryRects.flatMap((rect) => rectLines(rect, 'vertical')),
    horizontal: stationaryRects.flatMap((rect) => rectLines(rect, 'horizontal')),
  };
  const verticalDelta = bestDelta(
    rectLines(rawRect, 'vertical'),
    stationaryLines.vertical,
    tolerance,
  );
  const horizontalDelta = bestDelta(
    rectLines(rawRect, 'horizontal'),
    stationaryLines.horizontal,
    tolerance,
  );
  const dx = rawDx + (verticalDelta ?? 0);
  const dy = rawDy + (horizontalDelta ?? 0);
  const alignedRect: RectLike = {
    x: rawRect.x + (dx - rawDx),
    y: rawRect.y + (dy - rawDy),
    w: rawRect.w,
    h: rawRect.h,
  };
  return {
    dx,
    dy,
    guides: [
      ...collectGuides('vertical', alignedRect, stationaryRects, margin),
      ...collectGuides('horizontal', alignedRect, stationaryRects, margin),
    ],
  };
}
