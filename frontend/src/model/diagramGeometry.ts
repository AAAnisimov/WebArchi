import type { AnchorSide, DiagramEdge, Point } from './state';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function boundaryPoint(cx: number, cy: number, hw: number, hh: number, tx: number, ty: number): Point {
  const dx = tx - cx;
  const dy = ty - cy;
  if (Math.abs(dx) < 0.0001 && Math.abs(dy) < 0.0001) {
    return { x: cx, y: cy };
  }
  const sx = Math.abs(dx) < 0.0001 ? Number.POSITIVE_INFINITY : hw / Math.abs(dx);
  const sy = Math.abs(dy) < 0.0001 ? Number.POSITIVE_INFINITY : hh / Math.abs(dy);
  const scale = Math.min(sx, sy);
  return { x: round2(cx + dx * scale), y: round2(cy + dy * scale) };
}

export const ANCHOR_SEGMENTS_PER_SIDE = 16; // 2 → 4 → 8 → 16 segments via repeated halving
const ANCHOR_SIDE_MIDPOINT = ANCHOR_SEGMENTS_PER_SIDE / 2;

type Side = 'n' | 'e' | 's' | 'w';
const SIDES: Side[] = ['n', 'e', 's', 'w'];

function sideAnchorId(side: Side, index: number): AnchorSide {
  return index === ANCHOR_SIDE_MIDPOINT ? side : `${side}:${index}`;
}

/**
 * 4 corners + 15 interior points on each side = 64 unique connection points.
 * Each side has 17 positions including its two corners (≈5.7× the previous 3).
 */
export const ANCHOR_SIDES: AnchorSide[] = [
  'nw',
  'ne',
  'se',
  'sw',
  ...SIDES.flatMap((side) =>
    Array.from({ length: ANCHOR_SEGMENTS_PER_SIDE - 1 }, (_, i) => sideAnchorId(side, i + 1)),
  ),
];
const ANCHOR_SET = new Set<string>(ANCHOR_SIDES);

export function isAnchorSide(value: unknown): value is AnchorSide {
  return typeof value === 'string' && ANCHOR_SET.has(value);
}

/** Returns a perimeter connection point of a rectangle. */
export function anchorPoint(rect: Rect, anchor: AnchorSide): Point {
  const { x, y, w, h } = rect;
  switch (anchor) {
    case 'n':
      return { x: round2(x + w / 2), y: round2(y) };
    case 'ne':
      return { x: round2(x + w), y: round2(y) };
    case 'e':
      return { x: round2(x + w), y: round2(y + h / 2) };
    case 'se':
      return { x: round2(x + w), y: round2(y + h) };
    case 's':
      return { x: round2(x + w / 2), y: round2(y + h) };
    case 'sw':
      return { x: round2(x), y: round2(y + h) };
    case 'w':
      return { x: round2(x), y: round2(y + h / 2) };
    case 'nw':
      return { x: round2(x), y: round2(y) };
  }
  const match = /^([nesw]):(\d+)$/.exec(anchor);
  if (match) {
    const side = match[1] as Side;
    const index = Math.max(1, Math.min(ANCHOR_SEGMENTS_PER_SIDE - 1, Number(match[2])));
    const t = index / ANCHOR_SEGMENTS_PER_SIDE;
    switch (side) {
      case 'n':
        return { x: round2(x + w * t), y: round2(y) };
      case 'e':
        return { x: round2(x + w), y: round2(y + h * t) };
      case 's':
        return { x: round2(x + w * t), y: round2(y + h) };
      case 'w':
        return { x: round2(x), y: round2(y + h * t) };
    }
  }
  return { x: round2(x + w / 2), y: round2(y) };
}

/**
 * Chooses the perimeter anchor closest to the exact point where the ray from the
 * rectangle center toward {@code toward} intersects the perimeter.
 */
export function pickAnchor(rect: Rect, toward: Point): AnchorSide {
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  if (Math.abs(toward.x - cx) < 0.0001 && Math.abs(toward.y - cy) < 0.0001) {
    return 'e';
  }
  const boundary = boundaryPoint(cx, cy, rect.w / 2, rect.h / 2, toward.x, toward.y);
  let best: AnchorSide = 'e';
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const anchor of ANCHOR_SIDES) {
    const point = anchorPoint(rect, anchor);
    const distance = Math.hypot(point.x - boundary.x, point.y - boundary.y);
    if (distance < bestDistance) {
      best = anchor;
      bestDistance = distance;
    }
  }
  return best;
}

/** Returns the nearest perimeter anchor if it is within maxDistance of the point. */
export function nearestAnchor(rect: Rect, point: Point, maxDistance = Number.POSITIVE_INFINITY): AnchorSide | null {
  let best: AnchorSide | null = null;
  let bestDistance = maxDistance;
  for (const anchor of ANCHOR_SIDES) {
    const p = anchorPoint(rect, anchor);
    const distance = Math.hypot(p.x - point.x, p.y - point.y);
    if (distance <= bestDistance) {
      best = anchor;
      bestDistance = distance;
    }
  }
  return best;
}

export function edgePoints(edge: DiagramEdge, source?: Rect, target?: Rect): Point[] {
  const bendpoints = edge.bendpoints ?? [];
  const sourceFree = edge.sourcePoint
    ? { x: round2(edge.sourcePoint.x), y: round2(edge.sourcePoint.y) }
    : null;
  const targetFree = edge.targetPoint
    ? { x: round2(edge.targetPoint.x), y: round2(edge.targetPoint.y) }
    : null;
  const sCenter = source ? { x: source.x + source.w / 2, y: source.y + source.h / 2 } : null;
  const tCenter = target ? { x: target.x + target.w / 2, y: target.y + target.h / 2 } : null;
  const sourceRef = sourceFree ?? sCenter ?? targetFree ?? tCenter;
  const targetRef = targetFree ?? tCenter ?? sourceFree ?? sCenter;
  if (!sourceRef || !targetRef) {
    return [];
  }
  const sourceToward = bendpoints.length > 0 ? bendpoints[0] : targetRef;
  const targetToward = bendpoints.length > 0 ? bendpoints[bendpoints.length - 1] : sourceRef;
  const sourceAnchor = isAnchorSide(edge.sourceAnchor)
    ? edge.sourceAnchor
    : source
      ? pickAnchor(source, sourceToward)
      : null;
  const targetAnchor = isAnchorSide(edge.targetAnchor)
    ? edge.targetAnchor
    : target
      ? pickAnchor(target, targetToward)
      : null;
  const start = sourceFree ?? (source && sourceAnchor ? anchorPoint(source, sourceAnchor) : null);
  const end = targetFree ?? (target && targetAnchor ? anchorPoint(target, targetAnchor) : null);
  if (!start || !end) {
    return [];
  }
  return [start, ...bendpoints, end];
}

export const STICKY_ANGLE_DEGREES = 1.5;

/**
 * Snaps a dragged point so that adjacent segments that are within
 * {@code toleranceDegrees} of horizontal/vertical become exactly orthogonal.
 */
export function snapPointToOrthogonal(
  point: Point,
  neighbors: Point[],
  toleranceDegrees = STICKY_ANGLE_DEGREES,
): Point {
  const tangent = Math.tan((toleranceDegrees * Math.PI) / 180);
  const yCandidates: number[] = [];
  const xCandidates: number[] = [];
  for (const neighbor of neighbors) {
    const dx = point.x - neighbor.x;
    const dy = point.y - neighbor.y;
    if (Math.hypot(dx, dy) < 0.001) continue;
    if (Math.abs(dx) > 0.001 && Math.abs(dy) <= Math.abs(dx) * tangent) {
      yCandidates.push(neighbor.y);
    }
    if (Math.abs(dy) > 0.001 && Math.abs(dx) <= Math.abs(dy) * tangent) {
      xCandidates.push(neighbor.x);
    }
  }
  const closest = (value: number, candidates: number[]): number =>
    candidates.reduce((best, candidate) =>
      Math.abs(candidate - value) < Math.abs(best - value) ? candidate : best,
    );
  const x = xCandidates.length > 0 ? closest(point.x, xCandidates) : point.x;
  const y = yCandidates.length > 0 ? closest(point.y, yCandidates) : point.y;
  return { x: round2(x), y: round2(y) };
}

export function polylineMidpoint(points: Point[]): Point {
  let total = 0;
  const lengths: number[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const len = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    lengths.push(len);
    total += len;
  }
  let remaining = total / 2;
  for (let i = 0; i < lengths.length; i += 1) {
    if (remaining <= lengths[i] || i === lengths.length - 1) {
      const t = lengths[i] === 0 ? 0 : remaining / lengths[i];
      return {
        x: round2(points[i].x + (points[i + 1].x - points[i].x) * t),
        y: round2(points[i].y + (points[i + 1].y - points[i].y) * t),
      };
    }
    remaining -= lengths[i];
  }
  return points[0];
}

export function wrapText(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      if (word.length > maxChars) {
        if (current) {
          lines.push(current);
          current = '';
        }
        for (let i = 0; i < word.length; i += maxChars) {
          lines.push(word.slice(i, i + maxChars));
        }
        continue;
      }
      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines.slice(0, 12);
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
