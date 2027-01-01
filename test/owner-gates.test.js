/**
 * COMP-DOGFOOD-OWNER-QUEUE-1: the owner's open questions are ONE list (lib/owner-gates.js), shown the same by the MCP
 * gate tools, the cockpit's queue panel (GET /api/fleet, GET /api/fleet/owner-gates) and the day ribbon (ownerWaits).
 *
 * The queue is a scratch copy built from three made-up rows in the shape of owner-queue.jsonl (one ask, one security row,
 * one answered). The REAL `~/.claude/scripts/owner_queue.py` closes
 * rows in that scratch file only (`--file`), with HOME, the notify spool and the chat outbox all in the scratch dir.
 */
import './helpers/git-env-scrub.js';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OWNER_QUEUE_PY = join(homedir(), '.claude', 'scripts', 'owner_queue.py');
const SCRATCH = mkdtempSync(join(tmpdir(), 'owner-gates-'));
const QUEUE = join(SCRATCH, 'owner-queue.jsonl');
const TARGET = join(SCRATCH, 'workspace');
const HOME = join(SCRATCH, 'home');
const OUTBOX = join(SCRATCH, 'outbox');
for (const d of [join(TARGET, '.compose', 'data'), HOME, OUTBOX]) mkdirSync(d, { recursive: true });
writeFileSync(join(TARGET, '.compose', 'compose.json'), JSON.stringify({ version: 2, capabilities: { lifecycle: true } }));

const SAVED = {};
const ENV = {
  COMPOSE_TARGET: TARGET,
  COMPOSE_EVIDENCE_STORE: join(SCRATCH, 'evidence.jsonl'),
  COMPOSE_OWNER_QUEUE_FILE: QUEUE,
  COMPOSE_FLEET_OWNER_QUEUE: OWNER_QUEUE_PY,
  COMPOSE_SESSION_NAME: 'owner-chat', // the default allow list of an owner gate answer (COMP-DOGFOOD-OWNER-GATE-SESSION-1)
  HOME,
  NOTIFY_SPOOL: join(SCRATCH, 'notify-spool.jsonl'),
  NOTIFY_CLIENT_LOG: join(SCRATCH, 'notify-client.log'),
  OWNER_QUEUE_OUTBOX: OUTBOX,
  OWNER_QUEUE_NOTIFIER: '/usr/bin/true',
  OPS_COMMIT_ON_WRITE: '0',
  // A close otherwise leaves a detached process writing into SCRATCH while after() removes it.
  OWNER_QUEUE_AFTER_CLOSE: 'inline',
};
for (const [k, v] of Object.entries(ENV)) { SAVED[k] = process.env[k]; process.env[k] = v; }
for (const k of ['SM_OWNER_QUEUE', 'COMPOSE_RIBBON_OWNER_QUEUE', 'COMPOSE_GATE_TIMEOUT']) { SAVED[k] = process.env[k]; delete process.env[k]; }

const { withProjectContext } = await import(`${REPO_ROOT}/server/project-root.js`);
const og = await import(`${REPO_ROOT}/lib/owner-gates.js`);
const tools = await import(`${REPO_ROOT}/server/compose-mcp-tools.js`);
const { attachFleetRoutes, resolveFleetReaders } = await import(`${REPO_ROOT}/server/fleet-routes.js`);
const { ownerWaits } = await import(`${REPO_ROOT}/server/ribbon-routes.js`);
const { ownerAsks } = await import(`${REPO_ROOT}/src/components/cockpit/notify/notifyLogic.js`);
const { readEvidence } = await import(`${REPO_ROOT}/lib/evidence.js`);

// Three made-up rows in the shape of owner-queue.jsonl.
const ASK = {
  id: 'SAMPLE-DEPLOY-FALLBACK', by: 'main-coord',
  text: 'The fix for the sample crash is merged at main 0f1e2d3c4b5a but NOT live. If the deploy has not run by the time you read this, you can start it by hand on <HOST>.',
  ts: 1793740674.390678, status: 'open', answer: null, unit: 'PENCIL-GRAVEL-KITTEN-FLOWER-1', post_id: 'ops.ask:SAMPLE-DEPLOY-FALLBACK',
  options: [{ value: 'a', label: 'wait for the deploy (recommended)' }, { value: 'b', label: "I'll start it by hand" }], severity: 'warn',
};
const SECURITY = {
  id: 'SAMPLE-TAB-KEY', by: 'main-coord',
  text: 'CREDENTIAL (owner-only, not applied): the sample tab is hidden because the config has no block for it. Fix: add the block and name the variable that holds its key.',
  ts: 1793377111.830015, status: 'open', answer: null,
};
const ANSWERED_OPEN = {
  id: 'ENGINE-RADISH-1-subscribe', by: 'notify-phone',
  text: 'Phone push: install the sample app and subscribe it to server <SERVER>, topic <TOPIC>.',
  ts: 1793608855.616723, status: 'open', answer: null, post_id: 'ops.ask:ENGINE-RADISH-1-subscribe',
  options: [{ value: 'android', label: 'Subscribed, Android' }, { value: 'iphone', label: 'Subscribed, iPhone' }, { value: 'later', label: 'Not yet' }],
  severity: 'info',
};
const ANSWERED = { ...ANSWERED_OPEN, status: 'closed', answer: 'later', closed_ts: 1793692696.067478, answer_channel: 'chat:owner-chat' };
// owner_queue.py writes `json.dumps(record)`: ", " and ": " separators.
const pyLine = (r) => JSON.stringify(r).replace(/","/g, '", "').replace(/":/g, '": ').replace(/,"/g, ', "');
const seedQueue = () => writeFileSync(QUEUE, [ASK, SECURITY, ANSWERED_OPEN, ANSWERED].map(pyLine).join('\n') + '\n');
const records = () => readFileSync(QUEUE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const OPEN_IDS = ['owner:SAMPLE-TAB-KEY', 'owner:SAMPLE-DEPLOY-FALLBACK']; // security first, then oldest first

const MIN = 60_000;
function seedVision(now) {
  const gate = (id, createdAt) => ({ id, flowId: 'f', stepId: id, round: 1, itemId: null, status: 'pending', createdAt: new Date(createdAt).toISOString() });
  writeFileSync(join(TARGET, '.compose', 'data', 'vision-state.json'), JSON.stringify({
    items: [], connections: [], gates: [gate('compose-old', now - 31 * MIN), gate('compose-new', now - MIN)],
  }));
}

const FIX = join(REPO_ROOT, 'test', 'fixtures', 'fleet');
async function withFleet(fn) {
  const env = {
    PATH: process.env.PATH, HOME, COMPOSE_OWNER_QUEUE_FILE: QUEUE,
    COMPOSE_FLEET_PYTHON: process.execPath, COMPOSE_FLEET_SM_STATUS: join(FIX, 'sm-status.mjs'),
    COMPOSE_FLEET_STRATUM_BIN: join(FIX, 'stratum.mjs'), COMPOSE_FLEET_CADENCE_SHADOW: join(FIX, 'shadow.jsonl'),
  };
  const app = express();
  attachFleetRoutes(app, { env, readers: resolveFleetReaders(env), cadenceHandler: () => null, warn: () => {}, info: () => {} });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const get = async (p) => (await fetch(`http://127.0.0.1:${server.address().port}${p}`)).json();
  try { return await fn(get); } finally { await new Promise((r) => server.close(r)); }
}

before(() => { seedQueue(); seedVision(Date.now()); });
after(() => {
  for (const [k, v] of Object.entries(SAVED)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  rmSync(SCRATCH, { recursive: true, force: true });
});

describe('owner gates: one list on every surface', () => {
  it('the server function, get_pending_gates, the panel routes and the ribbon return the same 2 open gates', async () => {
    const list = og.readOwnerGates({ file: QUEUE, warn: () => {} });
    assert.equal(list.unreadable, undefined);
    assert.deepEqual(list.gates.map((g) => g.id), OPEN_IDS);
    for (const g of list.gates) assert.deepEqual(og.validateOwnerGate(g), { ok: true, errors: [] });
    const ask = list.gates.find((g) => g.qid === 'SAMPLE-DEPLOY-FALLBACK');
    assert.deepEqual(ask.options, [{ key: 'a', label: 'wait for the deploy (recommended)' }, { key: 'b', label: "I'll start it by hand" }]);
    assert.equal(ask.version, '1793740674.390678');
    assert.equal(list.gates[0].group, 'security');

    const mcp = tools.toolGetPendingGates({});
    assert.deepEqual(mcp.gates.filter((g) => g.kind === 'owner').map((g) => g.id), OPEN_IDS);
    assert.equal(mcp.owner_gates.count, 2);

    await withFleet(async (get) => {
      const route = await get('/api/fleet/owner-gates');
      assert.deepEqual(route.gates.map((g) => g.id), OPEN_IDS);
      const queue = (await get('/api/fleet')).sources.sm_status.value.queue;
      assert.equal(queue.source, 'owner-gates');
      assert.equal(ownerAsks(queue.value).n, 2);
      assert.deepEqual(ownerAsks(queue.value).rows.map((r) => r.id), OPEN_IDS.map((id) => id.slice(6)));
    });

    const now = Date.now();
    const ribbon = ownerWaits({ queue: records(), lanes: ['ops'], from: now - 60 * MIN, to: now, now });
    assert.deepEqual(ribbon.open.map((r) => r.id).sort(), OPEN_IDS.map((id) => id.slice(6)).sort());
    assert.equal(ownerAsks(ribbon.open).n, 2);
  });

  it('B-OG: a question says what it rests on and whose work waits for the answer, or that nobody recorded it', () => {
    const root = join(SCRATCH, 'ops');
    const unit = join(root, 'units', ASK.unit);
    mkdirSync(join(root, 'coordination'), { recursive: true });
    mkdirSync(unit, { recursive: true });
    for (const f of ['brief.md', 'report.md', 'run.log']) writeFileSync(join(unit, f), 'x');
    const file = join(root, 'coordination', 'owner-queue.jsonl');
    const rows = [ASK, { ...ASK, id: 'NAMED', evidence: ['units/X/probe.txt'] }, { ...ASK, id: 'NO-UNIT', unit: undefined, by: undefined },
      { ...ASK, id: 'NO-FOLDER', unit: 'GONE-1' }, { ...ASK, id: 'ODD', unit: '../coordination' }];
    writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const { gates } = og.readOwnerGates({ file, warn: () => {} });
    const of = (qid) => gates.find((g) => g.qid === qid);
    assert.equal(gates.length, rows.length, 'none fails the contract');
    assert.deepEqual(of(ASK.id).evidence, [`units/${ASK.unit}/brief.md`, `units/${ASK.unit}/report.md`]);
    assert.deepEqual(of(ASK.id).handoff, { unit: ASK.unit, session: 'main-coord' });
    assert.deepEqual(of('NAMED').evidence, ['units/X/probe.txt'], 'what the asker named goes first');
    assert.deepEqual([of('NO-UNIT').evidence, of('NO-UNIT').handoff], ['not recorded', 'not recorded']);
    assert.equal(of('NO-FOLDER').evidence, 'not recorded');
    assert.equal(of('ODD').evidence, 'not recorded');
  });

  it('an owner gate is still pending after 31 minutes, a Compose gate is not', () => {
    const now = Date.now();
    const gates = tools.toolGetPendingGates({}).gates;
    assert.deepEqual(gates.filter((g) => g.kind !== 'owner').map((g) => g.id), ['compose-new']);
    const owner = og.readOwnerGates({ file: QUEUE, now: ASK.ts * 1000 + 31 * MIN, warn: () => {} }).gates;
    assert.ok(owner.some((g) => g.qid === 'SAMPLE-DEPLOY-FALLBACK' && g.age_s >= 31 * 60));
    for (const g of owner) assert.equal(og.isComposeGateExpired(g, now, 30 * MIN), false);
    assert.equal(og.isComposeGateExpired({ status: 'pending', createdAt: new Date(now - 31 * MIN).toISOString() }, now, 30 * MIN), true);
  });

  it('approve_gate owner:<qid> option=<key> closes the row once; the old version is then refused OWNER_GATE_STALE', { skip: !existsSync(OWNER_QUEUE_PY) && 'owner_queue.py absent' }, async () => {
    const { version } = og.readOwnerGates({ file: QUEUE, warn: () => {} }).gates.find((g) => g.qid === 'SAMPLE-DEPLOY-FALLBACK');
    await assert.rejects(tools.toolApproveGate({ gateId: 'owner:SAMPLE-DEPLOY-FALLBACK', option: 'z', version }), /^Error: OWNER_GATE_OPTION/);
    await assert.rejects(tools.toolApproveGate({ gateId: 'owner:SAMPLE-TAB-KEY', option: 'a' }), /^Error: OWNER_GATE_OPTION: .*no options/);
    await assert.rejects(tools.toolApproveGate({ gateId: 'owner:SAMPLE-DEPLOY-FALLBACK', option: 'a', version: '1.5' }), /^Error: OWNER_GATE_STALE: .*re-asked/);
    assert.equal(records().length, 4, 'no refusal wrote anything');

    const r = await tools.toolApproveGate({ gateId: 'owner:SAMPLE-DEPLOY-FALLBACK', option: 'a', version });
    const answer = 'OWNER (via mcp): (a) wait for the deploy (recommended)';
    assert.equal(r.closed, true);
    assert.equal(r.answer, answer);
    const closes = records().filter((x) => x.id === 'SAMPLE-DEPLOY-FALLBACK' && x.status === 'closed');
    assert.equal(closes.length, 1);
    assert.equal(closes[0].answer, answer);
    assert.equal(closes[0].answer_channel, 'mcp');
    // the receipt: a log receipt on the line the close wrote, minted after it
    assert.match(r.evidence_id, /^ev:[0-9a-f]{16}$/, JSON.stringify(r));
    const rec = readEvidence(r.evidence_id);
    assert.equal(rec.evidence.kind, 'log');
    assert.equal(rec.evidence.path, QUEUE);
    assert.ok(rec.evidence.line.includes(answer));
    assert.deepEqual(rec.subject, { tool: 'approve_gate', gate: 'owner:SAMPLE-DEPLOY-FALLBACK', outcome: 'a' });
    assert.ok(Date.parse(rec.checked_at) >= closes[0].closed_ts * 1000 - 1000);

    await assert.rejects(tools.toolApproveGate({ gateId: 'owner:SAMPLE-DEPLOY-FALLBACK', option: 'b', version }), /^Error: OWNER_GATE_STALE: .*already answered in mcp/);
    assert.equal(records().filter((x) => x.id === 'SAMPLE-DEPLOY-FALLBACK' && x.status === 'closed').length, 1, 'still one close');
    assert.deepEqual(og.readOwnerGates({ file: QUEUE, warn: () => {} }).gates.map((g) => g.id), ['owner:SAMPLE-TAB-KEY']);
    seedQueue();
  });

  it('an unreadable queue gives a WARNING and unreadable: true, never an empty list', async () => {
    const warns = [];
    const missing = join(SCRATCH, 'no-such-queue.jsonl');
    const r = og.readOwnerGates({ file: missing, warn: (m) => warns.push(m) });
    assert.equal(r.unreadable, true);
    assert.equal(r.gates, null);
    assert.equal(r.count, null);
    assert.match(warns.join('\n'), /WARNING owner queue .* unreadable \(ENOENT\).*unknown, not zero/);
    assert.equal(og.panelOf(r).value, null);
    assert.equal(ownerAsks(og.panelOf(r).value), null, 'the cockpit shows unknown, not zero');

    process.env.COMPOSE_OWNER_QUEUE_FILE = missing;
    try {
      const mcp = tools.toolGetPendingGates({});
      assert.equal(mcp.owner_gates.unreadable, true);
      assert.deepEqual(mcp.gates.map((g) => g.id), ['compose-new']);
    } finally { process.env.COMPOSE_OWNER_QUEUE_FILE = QUEUE; }
  });

  it('the read-only CLI prints the same list', () => {
    const run = spawnSync(process.execPath, [join(REPO_ROOT, 'lib', 'owner-gates-cli.js'), 'list', '--file', QUEUE], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout).gates.map((g) => g.id), OPEN_IDS);
    const bad = spawnSync(process.execPath, [join(REPO_ROOT, 'lib', 'owner-gates-cli.js'), 'list', '--file', join(SCRATCH, 'nope.jsonl')], { encoding: 'utf8' });
    assert.equal(bad.status, 2);
    assert.equal(JSON.parse(bad.stdout).unreadable, true);
  });
});

/** Every file an owner-gate close could write: queue, notify spool, evidence store and each outbox file, with contents. */
const channelFiles = () => {
  const out = {};
  for (const f of [QUEUE, process.env.NOTIFY_SPOOL, process.env.COMPOSE_EVIDENCE_STORE]) out[f] = existsSync(f) ? readFileSync(f, 'utf8') : null;
  for (const f of existsSync(OUTBOX) ? readdirSync(OUTBOX).sort() : []) out[join(OUTBOX, f)] = readFileSync(join(OUTBOX, f), 'utf8');
  return out;
};

// COMP-DOGFOOD-OWNER-GATE-SESSION-1: only an allow-listed session (default owner-chat) answers an owner question through MCP.
describe('owner gate answers: who may speak for the owner', () => {
  const GATE = 'owner:SAMPLE-DEPLOY-FALLBACK';
  const evidenceText = () => (existsSync(process.env.COMPOSE_EVIDENCE_STORE) ? readFileSync(process.env.COMPOSE_EVIDENCE_STORE, 'utf8') : '');
  const asSession = async (name, fn) => {
    const saved = process.env.COMPOSE_SESSION_NAME;
    if (name === null) delete process.env.COMPOSE_SESSION_NAME; else process.env.COMPOSE_SESSION_NAME = name;
    try { return await fn(); } finally { process.env.COMPOSE_SESSION_NAME = saved; }
  };
  const gateVersion = () => og.readOwnerGates({ file: QUEUE, warn: () => {} }).gates.find((g) => g.id === GATE).version;

  it('a lane lead session (forge-main) is refused: OWNER_GATE_SESSION, the queue row untouched, no receipt', async () => {
    seedQueue();
    const queueBefore = readFileSync(QUEUE, 'utf8');
    const evBefore = evidenceText();
    const channelsBefore = channelFiles();
    await asSession('forge-main', () => assert.rejects(
      tools.toolApproveGate({ gateId: GATE, option: 'a', version: gateVersion() }),
      (e) => e.code === 'OWNER_GATE_SESSION' && /"forge-main"/.test(e.message) && /\bowner-chat\b/.test(e.message)));
    assert.equal(readFileSync(QUEUE, 'utf8'), queueBefore, 'the queue file is byte-identical');
    assert.equal(evidenceText(), evBefore, 'no receipt was minted');
    assert.deepEqual(channelFiles(), channelsBefore, 'the spool and every outbox file are byte-identical too');
  });

  it('an unnamed session is refused and the message says unnamed', async () => {
    seedQueue();
    const queueBefore = readFileSync(QUEUE, 'utf8');
    const channelsBefore = channelFiles();
    await asSession(null, () => assert.rejects(
      tools.toolApproveGate({ gateId: GATE, option: 'a', version: gateVersion() }),
      (e) => e.code === 'OWNER_GATE_SESSION' && /unnamed/.test(e.message)));
    assert.equal(readFileSync(QUEUE, 'utf8'), queueBefore);
    assert.deepEqual(channelFiles(), channelsBefore, 'queue, spool, outbox files and evidence store are byte-identical');
  });

  it('owner-chat (the default allow list) closes the row and the result names the relaying session', async () => {
    seedQueue();
    const r = await asSession('owner-chat', () => tools.toolApproveGate({ gateId: GATE, option: 'a', version: gateVersion() }));
    assert.equal(r.closed, true);
    assert.equal(r.relayed_by, 'owner-chat');
    assert.equal(records().filter((x) => x.id === 'SAMPLE-DEPLOY-FALLBACK' && x.status === 'closed').length, 1);
    assert.equal(readEvidence(r.evidence_id).evidence.by, 'owner-chat', 'the receipt names the session');
    seedQueue();
  });

  it('ownerGateSessions in the startup root\'s .compose/compose.json replaces the default list', async () => {
    seedQueue();
    const policyFile = join(TARGET, '.compose', 'compose.json');
    const original = readFileSync(policyFile, 'utf8');
    writeFileSync(policyFile, JSON.stringify({ ...JSON.parse(original), ownerGateSessions: ['forge-main'] }));
    try {
      const channelsBefore = channelFiles();
      await asSession('owner-chat', () => assert.rejects(
        tools.toolApproveGate({ gateId: GATE, option: 'a', version: gateVersion() }), (e) => e.code === 'OWNER_GATE_SESSION'));
      assert.deepEqual(channelFiles(), channelsBefore, 'queue, spool, outbox files and evidence store are byte-identical');
      const r = await asSession('forge-main', () => tools.toolApproveGate({ gateId: GATE, option: 'a', version: gateVersion() }));
      assert.equal(r.closed, true);
      assert.equal(r.relayed_by, 'forge-main');
    } finally { writeFileSync(policyFile, original); }
    seedQueue();
  });

  it('a malformed ownerGateSessions falls back to the default with a WARNING, never to "anyone"', () => {
    const warns = [];
    assert.deepEqual(og.ownerGateSessions({}), ['owner-chat']);
    assert.deepEqual(og.ownerGateSessions(null), ['owner-chat']);
    assert.deepEqual(og.ownerGateSessions({ ownerGateSessions: 'forge-main' }, (m) => warns.push(m)), ['owner-chat']);
    assert.deepEqual(og.ownerGateSessions({ ownerGateSessions: ['a', 3, ''] }, (m) => warns.push(m)), ['a']);
    assert.equal(warns.length, 2);
    assert.match(warns.join('\n'), /WARNING ownerGateSessions/);
    assert.deepEqual(og.ownerGateSessions({ ownerGateSessions: [] }), [], 'an explicit empty list means nobody');
  });

  it('a Compose gate is not subject to the session check', async () => {
    await asSession('forge-main', async () => {
      try { await tools.toolApproveGate({ gateId: 'compose-new', outcome: 'revised' }); } catch (e) {
        assert.notEqual(e.code, 'OWNER_GATE_SESSION');
        assert.doesNotMatch(String(e.message), /OWNER_GATE_SESSION/);
      }
    });
  });
});

// COMP-DOGFOOD-OWNER-GATE-SESSION-1 fix r1: the allow list is read from the root the server started in, never from a
// workspace a caller can select (set_workspace) or a per-call project context.
describe('owner gate answers: the allow list comes from the startup root only', () => {
  const GATE = 'owner:SAMPLE-DEPLOY-FALLBACK';
  const LANE = join(TARGET, 'lane');
  const POLICY = join(TARGET, '.compose', 'compose.json');
  const BASE = { version: 2, workspaceId: 'ogs1-root', capabilities: { lifecycle: true, phaseScopedTools: true } };
  const policyOriginal = readFileSync(POLICY, 'utf8');
  const gateVersion = () => og.readOwnerGates({ file: QUEUE, warn: () => {} }).gates.find((g) => g.id === GATE).version;
  const setPolicy = (extra) => writeFileSync(POLICY, JSON.stringify({ ...BASE, ...extra }));
  const asForgeMain = async (fn) => {
    process.env.COMPOSE_SESSION_NAME = 'forge-main';
    try { return await fn(); } finally { process.env.COMPOSE_SESSION_NAME = 'owner-chat'; }
  };

  before(() => {
    mkdirSync(join(LANE, '.compose', 'data'), { recursive: true });
    writeFileSync(join(LANE, '.compose', 'compose.json'), JSON.stringify({ ...BASE, workspaceId: 'ogs1-lane', ownerGateSessions: ['forge-main'] }));
  });
  after(() => writeFileSync(POLICY, policyOriginal));

  it('F1: forge-main selects a workspace that lists it through set_workspace and is still refused, every channel byte-identical', async () => {
    setPolicy({});
    seedQueue();
    const cwd = process.cwd();
    process.chdir(TARGET);
    try {
      const sel = tools.toolSetWorkspace({ workspaceId: 'ogs1-lane' });
      assert.equal(sel.id, 'ogs1-lane');
      const before = channelFiles();
      await asForgeMain(() => assert.rejects(
        tools.toolApproveGate({ gateId: GATE, option: 'a', version: gateVersion() }),
        (e) => e.code === 'OWNER_GATE_SESSION'));
      assert.deepEqual(channelFiles(), before, 'queue, spool, outbox files and evidence store are byte-identical');
    } finally {
      tools.toolSetWorkspace({ workspaceId: 'ogs1-root' });
      process.chdir(cwd);
    }
  });

  it('a per-call project context that lists forge-main is ignored too', async () => {
    setPolicy({});
    seedQueue();
    const before = channelFiles();
    await withProjectContext({ targetRoot: LANE, dataDir: join(LANE, '.compose', 'data'), config: { ...BASE, ownerGateSessions: ['forge-main'] } },
      () => asForgeMain(() => assert.rejects(
        tools.toolApproveGate({ gateId: GATE, option: 'a', version: gateVersion() }), (e) => e.code === 'OWNER_GATE_SESSION')));
    assert.deepEqual(channelFiles(), before);
  });

  it('the startup root listing a name still allows it', async () => {
    setPolicy({ ownerGateSessions: ['forge-main'] });
    seedQueue();
    const r = await asForgeMain(() => tools.toolApproveGate({ gateId: GATE, option: 'a', version: gateVersion() }));
    assert.equal(r.closed, true);
    assert.equal(r.relayed_by, 'forge-main');
    setPolicy({});
    seedQueue();
  });

  it('decisionWriters says only how a ledger line is read: a session named there alone is still refused', async () => {
    setPolicy({ decisionWriters: ['forge-main'] });
    seedQueue();
    const before = channelFiles();
    await asForgeMain(() => assert.rejects(
      tools.toolApproveGate({ gateId: GATE, option: 'a', version: gateVersion() }), (e) => e.code === 'OWNER_GATE_SESSION'));
    assert.deepEqual(channelFiles(), before);
    const r = await tools.toolApproveGate({ gateId: GATE, option: 'a', version: gateVersion() });
    assert.equal(r.relayed_by, 'owner-chat', 'and the allow list is not narrowed by it');
    setPolicy({});
    seedQueue();
  });

  it('a malformed value at the startup root falls back to the default: forge-main refused, owner-chat allowed', async () => {
    setPolicy({ ownerGateSessions: 'forge-main' });
    seedQueue();
    const before = channelFiles();
    await asForgeMain(() => assert.rejects(
      tools.toolApproveGate({ gateId: GATE, option: 'a', version: gateVersion() }), (e) => e.code === 'OWNER_GATE_SESSION'));
    assert.deepEqual(channelFiles(), before);
    const r = await tools.toolApproveGate({ gateId: GATE, option: 'a', version: gateVersion() });
    assert.equal(r.relayed_by, 'owner-chat');
    setPolicy({});
    seedQueue();
  });
});
