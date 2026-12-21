import type { ModelState } from './state';

export type PrimitiveOp = 'set' | 'patch' | 'unset' | 'del';
export type PrimitiveKind = 'meta' | 'folder' | 'element' | 'relationship' | 'view' | 'node' | 'edge' | 'image';

export interface Primitive {
  op: PrimitiveOp;
  kind: PrimitiveKind;
  id?: string;
  viewId?: string;
  data?: Record<string, unknown>;
  keys?: string[];
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function containerFor(state: ModelState, kind: PrimitiveKind, viewId?: string): Record<string, any> | null {
  switch (kind) {
    case 'folder':
      return state.folders as unknown as Record<string, any>;
    case 'element':
      return state.elements as unknown as Record<string, any>;
    case 'relationship':
      return state.relationships as unknown as Record<string, any>;
    case 'view':
      return state.views as unknown as Record<string, any>;
    case 'node': {
      const view = viewId ? state.views[viewId] : undefined;
      return view ? (view.nodes as unknown as Record<string, any>) : null;
    }
    case 'edge': {
      const view = viewId ? state.views[viewId] : undefined;
      return view ? (view.edges as unknown as Record<string, any>) : null;
    }
    case 'image': {
      if (!state.images || typeof state.images !== 'object') {
        state.images = {};
      }
      return state.images as unknown as Record<string, any>;
    }
    default:
      return null;
  }
}

function applyEntity(container: Record<string, any>, p: Primitive): void {
  const id = p.id;
  if (!id) return;
  switch (p.op) {
    case 'set': {
      const entity = { ...(p.data ?? {}) };
      entity.id = id;
      container[id] = clone(entity);
      if (p.kind === 'view') {
        if (!container[id].nodes || typeof container[id].nodes !== 'object') container[id].nodes = {};
        if (!container[id].edges || typeof container[id].edges !== 'object') container[id].edges = {};
      }
      break;
    }
    case 'patch': {
      const existing = container[id];
      if (!existing || typeof existing !== 'object') return;
      for (const [key, value] of Object.entries(p.data ?? {})) {
        if (key === 'id') continue;
        existing[key] = clone(value);
      }
      if (p.kind === 'view') {
        if (!existing.nodes || typeof existing.nodes !== 'object') existing.nodes = {};
        if (!existing.edges || typeof existing.edges !== 'object') existing.edges = {};
      }
      break;
    }
    case 'unset': {
      const existing = container[id];
      if (!existing || typeof existing !== 'object') return;
      for (const key of p.keys ?? []) {
        if (key !== 'id') delete existing[key];
      }
      break;
    }
    case 'del':
      delete container[id];
      break;
  }
}

/** Must be semantically identical to com.webarchi.model.ModelOps. */
export function applyPrimitive(state: ModelState, p: Primitive): void {
  if (p.kind === 'meta') {
    if (p.op === 'del') return;
    if (!state.meta || typeof state.meta !== 'object') {
      state.meta = { name: '' };
    }
    if (p.op === 'set') {
      state.meta = clone(p.data ?? {}) as unknown as ModelState['meta'];
    } else if (p.op === 'patch') {
      for (const [key, value] of Object.entries(p.data ?? {})) {
        (state.meta as unknown as Record<string, unknown>)[key] = clone(value);
      }
    } else if (p.op === 'unset') {
      for (const key of p.keys ?? []) {
        delete (state.meta as unknown as Record<string, unknown>)[key];
      }
    }
    return;
  }
  if (!p.id) return;
  if (p.kind === 'node' || p.kind === 'edge') {
    if (!p.viewId) return;
    const view = state.views[p.viewId];
    if (!view) return;
    if (p.op === 'set' || p.op === 'patch') {
      if (p.kind === 'node' && (!view.nodes || typeof view.nodes !== 'object')) view.nodes = {};
      if (p.kind === 'edge' && (!view.edges || typeof view.edges !== 'object')) view.edges = {};
    }
  }
  const container = containerFor(state, p.kind, p.viewId);
  if (!container) return;
  applyEntity(container, p);
}

export function applyPrimitives(state: ModelState, primitives: Primitive[]): ModelState {
  const next = clone(state);
  for (const p of primitives) applyPrimitive(next, p);
  return next;
}

function invertEntity(work: ModelState, p: Primitive): Primitive[] {
  if (p.kind === 'meta') {
    const old = (work.meta ?? {}) as unknown as Record<string, unknown>;
    if (p.op === 'set') {
      return [{ op: 'set', kind: 'meta', data: clone(old) }];
    }
    if (p.op === 'patch') {
      const patch: Record<string, unknown> = {};
      const unset: string[] = [];
      for (const key of Object.keys(p.data ?? {})) {
        if (hasOwn(old, key)) patch[key] = clone(old[key]);
        else unset.push(key);
      }
      const result: Primitive[] = [];
      if (Object.keys(patch).length > 0) result.push({ op: 'patch', kind: 'meta', data: patch });
      if (unset.length > 0) result.push({ op: 'unset', kind: 'meta', keys: unset });
      return result;
    }
    if (p.op === 'unset') {
      const patch: Record<string, unknown> = {};
      for (const key of p.keys ?? []) {
        if (hasOwn(old, key)) patch[key] = clone(old[key]);
      }
      return Object.keys(patch).length > 0 ? [{ op: 'patch', kind: 'meta', data: patch }] : [];
    }
    return [];
  }

  if (!p.id) return [];
  if (p.kind === 'node' || p.kind === 'edge') {
    if (!p.viewId || !work.views[p.viewId]) {
      return [];
    }
  }
  const container = containerFor(work, p.kind, p.viewId);
  if (!container) return [];
  const existing = container[p.id];
  const loc = { kind: p.kind, id: p.id, viewId: p.viewId };

  if (!existing || typeof existing !== 'object') {
    if (p.op === 'set') {
      return [{ op: 'del', ...loc }];
    }
    return [];
  }

  switch (p.op) {
    case 'set':
      return [{ op: 'set', ...loc, data: clone(existing) }];
    case 'del':
      return [{ op: 'set', ...loc, data: clone(existing) }];
    case 'patch': {
      const patch: Record<string, unknown> = {};
      const unset: string[] = [];
      for (const key of Object.keys(p.data ?? {})) {
        if (key === 'id') continue;
        if (hasOwn(existing, key)) patch[key] = clone(existing[key]);
        else unset.push(key);
      }
      const result: Primitive[] = [];
      if (Object.keys(patch).length > 0) result.push({ op: 'patch', ...loc, data: patch });
      if (unset.length > 0) result.push({ op: 'unset', ...loc, keys: unset });
      return result;
    }
    case 'unset': {
      const patch: Record<string, unknown> = {};
      for (const key of p.keys ?? []) {
        if (hasOwn(existing, key)) patch[key] = clone(existing[key]);
      }
      return Object.keys(patch).length > 0 ? [{ op: 'patch', ...loc, data: patch }] : [];
    }
  }
}

/** Returns primitives that revert the given batch, in reverse order. */
export function invertPrimitives(state: ModelState, primitives: Primitive[]): Primitive[] {
  const work = clone(state);
  const inverse: Primitive[] = [];
  for (const p of primitives) {
    inverse.push(...invertEntity(work, p));
    applyPrimitive(work, p);
  }
  return inverse.reverse();
}
