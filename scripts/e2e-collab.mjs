// End-to-end check of REST + WebSocket collaboration against a running stack.
// Usage: node scripts/e2e-collab.mjs [baseUrl]
import crypto from 'node:crypto';

const base = process.argv[2] || 'http://127.0.0.1:8080';
const idE1 = crypto.randomUUID();
const idViewA = crypto.randomUUID();
const idViewB = crypto.randomUUID();
const idEvil = crypto.randomUUID();
const idTemp = crypto.randomUUID();

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

async function api(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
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
    this.closed = false;
    ws.onmessage = (event) => this.push(JSON.parse(String(event.data)));
    ws.onclose = () => {
      this.closed = true;
    };
  }

  static async connect(token, projectId) {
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

  push(message) {
    this.queue.push(message);
    for (const waiter of [...this.waiters]) {
      if (waiter.predicate(message)) {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      }
    }
  }

  waitFor(predicate, label, timeout = 5000) {
    const found = this.queue.find(predicate);
    if (found) {
      this.queue.splice(this.queue.indexOf(found), 1);
      return Promise.resolve(found);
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
const userA = { username: `alice_${suffix}`, password: 'secret123', displayName: 'Alice' };
const userB = { username: `bob_${suffix}`, password: 'secret123', displayName: 'Bob' };
const userC = { username: `carol_${suffix}`, password: 'secret123', displayName: 'Carol' };

const log = (...args) => console.log('✓', ...args);
const batch = (primitives) => ({ type: 'batch', batchId: crypto.randomUUID(), clientOpId: crypto.randomUUID(), primitives });

// 1. Auth & projects
const a = await api('/api/auth/register', { method: 'POST', body: userA });
const b = await api('/api/auth/register', { method: 'POST', body: userB });
const c = await api('/api/auth/register', { method: 'POST', body: userC });
assert(a.token && b.token && c.token, 'tokens returned');
log('registered 3 users');

const project = await api('/api/projects', { method: 'POST', token: a.token, body: { name: 'E2E Project' } });
await api(`/api/projects/${project.id}/members`, {
  method: 'POST',
  token: a.token,
  body: { username: userB.username, role: 'EDITOR' },
});
await api(`/api/projects/${project.id}/members`, {
  method: 'POST',
  token: a.token,
  body: { username: userC.username, role: 'VIEWER' },
});
const members = await api(`/api/projects/${project.id}/members`, { token: a.token });
assert(members.length === 3, 'three members');
log('project created and members added');

// 2. WebSocket snapshots & join notifications
const wsA = await Client.connect(a.token, project.id);
const snapA = await wsA.waitFor((m) => m.type === 'snapshot', 'A snapshot');
assert(snapA.role === 'OWNER', 'A role OWNER');
assert(snapA.model.elements && snapA.model.views, 'snapshot has model');
log('A connected, snapshot seq', snapA.seq);

const wsB = await Client.connect(b.token, project.id);
const snapB = await wsB.waitFor((m) => m.type === 'snapshot', 'B snapshot');
assert(snapB.role === 'EDITOR', 'B role EDITOR');
await wsA.waitFor((m) => m.type === 'userJoined' && m.user.username === userB.username, 'A sees B joined');
log('B connected; A received userJoined');

// 3. Sequential edits + presence
const elementBatchA = batch([
  { op: 'set', kind: 'element', id: idE1, data: { type: 'businessActor', name: 'Actor One', documentation: 'doc' } },
]);
wsA.send(elementBatchA);
const batchOnB = await wsB.waitFor((m) => m.type === 'batch' && m.seq === 1, 'B receives A batch');
assert(batchOnB.actorId === a.user.id, 'actor id is A');
const ackOnA = await wsA.waitFor((m) => m.type === 'batch' && m.seq === 1, 'A receives own batch ack');
assert(ackOnA.clientOpId === elementBatchA.clientOpId, 'clientOpId echoed');
log('A edit broadcast to B with seq 1');

wsA.send({ type: 'presence', cursor: { viewId: 'v', x: 10, y: 20 }, selection: { viewId: 'v', ids: [idE1] } });
const presenceOnB = await wsB.waitFor((m) => m.type === 'presence' && m.userId === a.user.id, 'B sees A presence');
assert(presenceOnB.cursor && presenceOnB.cursor.x === 10, 'presence cursor');
assert(presenceOnB.selection && presenceOnB.selection.ids[0] === idE1, 'presence selection');
log('presence propagated');

// 4. Concurrent patches to different fields of the same element
const pA = batch([{ op: 'patch', kind: 'element', id: idE1, data: { name: 'Actor One (A)' } }]);
const pB = batch([{ op: 'patch', kind: 'element', id: idE1, data: { documentation: 'doc (B)' } }]);
wsA.send(pA);
wsB.send(pB);
const seqsOnA = [];
const seqsOnB = [];
for (let i = 2; i <= 3; i += 1) {
  seqsOnA.push((await wsA.waitFor((m) => m.type === 'batch' && m.seq === i, `A seq ${i}`)).seq);
  seqsOnB.push((await wsB.waitFor((m) => m.type === 'batch' && m.seq === i, `B seq ${i}`)).seq);
}
assert(seqsOnA.join() === '2,3' && seqsOnB.join() === '2,3', 'same seq order on both clients');
log('concurrent patches delivered in identical order');

// 5. Concurrent creation of two views -> both exist with seq 4,5
const vA = batch([{ op: 'set', kind: 'view', id: idViewA, data: { name: 'View A', nodes: {}, edges: {} } }]);
const vB = batch([{ op: 'set', kind: 'view', id: idViewB, data: { name: 'View B', nodes: {}, edges: {} } }]);
wsA.send(vA);
wsB.send(vB);
for (let i = 4; i <= 5; i += 1) {
  await wsA.waitFor((m) => m.type === 'batch' && m.seq === i, `A seq ${i}`);
  await wsB.waitFor((m) => m.type === 'batch' && m.seq === i, `B seq ${i}`);
}
log('concurrent view creation ordered');

// 6. Server-side model snapshot is the merged result
const model1 = await api(`/api/projects/${project.id}/model`, { token: a.token });
assert(model1.seq === 5, `model seq expected 5, got ${model1.seq}`);
assert(model1.model.elements[idE1].name === 'Actor One (A)', 'name patch applied');
assert(model1.model.elements[idE1].documentation === 'doc (B)', 'documentation patch applied');
assert(model1.model.views[idViewA] && model1.model.views[idViewB], 'both views exist');
log('merged model persisted (seq 5)');

// 7. Viewer cannot edit
const wsC = await Client.connect(c.token, project.id);
const snapC = await wsC.waitFor((m) => m.type === 'snapshot', 'C snapshot');
assert(snapC.role === 'VIEWER', 'C role VIEWER');
wsC.send(batch([{ op: 'set', kind: 'element', id: idEvil, data: { type: 'goal', name: 'Evil' } }]));
const errorOnC = await wsC.waitFor((m) => m.type === 'error', 'C error');
assert(errorOnC.message.length > 0, 'viewer gets error');
const model2 = await api(`/api/projects/${project.id}/model`, { token: a.token });
assert(model2.seq === 5 && !model2.model.elements[idEvil], 'viewer edit rejected, seq unchanged');
log('viewer edit rejected');

// 7b. Import / export .archimate
const exportInit = await fetch(`${base}/api/projects/${project.id}/export`, {
  headers: { Authorization: `Bearer ${a.token}` },
});
assert(exportInit.ok, 'export before import returns 200');
assert((exportInit.headers.get('content-type') || '').includes('xml'), 'export content-type is xml');
assert((exportInit.headers.get('content-disposition') || '').includes('.archimate'), 'export filename');
const exportedInitial = await exportInit.text();
assert(exportedInitial.includes('<archimate:model'), 'export root element');
assert(exportedInitial.includes('xsi:type="archimate:BusinessActor"'), 'export element type');
assert(exportedInitial.includes('Actor One (A)'), 'export element name');
log('export produces .archimate XML');

const viewerImport = await fetch(`${base}/api/projects/${project.id}/import`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/xml' },
  body: exportedInitial,
});
assert(viewerImport.status === 403, `viewer import must be 403, got ${viewerImport.status}`);
log('viewer import forbidden');

const importXml = `<?xml version="1.0" encoding="UTF-8"?>
<archimate:model xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:archimate="http://www.archimatetool.com/archimate" name="Imported Model" id="imp-model-1" version="5.0.2">
  <folder name="Business" id="imp-f1" type="business">
    <element xsi:type="archimate:BusinessActor" id="imp-a" name="Imported Actor">
      <documentation>Actor from file</documentation>
      <property key="team" value="import"/>
    </element>
    <element xsi:type="archimate:BusinessProcess" id="imp-p" name="Imported Process"/>
  </folder>
  <folder name="Relations" id="imp-f2" type="relations">
    <element xsi:type="archimate:ServingRelationship" id="imp-r" source="imp-a" target="imp-p"/>
  </folder>
  <folder name="Views" id="imp-f3" type="diagrams">
    <element xsi:type="archimate:ArchimateDiagramModel" id="imp-v" name="Imported View">
      <child xsi:type="archimate:DiagramObject" id="imp-n1" archimateElement="imp-a">
        <bounds x="40" y="40" width="140" height="60"/>
        <sourceConnection xsi:type="archimate:Connection" id="imp-c" source="imp-n1" target="imp-n2" archimateRelationship="imp-r"/>
      </child>
      <child xsi:type="archimate:DiagramObject" id="imp-n2" archimateElement="imp-p" targetConnections="imp-c">
        <bounds x="240" y="40" width="140" height="60"/>
      </child>
    </element>
  </folder>
  <purpose>Imported purpose</purpose>
</archimate:model>`;

const importRes = await fetch(`${base}/api/projects/${project.id}/import`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/xml' },
  body: importXml,
});
const importData = await importRes.json();
assert(importRes.ok, `import ok: ${JSON.stringify(importData)}`);
assert(importData.seq === 6, `import seq expected 6, got ${importData.seq}`);
assert(importData.elements === 2 && importData.relationships === 1 && importData.views === 1, 'import counts');
assert(Array.isArray(importData.warnings) && importData.warnings.length === 0, 'import has no warnings');
const replacedOnB = await wsB.waitFor((m) => m.type === 'modelReplaced' && m.seq === 6, 'B receives modelReplaced');
const replacedView = Object.values(replacedOnB.model.views).find((v) => v.name === 'Imported View');
assert(replacedView && Object.values(replacedView.nodes).some((n) => n.w === 140), 'modelReplaced carries model');
await wsA.waitFor((m) => m.type === 'modelReplaced' && m.seq === 6, 'A receives modelReplaced');
const modelAfterImport = await api(`/api/projects/${project.id}/model`, { token: a.token });
assert(modelAfterImport.seq === 6, 'seq is 6 after import');
assert(modelAfterImport.model.meta.name === 'Imported Model', 'model name imported');
const importedActor = Object.values(modelAfterImport.model.elements).find((e) => e.name === 'Imported Actor');
assert(importedActor && importedActor.documentation === 'Actor from file', 'element imported');
const importedRelationship = Object.values(modelAfterImport.model.relationships).find((r) => r.type === 'serving');
assert(importedRelationship, 'relationship type imported');
const importedView = Object.values(modelAfterImport.model.views).find((v) => v.name === 'Imported View');
const importedEdge = importedView && Object.values(importedView.edges).find((e) => e.relationshipId === importedRelationship.id);
assert(importedEdge, 'connection imported');
assert(!modelAfterImport.model.elements[idE1], 'old model replaced');
log('import replaces model and is broadcast to all clients');

const exportAfter = await fetch(`${base}/api/projects/${project.id}/export`, {
  headers: { Authorization: `Bearer ${a.token}` },
});
const exportedAfter = await exportAfter.text();
assert(exportAfter.ok, 'export after import returns 200');
assert(exportedAfter.includes('xsi:type="archimate:ServingRelationship"'), 'exported relationship type');
assert(exportedAfter.includes('name="Imported Actor"'), 'exported imported element');
assert(exportedAfter.includes(`archimateRelationship="id-${importedRelationship.id.replaceAll('-', '')}"`), 'exported connection relation');

const reimportRes = await fetch(`${base}/api/projects/${project.id}/import`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/xml' },
  body: exportedAfter,
});
const reimportData = await reimportRes.json();
assert(reimportRes.ok, `reimport ok: ${JSON.stringify(reimportData)}`);
assert(reimportData.seq === 7, `reimport seq expected 7, got ${reimportData.seq}`);
assert(reimportData.elements === 2 && reimportData.relationships === 1 && reimportData.views === 1, 'roundtrip counts');
await wsB.waitFor((m) => m.type === 'modelReplaced' && m.seq === 7, 'B receives modelReplaced after reimport');
log('export -> import roundtrip works');

// 8. Removing a member kicks their session
await api(`/api/projects/${project.id}/members/${c.user.id}`, { method: 'DELETE', token: a.token });
const kickedC = await wsC.waitFor((m) => m.type === 'kicked', 'C kicked', 8000);
assert(kickedC.reason.length > 0, 'kick reason');
log('removed member kicked:', kickedC.reason);

// 9. Invalid primitive is rejected atomically and does not change state
wsA.send(batch([
  { op: 'set', kind: 'element', id: idTemp, data: { type: 'goal', name: 'Temp' } },
  { op: 'unknown-op', kind: 'element', id: 'x', data: {} },
]));
const errorA = await wsA.waitFor((m) => m.type === 'error' && m.clientOpId, 'A error');
assert(errorA.message, 'invalid batch error');
const model3 = await api(`/api/projects/${project.id}/model`, { token: a.token });
assert(model3.seq === 7 && !model3.model.elements[idTemp], 'invalid batch is atomic');
log('invalid batch rejected atomically');

// 10. Password change
const userD = { username: `dave_${suffix}`, password: 'secret123', displayName: 'Dave' };
const d = await api('/api/auth/register', { method: 'POST', body: userD });
const wrongCurrent = await fetch(`${base}/api/auth/password`, {
  method: 'PUT',
  headers: { Authorization: `Bearer ${d.token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ currentPassword: 'wrong', newPassword: 'newpass456' }),
});
assert(wrongCurrent.status === 400, `wrong current password rejected (got ${wrongCurrent.status})`);
const dOldToken = d.token;
const changed = await api('/api/auth/password', {
  method: 'PUT',
  token: d.token,
  body: { currentPassword: 'secret123', newPassword: 'newpass456' },
});
assert(changed.token && changed.user.username === userD.username, 'password change returns fresh token');
const oldMe = await fetch(`${base}/api/auth/me`, {
  headers: { Authorization: `Bearer ${dOldToken}` },
});
assert(oldMe.status === 401, `old token rejected after password change (got ${oldMe.status})`);
const newMe = await api('/api/auth/me', { token: changed.token });
assert(newMe.username === userD.username, 'fresh token works after password change');
d.token = changed.token;
const oldLogin = await fetch(`${base}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: userD.username, password: 'secret123' }),
});
assert(oldLogin.status === 401, `old password rejected after change (got ${oldLogin.status})`);
const newLogin = await api('/api/auth/login', {
  method: 'POST',
  body: { username: userD.username, password: 'newpass456' },
});
assert(newLogin.user.username === userD.username && newLogin.token, 'new password login works');
log('password change rotates token and revokes existing sessions');

// 11. Invite links
const inviteViewer = await api(`/api/projects/${project.id}/invites`, {
  method: 'POST',
  token: a.token,
  body: { role: 'VIEWER', expiresInDays: 7 },
});
assert(inviteViewer.token && inviteViewer.role === 'VIEWER' && inviteViewer.expiresAt, 'viewer invite created');
const inviteEditor = await api(`/api/projects/${project.id}/invites`, {
  method: 'POST',
  token: a.token,
  body: { role: 'EDITOR', expiresInDays: null },
});
assert(inviteEditor.expiresAt == null, 'invite without expiry created');
const inviteList = await api(`/api/projects/${project.id}/invites`, { token: a.token });
assert(
  inviteList.some((invite) => invite.token === inviteViewer.token) &&
    inviteList.some((invite) => invite.token === inviteEditor.token),
  'owner lists invites',
);
const forbiddenInvite = await fetch(`${base}/api/projects/${project.id}/invites`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${b.token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ role: 'EDITOR', expiresInDays: 7 }),
});
assert(forbiddenInvite.status === 403, `editor cannot create invite (got ${forbiddenInvite.status})`);

const acceptedEditor = await api(`/api/invites/${inviteEditor.token}/accept`, { method: 'POST', token: d.token });
assert(acceptedEditor.projectId === project.id && acceptedEditor.role === 'EDITOR', 'invite accepted as editor');
const dProject = await api(`/api/projects/${project.id}`, { token: d.token });
assert(dProject.project.role === 'EDITOR', 'invited user is a project editor');
await api(`/api/projects/${project.id}/model`, { token: d.token });
const acceptedAgain = await api(`/api/invites/${inviteEditor.token}/accept`, { method: 'POST', token: d.token });
assert(acceptedAgain.role === 'EDITOR', 'accept is idempotent for an existing member');

const userE = { username: `eve_${suffix}`, password: 'secret123', displayName: 'Eve' };
const e = await api('/api/auth/register', { method: 'POST', body: userE });
const acceptedViewer = await api(`/api/invites/${inviteViewer.token}/accept`, { method: 'POST', token: e.token });
assert(acceptedViewer.role === 'VIEWER', 'viewer invite accepted');

await api(`/api/projects/${project.id}/invites/${inviteEditor.token}`, { method: 'DELETE', token: a.token });
const revokedAccept = await fetch(`${base}/api/invites/${inviteEditor.token}/accept`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${b.token}` },
});
assert(revokedAccept.status === 404, `revoked invite cannot be accepted (got ${revokedAccept.status})`);
const unknownAccept = await fetch(`${base}/api/invites/nonexistent-token/accept`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${b.token}` },
});
assert(unknownAccept.status === 404, `unknown invite cannot be accepted (got ${unknownAccept.status})`);
log('invite links: create, list, roles, accept, idempotency, revoke');

// 12. Login rate limiting
const userF = { username: `frank_${suffix}`, password: 'secret123', displayName: 'Frank' };
await api('/api/auth/register', { method: 'POST', body: userF });
for (let i = 0; i < 10; i += 1) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: userF.username, password: 'wrong' }),
  });
  assert(res.status === 401, `failed login attempt ${i + 1} returns 401 (got ${res.status})`);
}
const blockedLogin = await fetch(`${base}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: userF.username, password: userF.password }),
});
assert(blockedLogin.status === 429, `login is rate-limited after failures (got ${blockedLogin.status})`);
const unaffectedLogin = await api('/api/auth/login', {
  method: 'POST',
  body: { username: userD.username, password: 'newpass456' },
});
assert(unaffectedLogin.token, 'rate limit applies per username');
log('login rate limiting blocks repeated failures');

// 13. Audit log
const auditA = await api(`/api/projects/${project.id}/audit?limit=200`, { token: a.token });
assert(Array.isArray(auditA) && auditA.length > 0, 'audit log returns entries');
const auditActions = new Set(auditA.map((entry) => entry.action));
for (const expected of ['project.created', 'member.added', 'invite.created', 'invite.accepted', 'invite.revoked', 'model.imported']) {
  assert(auditActions.has(expected), `audit log contains ${expected}`);
}
const memberEntry = auditA.find((entry) => entry.action === 'member.added');
assert(memberEntry.username && memberEntry.details && memberEntry.details.username, 'audit entry has actor and details');
const auditAfterImport = auditA.find((entry) => entry.action === 'model.imported');
assert(auditAfterImport.details && auditAfterImport.details.elements === 2, 'audit stores import details');
const forbiddenAudit = await fetch(`${base}/api/projects/${project.id}/audit`, {
  headers: { Authorization: `Bearer ${b.token}` },
});
assert(forbiddenAudit.status === 403, `non-owner cannot read audit log (got ${forbiddenAudit.status})`);
log('audit log records project actions and is owner-only');

// 14. Journal compaction (owner only)
const compactResult = await api(`/api/projects/${project.id}/compact`, {
  method: 'POST',
  token: a.token,
  body: { keep: 2 },
});
assert(compactResult.removed > 0 && compactResult.remaining <= 2, `journal compacted (${JSON.stringify(compactResult)})`);
const modelAfterCompact = await api(`/api/projects/${project.id}/model`, { token: a.token });
assert(modelAfterCompact.seq === 7, 'snapshot and sequence are untouched by compaction');
const compactForbidden = await fetch(`${base}/api/projects/${project.id}/compact`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${b.token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ keep: 2 }),
});
assert(compactForbidden.status === 403, `non-owner cannot compact journal (got ${compactForbidden.status})`);
const auditAfterCompact = await api(`/api/projects/${project.id}/audit`, { token: a.token });
assert(auditAfterCompact.some((entry) => entry.action === 'history.compacted'), 'compaction is audited');
log('model_ops journal compaction is owner-only and audited');

// 15. Static SPA routes
for (const path of ['/', '/login', '/projects', `/project/${project.id}`, '/invite/some-token']) {
  const response = await fetch(`${base}${path}`);
  const html = await response.text();
  assert(response.ok && html.includes('<div id="root">'), `SPA route ${path} serves index.html`);
}
log('SPA routes served');

wsA.close();
wsB.close();
wsC.close();
console.log('\nALL E2E CHECKS PASSED');
