import { ANCHOR_SIDES, anchorPoint, isAnchorSide, pickAnchor, round2, type Rect } from './diagramGeometry';
import type { AnchorSide, DiagramEdge, Point } from './state';

export const ROUTE_MARGIN = 16;
/** Clearances tried in order: dense diagrams need a smaller obstacle margin. */
export const ROUTE_CLEARANCES = [16, 12, 8, 6, 4, 2, 1, 0];
const BEND_COST = 24;
const EPS = 0.001;
const STUB_EXTRA = 4;

export interface EdgeRoute {
  sourceAnchor: AnchorSide;
  targetAnchor: AnchorSide;
  bendpoints: Point[];
}

export interface RoutingObstacle extends Rect {
  id?: string;
}

export interface AutoRouteOptions {
  lockSourceAnchor?: boolean;
  lockTargetAnchor?: boolean;
  /** Return null instead of a fallback route that may cross objects. */
  avoidFallback?: boolean;
}

type RouteEdgeInput = Pick<DiagramEdge, 'sourceAnchor' | 'targetAnchor' | 'bendpoints'> &
  Partial<Pick<DiagramEdge, 'sourceNodeId' | 'targetNodeId'>>;

interface Direction {
  dx: number;
  dy: number;
}

const DIRS: Direction[] = [
  { dx: 1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: -1, dy: 0 },
  { dx: 0, dy: -1 },
];

function center(rect: Rect): Point {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
}

function inflate(rect: Rect, margin: number): Rect {
  return { x: rect.x - margin, y: rect.y - margin, w: rect.w + margin * 2, h: rect.h + margin * 2 };
}

function strictlyInside(point: Point, rect: Rect): boolean {
  return (
    point.x > rect.x + EPS &&
    point.x < rect.x + rect.w - EPS &&
    point.y > rect.y + EPS &&
    point.y < rect.y + rect.h - EPS
  );
}

function segmentIntersectsInterior(a: Point, b: Point, rect: Rect): boolean {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  if (Math.abs(a.y - b.y) <= EPS) {
    return (
      a.y > rect.y + EPS &&
      a.y < rect.y + rect.h - EPS &&
      maxX > rect.x + EPS &&
      minX < rect.x + rect.w - EPS
    );
  }
  if (Math.abs(a.x - b.x) <= EPS) {
    return (
      a.x > rect.x + EPS &&
      a.x < rect.x + rect.w - EPS &&
      maxY > rect.y + EPS &&
      minY < rect.y + rect.h - EPS
    );
  }
  return true;
}

function chooseAutoAnchors(source: Rect, target: Rect): { sourceAnchor: AnchorSide; targetAnchor: AnchorSide } {
  const sc = center(source);
  const tc = center(target);
  const dx = tc.x - sc.x;
  const dy = tc.y - sc.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? { sourceAnchor: 'e', targetAnchor: 'w' } : { sourceAnchor: 'w', targetAnchor: 'e' };
  }
  return dy >= 0 ? { sourceAnchor: 's', targetAnchor: 'n' } : { sourceAnchor: 'n', targetAnchor: 's' };
}

export function anchorDirection(anchor: AnchorSide, from: Point, toward: Point): Direction {
  if (anchor === 'n' || anchor.startsWith('n:')) {
    return { dx: 0, dy: -1 };
  }
  if (anchor === 's' || anchor.startsWith('s:')) {
    return { dx: 0, dy: 1 };
  }
  if (anchor === 'e' || anchor.startsWith('e:')) {
    return { dx: 1, dy: 0 };
  }
  if (anchor === 'w' || anchor.startsWith('w:')) {
    return { dx: -1, dy: 0 };
  }
  const dx = toward.x - from.x;
  const dy = toward.y - from.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return { dx: dx >= 0 ? 1 : -1, dy: 0 };
  }
  return { dx: 0, dy: dy >= 0 ? 1 : -1 };
}

interface HeapItem {
  key: string;
  x: number;
  y: number;
  ix: number;
  iy: number;
  dir: number;
  g: number;
  f: number;
}

class MinHeap {
  private items: HeapItem[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: HeapItem): void {
    this.items.push(item);
    let index = this.items.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (this.items[parent].f <= this.items[index].f) break;
      [this.items[parent], this.items[index]] = [this.items[index], this.items[parent]];
      index = parent;
    }
  }

  pop(): HeapItem | undefined {
    if (this.items.length === 0) return undefined;
    const root = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < this.items.length && this.items[left].f < this.items[smallest].f) smallest = left;
        if (right < this.items.length && this.items[right].f < this.items[smallest].f) smallest = right;
        if (smallest === index) break;
        [this.items[smallest], this.items[index]] = [this.items[index], this.items[smallest]];
        index = smallest;
      }
    }
    return root;
  }
}

function simplifyOrthogonal(points: Point[]): Point[] {
  const deduped: Point[] = [];
  for (const point of points) {
    const p = { x: round2(point.x), y: round2(point.y) };
    const last = deduped[deduped.length - 1];
    if (!last || Math.abs(last.x - p.x) > EPS || Math.abs(last.y - p.y) > EPS) {
      deduped.push(p);
    }
  }
  let result = deduped;
  let changed = true;
  while (changed && result.length > 2) {
    changed = false;
    const next: Point[] = [result[0]];
    for (let i = 1; i < result.length - 1; i += 1) {
      const a = next[next.length - 1];
      const b = result[i];
      const c = result[i + 1];
      const sameX = Math.abs(a.x - b.x) <= EPS && Math.abs(b.x - c.x) <= EPS;
      const sameY = Math.abs(a.y - b.y) <= EPS && Math.abs(b.y - c.y) <= EPS;
      if (sameX || sameY) {
        changed = true;
        continue;
      }
      next.push(b);
    }
    next.push(result[result.length - 1]);
    result = next;
  }
  return result;
}

/**
 * Computes an orthogonal (Manhattan) route from a source object to a target object,
 * avoiding all non-group objects with a clearance margin. Explicit edge anchors are
 * preserved; otherwise cardinal anchors facing the other object are chosen.
 * Returns bendpoints to store between the two anchor points.
 */
export function autoRouteEdge(
  edge: RouteEdgeInput,
  sourceRect: Rect,
  targetRect: Rect,
  obstacleRects: RoutingObstacle[],
  margin = ROUTE_MARGIN,
): EdgeRoute | null {
  const fallback = chooseAutoAnchors(sourceRect, targetRect);
  const sourceAnchor = isAnchorSide(edge.sourceAnchor) ? edge.sourceAnchor : fallback.sourceAnchor;
  const targetAnchor = isAnchorSide(edge.targetAnchor) ? edge.targetAnchor : fallback.targetAnchor;
  const sourcePoint = anchorPoint(sourceRect, sourceAnchor);
  const targetPoint = anchorPoint(targetRect, targetAnchor);

  const sourceDir = anchorDirection(sourceAnchor, sourcePoint, targetPoint);
  const targetDir = anchorDirection(targetAnchor, targetPoint, sourcePoint);
  const stubDistance = margin + STUB_EXTRA;
  const sourceStub: Point = {
    x: round2(sourcePoint.x + sourceDir.dx * stubDistance),
    y: round2(sourcePoint.y + sourceDir.dy * stubDistance),
  };
  const targetStub: Point = {
    x: round2(targetPoint.x + targetDir.dx * stubDistance),
    y: round2(targetPoint.y + targetDir.dy * stubDistance),
  };

  const obstacles = obstacleRects.map((rect) => inflate(rect, margin));
  if (obstacles.some((rect) => strictlyInside(sourceStub, rect) || strictlyInside(targetStub, rect))) {
    return null;
  }

  const xs = new Set<number>();
  const ys = new Set<number>();
  const addX = (value: number) => xs.add(round2(value));
  const addY = (value: number) => ys.add(round2(value));
  for (const point of [sourcePoint, targetPoint, sourceStub, targetStub]) {
    addX(point.x);
    addY(point.y);
  }
  for (const rect of obstacles) {
    addX(rect.x);
    addX(rect.x + rect.w);
    addY(rect.y);
    addY(rect.y + rect.h);
  }
  if (obstacles.length > 0) {
    const minObstacleX = Math.min(...obstacles.map((rect) => rect.x));
    const maxObstacleX = Math.max(...obstacles.map((rect) => rect.x + rect.w));
    const minObstacleY = Math.min(...obstacles.map((rect) => rect.y));
    const maxObstacleY = Math.max(...obstacles.map((rect) => rect.y + rect.h));
    const outer = margin + STUB_EXTRA + 16;
    addX(minObstacleX - outer);
    addX(maxObstacleX + outer);
    addY(minObstacleY - outer);
    addY(maxObstacleY + outer);
  }
  const xList = Array.from(xs).sort((a, b) => a - b);
  const yList = Array.from(ys).sort((a, b) => a - b);
  const xIndex = new Map(xList.map((value, index) => [value, index]));
  const yIndex = new Map(yList.map((value, index) => [value, index]));
  const startIx = xIndex.get(sourceStub.x);
  const startIy = yIndex.get(sourceStub.y);
  const endIx = xIndex.get(targetStub.x);
  const endIy = yIndex.get(targetStub.y);
  if (startIx === undefined || startIy === undefined || endIx === undefined || endIy === undefined) {
    return null;
  }

  const blocked = (ix: number, iy: number): boolean => {
    const point = { x: xList[ix], y: yList[iy] };
    return obstacles.some((rect) => strictlyInside(point, rect));
  };
  if (blocked(startIx, startIy) || blocked(endIx, endIy)) {
    return null;
  }

  const startKey = `${startIx},${startIy},-1`;
  const heap = new MinHeap();
  heap.push({
    key: startKey,
    x: sourceStub.x,
    y: sourceStub.y,
    ix: startIx,
    iy: startIy,
    dir: -1,
    g: 0,
    f: Math.abs(sourceStub.x - targetStub.x) + Math.abs(sourceStub.y - targetStub.y),
  });
  const gScore = new Map<string, number>([[startKey, 0]]);
  const cameFrom = new Map<string, string>();
  const pointsByKey = new Map<string, Point>([[startKey, sourceStub]]);
  let goalKey: string | null = null;

  while (heap.size > 0) {
    const current = heap.pop()!;
    if (current.g > (gScore.get(current.key) ?? Number.POSITIVE_INFINITY) + EPS) continue;
    if (current.ix === endIx && current.iy === endIy) {
      goalKey = current.key;
      break;
    }
    for (let dir = 0; dir < DIRS.length; dir += 1) {
      const nx = current.ix + DIRS[dir].dx;
      const ny = current.iy + DIRS[dir].dy;
      if (nx < 0 || ny < 0 || nx >= xList.length || ny >= yList.length) continue;
      if (blocked(nx, ny)) continue;
      const nextPoint = { x: xList[nx], y: yList[ny] };
      if (obstacles.some((rect) => segmentIntersectsInterior(current, nextPoint, rect))) continue;
      const step = Math.abs(xList[nx] - current.x) + Math.abs(yList[ny] - current.y);
      const bend = current.dir >= 0 && current.dir !== dir ? BEND_COST : 0;
      const g = current.g + step + bend;
      const key = `${nx},${ny},${dir}`;
      if (g >= (gScore.get(key) ?? Number.POSITIVE_INFINITY) - EPS) continue;
      gScore.set(key, g);
      cameFrom.set(key, current.key);
      const point = nextPoint;
      pointsByKey.set(key, point);
      const f = g + Math.abs(point.x - targetStub.x) + Math.abs(point.y - targetStub.y);
      heap.push({ key, x: point.x, y: point.y, ix: nx, iy: ny, dir, g, f });
    }
  }
  if (!goalKey) {
    return null;
  }
  const routePoints: Point[] = [];
  let key: string | undefined = goalKey;
  while (key) {
    routePoints.push(pointsByKey.get(key)!);
    key = cameFrom.get(key);
  }
  routePoints.reverse();
  const fullPath = simplifyOrthogonal([sourcePoint, ...routePoints, targetPoint]);
  if (fullPath.length < 2) {
    return null;
  }
  return {
    sourceAnchor,
    targetAnchor,
    bendpoints: fullPath.slice(1, -1).map((point) => ({ x: point.x, y: point.y })),
  };
}

function routeWithoutFallback(
  edge: RouteEdgeInput,
  sourceRect: Rect,
  targetRect: Rect,
  obstacleRects: RoutingObstacle[],
): EdgeRoute | null {
  for (const margin of ROUTE_CLEARANCES) {
    const route = autoRouteEdge(edge, sourceRect, targetRect, obstacleRects, margin);
    if (route) return route;
  }
  return null;
}

function sameRect(a: Rect, b: Rect): boolean {
  return (
    Math.abs(a.x - b.x) <= EPS &&
    Math.abs(a.y - b.y) <= EPS &&
    Math.abs(a.w - b.w) <= EPS &&
    Math.abs(a.h - b.h) <= EPS
  );
}

/** First point where a segment enters an axis-aligned rectangle (or null). */
function segmentRectEntry(a: Point, b: Point, rect: Rect): { t: number; point: Point } | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let tMin = 0;
  let tMax = 1;
  const axes: [number, number, number, number][] = [
    [a.x, dx, rect.x, rect.x + rect.w],
    [a.y, dy, rect.y, rect.y + rect.h],
  ];
  for (const [origin, delta, min, max] of axes) {
    if (Math.abs(delta) <= EPS) {
      if (origin < min - EPS || origin > max + EPS) return null;
      continue;
    }
    let t1 = (min - origin) / delta;
    let t2 = (max - origin) / delta;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax + EPS) return null;
  }
  const t = Math.max(0, Math.min(1, tMin));
  if (t > 1 + EPS) return null;
  return { t, point: { x: round2(a.x + dx * t), y: round2(a.y + dy * t) } };
}

function findFirstObstacleIntersection(
  points: Point[],
  obstacles: RoutingObstacle[],
): Point | null {
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    let best: { t: number; point: Point } | null = null;
    for (const rect of obstacles) {
      const hit = segmentRectEntry(a, b, rect);
      if (hit && (!best || hit.t < best.t - EPS)) best = hit;
    }
    if (best) return best.point;
  }
  return null;
}

function candidateAnchors(rect: Rect, focus: Point, current: AnchorSide): AnchorSide[] {
  const measured = ANCHOR_SIDES.map((anchor) => {
    const point = anchorPoint(rect, anchor);
    return {
      anchor,
      distance: Math.hypot(point.x - focus.x, point.y - focus.y),
    };
  });
  const chosen = new Set<AnchorSide>([
    current,
    'n',
    'e',
    's',
    'w',
    'nw',
    'ne',
    'se',
    'sw',
  ]);
  for (const side of ['n', 'e', 's', 'w'] as const) {
    const sideAnchors = measured
      .filter((item) => item.anchor === side || item.anchor.startsWith(`${side}:`))
      .sort((a, b) => a.distance - b.distance);
    sideAnchors.slice(0, 2).forEach((item) => chosen.add(item.anchor));
  }
  measured
    .slice()
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 6)
    .forEach((item) => chosen.add(item.anchor));
  return Array.from(chosen).sort((a, b) => {
    const pa = anchorPoint(rect, a);
    const pb = anchorPoint(rect, b);
    return (
      Math.hypot(pa.x - focus.x, pa.y - focus.y) -
      Math.hypot(pb.x - focus.x, pb.y - focus.y)
    );
  });
}

/**
 * Routes with the largest clearance that still yields a path. Closely packed or
 * overlapping objects can make a large clearance impossible even though a valid
 * orthogonal route exists with a smaller offset.
 *
 * If the route with the current connection points intersects an obstacle object,
 * the connection points may be moved within the same source/target objects: the
 * first intersection of the current line with an obstacle is found and anchors
 * nearest to that intersection are tried until an obstacle-free route exists.
 */
export function autoRouteEdgeAdaptive(
  edge: RouteEdgeInput,
  sourceRect: Rect,
  targetRect: Rect,
  obstacleRects: RoutingObstacle[],
  options: AutoRouteOptions = {},
): EdgeRoute | null {
  const endpointObstacles = obstacleRects.filter((rect) => {
    if (rect.id && (rect.id === edge.sourceNodeId || rect.id === edge.targetNodeId)) return false;
    if (sameRect(rect, sourceRect) || sameRect(rect, targetRect)) return false;
    return true;
  });
  const activeBendpoints = edge.bendpoints ?? [];
  const sourceCenter = { x: sourceRect.x + sourceRect.w / 2, y: sourceRect.y + sourceRect.h / 2 };
  const targetCenter = { x: targetRect.x + targetRect.w / 2, y: targetRect.y + targetRect.h / 2 };
  const currentSourceAnchor = isAnchorSide(edge.sourceAnchor)
    ? edge.sourceAnchor
    : pickAnchor(sourceRect, activeBendpoints[0] ?? targetCenter);
  const currentTargetAnchor = isAnchorSide(edge.targetAnchor)
    ? edge.targetAnchor
    : pickAnchor(targetRect, activeBendpoints[activeBendpoints.length - 1] ?? sourceCenter);
  const currentPoints: Point[] = [
    anchorPoint(sourceRect, currentSourceAnchor),
    ...activeBendpoints,
    anchorPoint(targetRect, currentTargetAnchor),
  ];
  const currentIntersection = findFirstObstacleIntersection(currentPoints, endpointObstacles);

  const searchAnchors = (
    intersection: Point,
    baseSourceAnchor: AnchorSide,
    baseTargetAnchor: AnchorSide,
  ): EdgeRoute | null => {
    const sourceCandidates = options.lockSourceAnchor
      ? [baseSourceAnchor]
      : candidateAnchors(sourceRect, intersection, baseSourceAnchor);
    const targetCandidates = options.lockTargetAnchor
      ? [baseTargetAnchor]
      : candidateAnchors(targetRect, intersection, baseTargetAnchor);
    const attempted = new Set<string>();
    let attempts = 0;
    const tryAnchors = (source: AnchorSide, target: AnchorSide): EdgeRoute | null => {
      if (attempts >= 128) return null;
      const key = `${source}|${target}`;
      if (attempted.has(key)) return null;
      attempted.add(key);
      if (source === baseSourceAnchor && target === baseTargetAnchor) return null;
      attempts += 1;
      return routeWithoutFallback(
        { ...edge, sourceAnchor: source, targetAnchor: target },
        sourceRect,
        targetRect,
        obstacleRects,
      );
    };
    // Nearest candidates to the first intersection of the current line with an object.
    const nearestPair = tryAnchors(sourceCandidates[0], targetCandidates[0]);
    if (nearestPair) return nearestPair;
    // Move only one connection point while the other keeps its current anchor.
    for (const source of sourceCandidates) {
      const route = tryAnchors(source, baseTargetAnchor);
      if (route) return route;
    }
    for (const target of targetCandidates) {
      const route = tryAnchors(baseSourceAnchor, target);
      if (route) return route;
    }
    // Then general combinations sorted by distance to the intersection.
    const pairs: { sourceAnchor: AnchorSide; targetAnchor: AnchorSide; score: number }[] = [];
    for (const source of sourceCandidates) {
      const sp = anchorPoint(sourceRect, source);
      const sd = Math.hypot(sp.x - intersection.x, sp.y - intersection.y);
      for (const target of targetCandidates) {
        const tp = anchorPoint(targetRect, target);
        const td = Math.hypot(tp.x - intersection.x, tp.y - intersection.y);
        pairs.push({ sourceAnchor: source, targetAnchor: target, score: sd + td });
      }
    }
    pairs.sort((a, b) => a.score - b.score);
    for (const pair of pairs) {
      const route = tryAnchors(pair.sourceAnchor, pair.targetAnchor);
      if (route) return route;
    }
    return null;
  };

  // If the current line passes through an object, first try moving the connection
  // points within the endpoint objects to the nearest anchors for the first intersection.
  if (currentIntersection) {
    const moved = searchAnchors(currentIntersection, currentSourceAnchor, currentTargetAnchor);
    if (moved) return moved;
  }

  const direct = routeWithoutFallback(edge, sourceRect, targetRect, obstacleRects);
  if (direct) return direct;

  const fallback = fallbackOrthogonalRoute(edge, sourceRect, targetRect);
  if (!fallback) return routeWithoutFallback(edge, sourceRect, targetRect, obstacleRects);
  const fallbackSourceAnchor = isAnchorSide(edge.sourceAnchor)
    ? edge.sourceAnchor
    : fallback.sourceAnchor;
  const fallbackTargetAnchor = isAnchorSide(edge.targetAnchor)
    ? edge.targetAnchor
    : fallback.targetAnchor;
  const fallbackPoints: Point[] = [
    anchorPoint(sourceRect, fallback.sourceAnchor),
    ...fallback.bendpoints,
    anchorPoint(targetRect, fallback.targetAnchor),
  ];
  const fallbackIntersection =
    currentIntersection ?? findFirstObstacleIntersection(fallbackPoints, endpointObstacles);
  if (!fallbackIntersection) return fallback;
  if (!currentIntersection) {
    const moved = searchAnchors(
      fallbackIntersection,
      fallbackSourceAnchor,
      fallbackTargetAnchor,
    );
    if (moved) return moved;
  }
  return options.avoidFallback ? null : fallback;
}

function isHorizontalAnchor(anchor: AnchorSide): boolean {
  return anchor === 'e' || anchor === 'w' || anchor.startsWith('e:') || anchor.startsWith('w:');
}

/**
 * Last-resort orthogonal route for layouts where objects overlap so tightly that
 * obstacle-avoiding pathfinding is impossible. It still produces a clean
 * orthogonal connector; the user can then adjust it manually.
 */
function fallbackOrthogonalRoute(
  edge: RouteEdgeInput,
  sourceRect: Rect,
  targetRect: Rect,
): EdgeRoute | null {
  const fallback = chooseAutoAnchors(sourceRect, targetRect);
  const sourceAnchor = isAnchorSide(edge.sourceAnchor) ? edge.sourceAnchor : fallback.sourceAnchor;
  const targetAnchor = isAnchorSide(edge.targetAnchor) ? edge.targetAnchor : fallback.targetAnchor;
  const sp = anchorPoint(sourceRect, sourceAnchor);
  const tp = anchorPoint(targetRect, targetAnchor);
  if (Math.abs(sp.x - tp.x) <= EPS || Math.abs(sp.y - tp.y) <= EPS) {
    return { sourceAnchor, targetAnchor, bendpoints: [] };
  }
  const sourceHorizontal = isHorizontalAnchor(sourceAnchor);
  const targetHorizontal = isHorizontalAnchor(targetAnchor);
  if (sourceHorizontal && targetHorizontal) {
    const midX = round2((sp.x + tp.x) / 2);
    return {
      sourceAnchor,
      targetAnchor,
      bendpoints: [
        { x: midX, y: sp.y },
        { x: midX, y: tp.y },
      ],
    };
  }
  if (!sourceHorizontal && !targetHorizontal) {
    const midY = round2((sp.y + tp.y) / 2);
    return {
      sourceAnchor,
      targetAnchor,
      bendpoints: [
        { x: sp.x, y: midY },
        { x: tp.x, y: midY },
      ],
    };
  }
  return {
    sourceAnchor,
    targetAnchor,
    bendpoints: sourceHorizontal ? [{ x: tp.x, y: sp.y }] : [{ x: sp.x, y: tp.y }],
  };
}
