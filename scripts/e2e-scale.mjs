// Cross-instance collaboration check against two running app instances sharing PostgreSQL.
// Both instances must be started with APP_CLUSTER_ENABLED=true.
// Usage: node scripts/e2e-scale.mjs [base1] [base2]
import crypto from 'node:crypto';

const base1 = process.argv[2] || 'http://127.0.0.1:8080';
const idX1 = crypto.randomUUID();
const base2 = process.argv[3] || 'http://127.0.0.1:8081';

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

async function apiAt(base, path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  if (!response.ok) {
    throw new Error(`${method} ${path} -> ${response.status} ${text}`);
  }
  return data;
}

class Client {
  constructor(ws) {
    this.ws = ws;
    this.queue = [];
    this.waiters = [];
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data));
      const waiter = this.waiters.find((w) => w.predicate(message));
      if (waiter) {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      } else {
        this.queue.push(message);
      }
    };
  }

  static async connect(base, token, projectId) {
    const wsUrl = `${base.replace(/^http/, 'ws')}/ws/projects/${projectId}?token=${encodeURIComponent(token)}`;
    const ws = new WebSocket(wsUrl);
    const client = new Client(ws);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WebSocket open timeout')), 5000);
      ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error('WebSocket connection error'));
      };
    });
    return client;
  }

  waitFor(predicate, label, timeout = 8000) {
    const foundIndex = this.queue.findIndex(predicate);
    if (foundIndex >= 0) {
      return Promise.resolve(this.queue.splice(foundIndex, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate,
        resolve: (message) => {
          const index = this.queue.indexOf(message);
          if (index >= 0) this.queue.splice(index, 1);
          resolve(message);
        },
        timer: setTimeout(() => {
          const idx = this.waiters.indexOf(waiter);
          if (idx >= 0) this.waiters.splice(idx, 1);
          reject(new Error(`Timeout waiting for ${label}`));
        }, timeout),
      };
      this.waiters.push(waiter);
    });
  }

  send(message) {
    this.ws.send(JSON.stringify(message));
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

const suffix = Date.now().toString(36).slice(-6);
const userA = { username: `scale_a_${suffix}`, password: 'secret123', displayName: 'Scale A' };
const userB = { username: `scale_b_${suffix}`, password: 'secret123', displayName: 'Scale B' };
const log = (...args) => console.log('✓', ...args);
const batch = (primitives) => ({
  type: 'batch',
  batchId: crypto.randomUUID(),
  clientOpId: crypto.randomUUID(),
  primitives,
});

const a = await apiAt(base1, '/api/auth/register', { method: 'POST', body: userA });
const b = await apiAt(base1, '/api/auth/register', { method: 'POST', body: userB });
const project = await apiAt(base1, '/api/projects', { method: 'POST', token: a.token, body: { name: 'Scale Project' } });
await apiAt(base1, `/api/projects/${project.id}/members`, {
  method: 'POST',
  token: a.token,
  body: { username: userB.username, role: 'EDITOR' },
});
const projectOnB = await apiAt(base2, `/api/projects/${project.id}`, { token: b.token });
assert(projectOnB.project.name === 'Scale Project', 'project is visible through the second instance');
log('shared database: project created on instance 1 is available on instance 2');

const wsA = await Client.connect(base1, a.token, project.id);
const snapA = await wsA.waitFor((m) => m.type === 'snapshot', 'A snapshot');
assert(snapA.users.some((u) => u.userId === a.user.id), 'A snapshot contains A');

const wsB = await Client.connect(base2, b.token, project.id);
const snapB = await wsB.waitFor((m) => m.type === 'snapshot' && m.users.some((u) => u.userId === b.user.id), 'B snapshot');
const joinedOnA = await wsA.waitFor((m) => m.type === 'userJoined' && m.user.userId === b.user.id, 'A sees B join from instance 2');
assert(joinedOnA.user.username === userB.username, 'remote join carries user info');
let snapBAfter = null;
const resyncDeadline = Date.now() + 8000;
while (!snapBAfter && Date.now() < resyncDeadline) {
  wsB.send({ type: 'resync' });
  try {
    snapBAfter = await wsB.waitFor(
      (m) => m.type === 'snapshot' && m.users.some((u) => u.userId === a.user.id) && m.users.some((u) => u.userId === b.user.id),
      'B resync contains users from both instances',
      700,
    );
  } catch {
    // retry until the other instance answers the user query
  }
}
assert(snapBAfter && snapBAfter.users.length >= 2, 'snapshot contains cross-instance users');
log('join and presencelist are propagated across instances');

wsA.send({ type: 'presence', cursor: { x: 11, y: 22, viewId: 'view' } });
const presenceOnB = await wsB.waitFor(
  (m) => m.type === 'presence' && m.userId === a.user.id && m.cursor && m.cursor.x === 11,
  'B receives A cursor via cluster',
);
assert(presenceOnB.cursor.y === 22, 'cursor payload');
wsB.send({ type: 'presence', selection: { viewId: 'view', ids: ['sel'] } });
const selectionOnA = await wsA.waitFor(
  (m) => m.type === 'presence' && m.userId === b.user.id && m.selection && m.selection.ids.includes('sel'),
  'A receives B selection via cluster',
);
assert(selectionOnA.selection.viewId === 'view', 'selection payload');
log('presence is relayed between instances');

wsA.send(batch([{ op: 'set', kind: 'element', id: idX1, data: { type: 'businessActor', name: 'From A' } }]));
const batchOnB = await wsB.waitFor((m) => m.type === 'batch' && m.seq === 1, 'B receives batch from instance 1');
assert(batchOnB.primitives[0].id === idX1, 'batch primitives relayed');
await wsA.waitFor((m) => m.type === 'batch' && m.seq === 1, 'A receives own batch ack');
const modelOnB = await apiAt(base2, `/api/projects/${project.id}/model`, { token: b.token });
assert(modelOnB.seq === 1 && modelOnB.model.elements[idX1] && modelOnB.model.elements[idX1].name === 'From A', 'state persisted and readable on instance 2');
log('batch from instance 1 is applied and broadcast on instance 2');

wsB.send(batch([{ op: 'patch', kind: 'element', id: idX1, data: { name: 'From B' } }]));
const batchOnA = await wsA.waitFor((m) => m.type === 'batch' && m.seq === 2, 'A receives batch from instance 2');
assert(batchOnA.primitives[0].data.name === 'From B', 'batch from instance 2 relayed');
await wsB.waitFor((m) => m.type === 'batch' && m.seq === 2, 'B receives own batch ack');
const modelOnA = await apiAt(base1, `/api/projects/${project.id}/model`, { token: a.token });
assert(modelOnA.seq === 2 && modelOnA.model.elements[idX1] && modelOnA.model.elements[idX1].name === 'From B', 'reverse direction works');
log('batch from instance 2 is applied and broadcast on instance 1');

const importXml = `<?xml version="1.0" encoding="UTF-8"?>
<archimate:model xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:archimate="http://www.archimatetool.com/archimate" name="Scale Imported" id="scale-import-model" version="5.0.2">
  <folder name="Business" id="scale-f1" type="business">
    <element xsi:type="archimate:BusinessActor" id="scale-e1" name="Imported Across Instances"/>
  </folder>
</archimate:model>`;
const importResponse = await fetch(`${base1}/api/projects/${project.id}/import`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/xml' },
  body: importXml,
});
assert(importResponse.ok, 'import on instance 1 succeeds');
const importedOnB = await wsB.waitFor(
  (m) => m.type === 'modelReplaced' && m.seq === 3,
  'B receives modelReplaced through cluster',
);
const importedElement = Object.values(importedOnB.model.elements).find((e) => e.name === 'Imported Across Instances');
assert(importedElement, 'imported model relayed');
log('import is propagated to the second instance');

await apiAt(base1, `/api/projects/${project.id}`, {
  method: 'PATCH',
  token: a.token,
  body: { name: 'Scale Project Renamed' },
});
const renamed = await wsB.waitFor((m) => m.type === 'projectRenamed' && m.name === 'Scale Project Renamed', 'B receives rename');
assert(renamed.name === 'Scale Project Renamed', 'rename relayed');
log('project rename is propagated to the second instance');

await apiAt(base1, `/api/projects/${project.id}/members/${b.user.id}`, { method: 'DELETE', token: a.token });
const kicked = await wsB.waitFor((m) => m.type === 'kicked', 'B kicked through cluster');
assert(kicked.reason.length > 0, 'kick reason');
const left = await wsA.waitFor((m) => m.type === 'userLeft' && m.userId === b.user.id, 'A sees B leave after kick');
assert(left.userId === b.user.id, 'userLeft relayed');
log('member removal kicks sessions on the other instance');

wsA.close();
wsB.close();
console.log('\nALL SCALE E2E CHECKS PASSED');
