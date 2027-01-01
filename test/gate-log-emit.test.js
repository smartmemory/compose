import path from 'node:path'; // r2: a gate decision names its project (deriveId of a bare tmp root = its basename)
/**
 * gate-log-emit.test.js — Integration: gate resolution → GateLogEntry + DecisionEvent.
 *
 * Covers:
 *   - emit-first-then-append (Decision 3): gate DecisionEvent emitted before log written
 *   - decision_event_id populated on success, null on emit-throw
 *   - featureless gates (no itemId): skipped (Decision 1b)
 *   - expired path is not logged (no gateResolved call = no log; tested as absence)
 *   - Schema validation: GateLogEntry + DecisionEvent[kind=gate]
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { withGateVersion } from './helpers/gate-answer.js';
import { writeActiveBuild } from '../lib/build-record.js';
import { appendBuildHistory } from '../lib/build-history.js';
import { answeredFirstLine } from '../src/lib/gateAnswered.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { VisionStore } = await import(`${REPO_ROOT}/server/vision-store.js`);
const { attachVisionRoutes } = await import(`${REPO_ROOT}/server/vision-routes.js`);
const { SchemaValidator } = await import(`${REPO_ROOT}/server/schema-validator.js`);
const { readGateLog } = await import(`${REPO_ROOT}/server/gate-log-store.js`);

const sv = new SchemaValidator();

// ── Setup / teardown ──────────────────────────────────────────────────────

function setup() {
  const tmp = mkdtempSync(join(tmpdir(), 'gate-emit-test-'));
  const dataDir = join(tmp, 'data');
  mkdirSync(dataDir, { recursive: true });

  // Use a per-test gate log path to isolate test state
  const gateLogPath = join(dataDir, 'gate-log.jsonl');
  process.env.COMPOSE_GATE_LOG = gateLogPath;

  const store = new VisionStore(dataDir);
  const broadcasts = [];
  const app = express();
  app.use(express.json());
  const vision = attachVisionRoutes(app, {
    store,
    scheduleBroadcast: () => {},
    broadcastMessage: (msg) => broadcasts.push(msg),
    projectRoot: tmp,
  });

  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ tmp, dataDir, gateLogPath, store, broadcasts, server, port, vision });
    });
  });
}

function teardown(ctx) {
  ctx.server.close();
  try { rmSync(ctx.tmp, { recursive: true, force: true }); } catch {}
  // Restore env
  delete process.env.COMPOSE_GATE_LOG;
}

async function post(port, pathUrl, body) {
  body = await withGateVersion(port, pathUrl, body);
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(
      { hostname: '127.0.0.1', port, path: pathUrl, method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } },
      (res) => {
        let buf = '';
        res.on('data', c => { buf += c; });
        res.on('end', () => {
          try { resolve({ status: res.statusCode, body: JSON.parse(buf) }); }
          catch { resolve({ status: res.statusCode, body: buf }); }
        });
      },
    );
    req.on('error', reject);
    req.end(data);
  });
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe('gate-log-emit — golden path', () => {
  let ctx;
  beforeEach(async () => { ctx = await setup(); });
  afterEach(() => teardown(ctx));

  test('resolve gate → GateLogEntry written + schema valid + DecisionEvent emitted with join key', async () => {
    // 1. Create an item + lifecycle
    const item = ctx.store.createItem({ type: 'feature', title: 'Gate emit test' });
    await post(ctx.port, `/api/vision/items/${item.id}/lifecycle/start`, { featureCode: 'COMP-GATELOG-TEST' });

    // 2. Create a gate
    const gateR = await post(ctx.port, '/api/vision/gates', {
      flowId: 'flow-1', stepId: 'design_gate', round: 1,
      itemId: item.id, fromPhase: 'blueprint', toPhase: 'plan',
    });
    assert.equal(gateR.status, 201, `gate create failed: ${JSON.stringify(gateR.body)}`);
    const gateId = gateR.body.id;

    ctx.broadcasts.length = 0;

    // 3. Resolve the gate with 'approve'
    const resolveR = await post(ctx.port, `/api/vision/gates/${gateId}/resolve`, { workspaceId: path.basename(ctx.tmp), outcome: 'approve' });
    assert.equal(resolveR.status, 200, `gate resolve failed: ${JSON.stringify(resolveR.body)}`);

    // 4. Assert GateLogEntry written to disk
    const entries = readGateLog({ logPath: ctx.gateLogPath });
    assert.equal(entries.length, 1, 'expected 1 gate log entry');
    const entry = entries[0];

    assert.equal(entry.gate_id, gateId, 'gate_id mismatch');
    assert.equal(entry.decision, 'approve', 'decision mismatch');
    assert.equal(entry.feature_code, 'COMP-GATELOG-TEST', 'feature_code mismatch');
    assert.ok(typeof entry.duration_to_decide_ms === 'number', 'duration_to_decide_ms must be number');

    // 5. Schema validate GateLogEntry
    const { valid: entryValid, errors: entryErrors } = sv.validate('GateLogEntry', entry);
    assert.equal(entryValid, true, `GateLogEntry schema invalid: ${JSON.stringify(entryErrors?.slice(0, 3))}`);

    // 6. Assert DecisionEvent[kind=gate] emitted with matching gate_log_entry_id
    const gateEvents = ctx.broadcasts.filter(b => b.type === 'decisionEvent' && b.event?.kind === 'gate');
    assert.equal(gateEvents.length, 1, `expected 1 gate DecisionEvent, got ${gateEvents.length}`);
    const event = gateEvents[0].event;

    assert.equal(event.feature_code, 'COMP-GATELOG-TEST', 'event.feature_code mismatch');
    assert.equal(event.metadata.gate_id, gateId, 'event.metadata.gate_id mismatch');
    assert.equal(event.metadata.decision, 'approve', 'event.metadata.decision mismatch');
    assert.equal(event.metadata.gate_log_entry_id, entry.id, 'gate_log_entry_id join key mismatch');

    // 7. Schema validate DecisionEvent
    const { valid: evValid, errors: evErrors } = sv.validate('DecisionEvent', event);
    assert.equal(evValid, true, `DecisionEvent schema invalid: ${JSON.stringify(evErrors?.slice(0, 3))}`);

    // 8. decision_event_id is back-populated on the entry
    assert.equal(entry.decision_event_id, event.id, 'decision_event_id back-pointer mismatch');
  });

  test('revise → interrupt in schema', async () => {
    const item = ctx.store.createItem({ type: 'feature', title: 'Revise test' });
    await post(ctx.port, `/api/vision/items/${item.id}/lifecycle/start`, { featureCode: 'COMP-GATELOG-REVISE' });
    const gateR = await post(ctx.port, '/api/vision/gates', {
      flowId: 'flow-2', stepId: 'plan_gate', round: 1,
      itemId: item.id, fromPhase: 'plan',
    });
    const gateId = gateR.body.id;

    await post(ctx.port, `/api/vision/gates/${gateId}/resolve`, { workspaceId: path.basename(ctx.tmp), outcome: 'revise' });

    const entries = readGateLog({ logPath: ctx.gateLogPath });
    const entry = entries.find(e => e.gate_id === gateId);
    assert.ok(entry, 'entry not found');
    assert.equal(entry.decision, 'interrupt', 'revise must map to interrupt');
  });

  test('the page closes its own questions after Stop, without touching the neighboring run', async () => {
    const item = ctx.store.createItem({ type: 'feature', title: 'Questions' });
    const ask = async (flowId, stepId) => (await post(ctx.port, '/api/vision/gates', {
      flowId, stepId, itemId: item.id, round: 1,
    })).body.id;
    const first = await ask('flow-own', 'second_opinion_gate');
    const second = await ask('flow-own', 'draft_patch_gate');
    const neighbor = await ask('flow-neighbor', 'second_opinion_gate');
    writeActiveBuild(ctx.dataDir, { featureCode: 'ASK', flowId: 'flow-own', status: 'aborted' });
    ctx.vision.closeGatesOf('flow-own', 'Stopped before an answer.', 'stopped');
    for (const id of [first, second]) {
      assert.equal(ctx.store.gates.get(id).closeReason, 'stopped');
      assert.equal(ctx.store.gates.get(id).resolvedBy, 'system');
      const reply = await post(ctx.port, '/api/vision/gates/' + id + '/resolve',
        { workspaceId: path.basename(ctx.tmp), outcome: 'approve' });
      assert.match(answeredFirstLine(reply.body), /Build stopped/);
      assert.doesNotMatch(answeredFirstLine(reply.body), /already answered/);
    }
    assert.equal(ctx.store.gates.get(neighbor).status, 'pending');
  });

  test('an archived interrupted run closes only its own open question before a late decision', async () => {
    const item = ctx.store.createItem({ type: 'feature', title: 'Old question' });
    const { body: gate } = await post(ctx.port, '/api/vision/gates', {
      flowId: 'flow-old', stepId: 'second_opinion_gate', round: 1, itemId: item.id,
    });
    const ended = { featureCode: 'OLD', workflow: 'bug-fix', status: 'aborted', flowId: 'flow-old' };
    appendBuildHistory(ctx.dataDir, { ...ended, completedAt: '2001-01-01T00:00:00Z' });
    ctx.vision.settleGates();
    assert.equal(ctx.store.gates.get(gate.id).status, 'pending');
    appendBuildHistory(ctx.dataDir, { ...ended, completedAt: new Date().toISOString() });
    const reply = await post(ctx.port, '/api/vision/gates/' + gate.id + '/resolve',
      { workspaceId: path.basename(ctx.tmp), outcome: 'approve' });
    assert.equal(reply.body.alreadyResolved, true);
    assert.equal(reply.body.closeReason, 'ended');
    assert.equal(ctx.store.gates.get(gate.id).resolvedBy, 'system');
    assert.equal(ctx.store.gates.get(gate.id).outcome, 'kill');
  });

  test('closing an unanswered approval records the stop without a decision event or a denial', async () => {
    const item = ctx.store.createItem({ type: 'feature', title: 'Stop test' });
    await post(ctx.port, `/api/vision/items/${item.id}/lifecycle/start`, { featureCode: 'COMP-GATELOG-STOP' });
    const { body: gate } = await post(ctx.port, '/api/vision/gates', {
      flowId: 'flow-stop', stepId: 'exec_gate', round: 1, itemId: item.id, fromPhase: 'execute',
    });
    const closure = {
      workspaceId: path.basename(ctx.tmp), outcome: 'kill', resolvedBy: 'system',
      comment: 'The build was stopped before an answer.', closeReason: 'stopped',
    };
    const record = { featureCode: 'COMP-GATELOG-STOP', flowId: 'flow-stop', startedAt: new Date().toISOString() };
    writeActiveBuild(ctx.dataDir, { ...record, status: 'running' });
    const url = `/api/vision/gates/${gate.id}/resolve`;
    assert.equal((await post(ctx.port, url, closure)).status, 409);
    assert.equal(ctx.store.gates.get(gate.id).status, 'pending');
    writeActiveBuild(ctx.dataDir, { ...record, status: 'aborted' });
    const result = await post(ctx.port, url, closure);
    assert.equal(result.status, 200);
    assert.equal(ctx.store.gates.get(gate.id).closeReason, 'stopped');
    assert.ok(ctx.broadcasts.some(m => m.type === 'gateResolved' && m.gateId === gate.id && m.closeReason === 'stopped'));
    assert.equal(ctx.broadcasts.some(m => m.type === 'decisionEvent' && m.event?.kind === 'gate'), false);
    assert.equal(readGateLog({ logPath: ctx.gateLogPath }).some(e => e.gate_id === gate.id), false);
    const again = await post(ctx.port, `/api/vision/gates/${gate.id}/resolve`, {
      workspaceId: path.basename(ctx.tmp), outcome: 'approve',
    });
    assert.equal(again.body.alreadyResolved, true);
    assert.equal(again.body.closeReason, 'stopped');
  });

  test('kill → deny in schema', async () => {
    const item = ctx.store.createItem({ type: 'feature', title: 'Kill test' });
    await post(ctx.port, `/api/vision/items/${item.id}/lifecycle/start`, { featureCode: 'COMP-GATELOG-KILL' });
    const gateR = await post(ctx.port, '/api/vision/gates', {
      flowId: 'flow-3', stepId: 'exec_gate', round: 1,
      itemId: item.id, fromPhase: 'execute',
    });
    const gateId = gateR.body.id;

    await post(ctx.port, `/api/vision/gates/${gateId}/resolve`, { workspaceId: path.basename(ctx.tmp), outcome: 'kill' });

    const entries = readGateLog({ logPath: ctx.gateLogPath });
    const entry = entries.find(e => e.gate_id === gateId);
    assert.ok(entry, 'entry not found');
    assert.equal(entry.decision, 'deny', 'kill must map to deny');
  });
});

describe('gate-log-emit — featureless gate skipped', () => {
  let ctx;
  beforeEach(async () => { ctx = await setup(); });
  afterEach(() => teardown(ctx));

  test('gate with no itemId → no log entry, no gate DecisionEvent', async () => {
    // Create a gate without itemId (featureless)
    const gateR = await post(ctx.port, '/api/vision/gates', {
      flowId: 'flow-featureless', stepId: 'featureless_gate', round: 1,
      // NO itemId
    });
    assert.equal(gateR.status, 201, `gate create failed: ${JSON.stringify(gateR.body)}`);
    const gateId = gateR.body.id;

    ctx.broadcasts.length = 0;

    await post(ctx.port, `/api/vision/gates/${gateId}/resolve`, { workspaceId: path.basename(ctx.tmp), outcome: 'approve' });

    // No log entry
    const entries = readGateLog({ logPath: ctx.gateLogPath });
    assert.equal(entries.length, 0, 'featureless gate must not produce a log entry');

    // No gate DecisionEvent
    const gateEvents = ctx.broadcasts.filter(b => b.type === 'decisionEvent' && b.event?.kind === 'gate');
    assert.equal(gateEvents.length, 0, 'featureless gate must not emit gate DecisionEvent');
  });

  test('gate with itemId but no featureCode → no log entry', async () => {
    // Item exists but lifecycle has no featureCode
    const item = ctx.store.createItem({ type: 'feature', title: 'No FC item' });
    // Do NOT call lifecycle/start (so featureCode is absent)
    const gateR = await post(ctx.port, '/api/vision/gates', {
      flowId: 'flow-nofc', stepId: 'nofc_gate', round: 1,
      itemId: item.id, fromPhase: 'blueprint',
    });
    const gateId = gateR.body.id;
    ctx.broadcasts.length = 0;

    await post(ctx.port, `/api/vision/gates/${gateId}/resolve`, { workspaceId: path.basename(ctx.tmp), outcome: 'approve' });

    const entries = readGateLog({ logPath: ctx.gateLogPath });
    assert.equal(entries.length, 0, 'gate with featureless item must not produce a log entry');
  });
});

describe('gate-log-emit — the item was deleted before the answer', () => {
  let ctx;
  beforeEach(async () => { ctx = await setup(); });
  afterEach(() => teardown(ctx));

  const open = async (body) => (await post(ctx.port, '/api/vision/gates', { stepId: 'design_gate', round: 1, ...body })).body.id;
  const answer = async (id, outcome, comment) => assert.equal((await post(ctx.port, `/api/vision/gates/${encodeURIComponent(id)}/resolve`,
    { workspaceId: path.basename(ctx.tmp), outcome, comment })).status, 200);
  const remove = async (item) => assert.equal((await fetch(`http://127.0.0.1:${ctx.port}/api/vision/items/${item.id}`, { method: 'DELETE' })).status, 200);
  const coded = async (code) => {
    const item = ctx.store.createItem({ type: 'feature', title: `About ${code}` });
    await post(ctx.port, `/api/vision/items/${item.id}/lifecycle/start`, { featureCode: code });
    return item;
  };
  const log = () => readGateLog({ logPath: ctx.gateLogPath });
  const events = () => ctx.broadcasts.filter(b => b.type === 'decisionEvent' && b.event?.kind === 'gate').map(b => b.event);

  test('the later answer is logged once against the recorded feature and the earlier approval stays as it was', async () => {
    const item = await coded('COMP-GATELOG-GONE');
    const first = await open({ flowId: 'flow-first', itemId: item.id });
    const waiting = await open({ flowId: 'flow-later', itemId: item.id });
    await answer(first, 'approve', 'Go ahead');
    const [earlier] = log();
    await remove(item);
    const kept = structuredClone(ctx.store.getGateById(first));
    // Somebody files the same code again before the answer comes.
    const next = await coded('COMP-GATELOG-GONE');
    ctx.broadcasts.length = 0;

    await answer(waiting, 'revise', 'Not yet');

    const entries = log();
    assert.equal(entries.length, 2);
    assert.deepEqual(entries[0], earlier, 'what was logged before is not rewritten');
    assert.deepEqual([entries[1].gate_id, entries[1].decision, entries[1].feature_code], [waiting, 'interrupt', 'COMP-GATELOG-GONE']);
    assert.equal(sv.validate('GateLogEntry', entries[1]).valid, true);
    assert.deepEqual(events().map(e => [e.id, e.feature_code, e.metadata.gate_log_entry_id]),
      [[entries[1].decision_event_id, 'COMP-GATELOG-GONE', entries[1].id]]);
    assert.deepEqual(ctx.store.getGateById(first), kept, 'the original approval stays');
    const answered = ctx.store.getGateById(waiting);
    assert.deepEqual([answered.itemId, answered.deletedItem.featureCode, answered.outcome], [item.id, 'COMP-GATELOG-GONE', 'revise']);
    assert.deepEqual(ctx.store.getGatesForItem(next.id), [], 'the new item gets no approval of the deleted one');
    assert.equal(ctx.broadcasts.some(b => b.type === 'statusSnapshot' || b.type === 'driftAxesUpdate'), false, 'the new item is not reported as decided');
  });

  test('an identity that is not proven is not logged', async () => {
    const task = ctx.store.createItem({ type: 'task', title: 'COMP-GATELOG-TITLE' });
    const uncoded = await open({ flowId: 'flow-uncoded', itemId: task.id });
    const other = await coded('COMP-GATELOG-OTHER');
    const disagrees = await open({ flowId: 'design-COMP-GATELOG-GONE', itemId: other.id });
    const unlinked = await open({ flowId: 'design-COMP-GATELOG-GONE', stepId: 'prd_gate' });
    await remove(task);
    await remove(other);
    for (const id of [uncoded, disagrees, unlinked]) await answer(id, 'approve');
    assert.deepEqual(log(), []);
    assert.deepEqual(events(), []);
  });
});

describe('gate-log-emit — idempotent already-resolved gate', () => {
  let ctx;
  beforeEach(async () => { ctx = await setup(); });
  afterEach(() => teardown(ctx));

  test('resolving an already-resolved gate does not produce a second log entry', async () => {
    const item = ctx.store.createItem({ type: 'feature', title: 'Idempotent resolve' });
    await post(ctx.port, `/api/vision/items/${item.id}/lifecycle/start`, { featureCode: 'COMP-GATELOG-IDEM' });
    const gateR = await post(ctx.port, '/api/vision/gates', {
      flowId: 'flow-idem', stepId: 'idem_gate', round: 1, itemId: item.id,
    });
    const gateId = gateR.body.id;

    await post(ctx.port, `/api/vision/gates/${gateId}/resolve`, { workspaceId: path.basename(ctx.tmp), outcome: 'approve' });
    await post(ctx.port, `/api/vision/gates/${gateId}/resolve`, { workspaceId: path.basename(ctx.tmp), outcome: 'approve' });

    const entries = readGateLog({ logPath: ctx.gateLogPath });
    assert.equal(entries.length, 1, 'second resolve must not produce a second log entry');
  });
});
