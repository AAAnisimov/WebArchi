import { getToken } from '../api';
import { applyPrimitive, applyPrimitives, invertPrimitives, type Primitive } from '../model/ops';
import { normalizeModel, type ModelState } from '../model/state';
import { uid } from '../model/actions';
import type { Role } from '../types';

export interface CursorPosition {
  viewId: string;
  x: number;
  y: number;
}

export interface SelectionData {
  viewId: string;
  ids: string[];
}

export interface PresenceState {
  cursor?: CursorPosition | null;
  selection?: SelectionData | null;
}

export interface OnlineUser {
  userId: string;
  username: string;
  displayName: string;
  color: string;
}

export interface HistoryEntry {
  label: string;
  primitives: Primitive[];
}

export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'kicked' | 'deleted' | 'closed';

interface PendingBatch {
  clientOpId: string;
  primitives: Primitive[];
}

/**
 * Holds the collaborative model state:
 *   confirmed  – state acknowledged by the server (server sequence order)
 *   pending    – locally submitted batches not yet acknowledged
 *   visible    – confirmed + pending (what the UI renders)
 * Server batches are applied to `confirmed`; pending batches are re-applied on top,
 * which guarantees convergence to the server order.
 */
export class EditorStore {
  private projectId: string;
  private token: string;
  private ws: WebSocket | null = null;
  private disposed = false;
  private version = 0;
  private listeners = new Set<() => void>();
  private reconnectTimer: number | null = null;
  private reconnectAttempts = 0;
  private pingTimer: number | null = null;
  private presenceTimer: number | null = null;
  private lastPresence: PresenceState = {};

  confirmed: ModelState;
  visible: ModelState;
  seq = 0;
  role: Role = 'VIEWER';
  /** True after the first server snapshot or model replacement has been applied. */
  modelLoaded = false;
  you: OnlineUser | null = null;
  projectName = '';
  users: Map<string, OnlineUser> = new Map();
  presence: Map<string, PresenceState> = new Map();
  pending: PendingBatch[] = [];
  status: ConnectionStatus = 'connecting';
  error: string | null = null;
  undoStack: HistoryEntry[] = [];
  redoStack: HistoryEntry[] = [];

  constructor(projectId: string, token: string) {
    this.projectId = projectId;
    this.token = token;
    this.confirmed = normalizeModel(null);
    this.visible = normalizeModel(null);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getVersion = (): number => this.version;

  private emit(): void {
    this.version += 1;
    for (const listener of this.listeners) {
      listener();
    }
  }

  private setError(message: string): void {
    this.error = message;
    this.emit();
  }

  clearError(): void {
    if (this.error !== null) {
      this.error = null;
      this.emit();
    }
  }

  canEdit(): boolean {
    return this.role === 'OWNER' || this.role === 'EDITOR';
  }

  connect(): void {
    if (this.disposed || this.ws) return;
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    // Always use the freshest token: after a password change the current session receives a new
    // JWT and reconnects with it, while other devices keep their (now rejected) old token.
    const token = getToken() ?? this.token;
    this.token = token;
    const url = `${proto}://${window.location.host}/ws/projects/${this.projectId}?token=${encodeURIComponent(token)}`;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      this.setError('Не удалось открыть WebSocket');
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.reconnectAttempts = 0;
      this.startPing();
      if (this.status !== 'kicked' && this.status !== 'deleted') {
        this.status = 'open';
        this.emit();
      }
    };
    ws.onmessage = (event) => this.handleMessage(String(event.data));
    ws.onclose = (event) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopPing();
      if (this.disposed || this.status === 'kicked' || this.status === 'deleted') return;
      if (event.code === 4403) {
        this.status = 'kicked';
        this.error = 'Доступ к проекту изменён или отозван';
        this.emit();
        return;
      }
      if (event.code === 4404) {
        this.status = 'deleted';
        this.error = 'Проект удалён';
        this.emit();
        return;
      }
      this.status = 'reconnecting';
      this.emit();
      this.scheduleReconnect();
    };
    ws.onerror = () => {
      // onclose handles reconnection
    };
  }

  disconnect(): void {
    this.disposed = true;
    this.stopPing();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.presenceTimer !== null) {
      window.clearTimeout(this.presenceTimer);
      this.presenceTimer = null;
    }
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onclose = null;
      ws.onmessage = null;
      ws.close(1000);
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null || this.disposed) return;
    this.reconnectAttempts += 1;
    if (this.reconnectAttempts > 8) {
      this.status = 'closed';
      this.error = 'Не удалось подключиться к серверу';
      this.emit();
      return;
    }
    const delay = Math.min(10000, 500 * 2 ** Math.min(this.reconnectAttempts, 5));
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  reconnectNow(): void {
    if (this.disposed) return;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempts = 0;
    this.status = 'connecting';
    this.error = null;
    this.emit();
    this.connect();
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = window.setInterval(() => this.send({ type: 'ping' }), 25000);
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private send(message: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  private recomputeVisible(): void {
    let visible = structuredClone(this.confirmed);
    for (const batch of this.pending) {
      for (const primitive of batch.primitives) {
        applyPrimitive(visible, primitive);
      }
    }
    this.visible = visible;
  }

  private handleMessage(raw: string): void {
    let message: any;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    switch (message.type) {
      case 'snapshot': {
        this.confirmed = normalizeModel(message.model);
        this.pending = [];
        this.seq = typeof message.seq === 'number' ? message.seq : 0;
        this.role = message.role;
        this.you = message.you;
        this.users = new Map();
        this.presence = new Map();
        for (const user of message.users ?? []) {
          this.users.set(user.userId, {
            userId: user.userId,
            username: user.username,
            displayName: user.displayName,
            color: user.color,
          });
          if (user.presence) {
            this.presence.set(user.userId, {
              cursor: user.presence.cursor ?? null,
              selection: user.presence.selection ?? null,
            });
          }
        }
        this.visible = structuredClone(this.confirmed);
        this.undoStack = [];
        this.redoStack = [];
        this.modelLoaded = true;
        this.status = 'open';
        this.error = null;
        this.emit();
        break;
      }
      case 'batch': {
        if (typeof message.seq !== 'number') return;
        if (message.seq <= this.seq) return;
        if (message.seq !== this.seq + 1) {
          this.send({ type: 'resync' });
          return;
        }
        this.confirmed = applyPrimitives(this.confirmed, message.primitives as Primitive[]);
        this.seq = message.seq;
        if (this.you && message.actorId === this.you.userId && message.clientOpId) {
          const index = this.pending.findIndex((p) => p.clientOpId === message.clientOpId);
          if (index >= 0) this.pending.splice(index, 1);
        }
        this.recomputeVisible();
        this.emit();
        break;
      }
      case 'modelReplaced': {
        if (typeof message.seq !== 'number' || message.seq <= this.seq) return;
        this.confirmed = normalizeModel(message.model);
        this.seq = message.seq;
        this.pending = [];
        this.undoStack = [];
        this.redoStack = [];
        this.visible = structuredClone(this.confirmed);
        this.modelLoaded = true;
        this.emit();
        break;
      }
      case 'presence': {
        this.presence.set(message.userId, {
          cursor: message.cursor ?? null,
          selection: message.selection ?? null,
        });
        this.emit();
        break;
      }
      case 'userJoined': {
        this.users.set(message.user.userId, {
          userId: message.user.userId,
          username: message.user.username,
          displayName: message.user.displayName,
          color: message.user.color,
        });
        this.emit();
        break;
      }
      case 'userLeft': {
        this.users.delete(message.userId);
        this.presence.delete(message.userId);
        this.emit();
        break;
      }
      case 'error': {
        if (message.clientOpId) {
          const index = this.pending.findIndex((p) => p.clientOpId === message.clientOpId);
          if (index >= 0) {
            this.pending.splice(index, 1);
            this.recomputeVisible();
          }
        }
        this.error = message.message || 'Ошибка сервера';
        this.emit();
        break;
      }
      case 'kicked': {
        this.status = 'kicked';
        this.error = message.reason || 'Доступ к проекту отозван';
        this.emit();
        break;
      }
      case 'projectDeleted': {
        this.status = 'deleted';
        this.error = 'Проект удалён';
        this.emit();
        break;
      }
      case 'projectRenamed': {
        this.projectName = message.name;
        this.emit();
        break;
      }
      case 'pong':
        break;
    }
  }

  private dispatch(primitives: Primitive[], label: string, recordUndo = true): boolean {
    if (!this.canEdit()) {
      this.setError('Проект открыт в режиме просмотра');
      return false;
    }
    if (primitives.length === 0) return false;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.setError('Нет соединения с сервером');
      return false;
    }
    const inverse = invertPrimitives(this.visible, primitives);
    const clientOpId = uid();
    this.pending.push({ clientOpId, primitives });
    if (recordUndo) {
      this.undoStack.push({ label, primitives: inverse });
      if (this.undoStack.length > 200) this.undoStack.shift();
      this.redoStack = [];
    }
    this.recomputeVisible();
    this.emit();
    if (!this.send({ type: 'batch', batchId: uid(), clientOpId, primitives })) {
      const index = this.pending.findIndex((p) => p.clientOpId === clientOpId);
      if (index >= 0) this.pending.splice(index, 1);
      if (recordUndo) this.undoStack.pop();
      this.recomputeVisible();
      this.setError('Не удалось отправить изменения');
      return false;
    }
    return true;
  }

  submit(primitives: Primitive[], label: string): boolean {
    return this.dispatch(primitives, label, true);
  }

  undo(): void {
    const entry = this.undoStack[this.undoStack.length - 1];
    if (!entry) return;
    const redoInverse = invertPrimitives(this.visible, entry.primitives);
    if (this.dispatch(entry.primitives, entry.label, false)) {
      this.undoStack.pop();
      this.redoStack.push({ label: entry.label, primitives: redoInverse });
      this.emit();
    }
  }

  redo(): void {
    const entry = this.redoStack[this.redoStack.length - 1];
    if (!entry) return;
    const undoInverse = invertPrimitives(this.visible, entry.primitives);
    if (this.dispatch(entry.primitives, entry.label, false)) {
      this.redoStack.pop();
      this.undoStack.push({ label: entry.label, primitives: undoInverse });
      this.emit();
    }
  }

  /** Merges presence fields and sends them to the server (throttled). */
  setPresence(patch: PresenceState): void {
    this.lastPresence = { ...this.lastPresence, ...patch };
    if (this.presenceTimer !== null) return;
    this.presenceTimer = window.setTimeout(() => {
      this.presenceTimer = null;
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      this.send({
        type: 'presence',
        cursor: this.lastPresence.cursor ?? null,
        selection: this.lastPresence.selection ?? null,
      });
    }, 60);
  }

  requestResync(): void {
    this.send({ type: 'resync' });
  }
}
