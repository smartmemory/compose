import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, appendFileSync, readFileSync, rmSync, unlinkSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

import { BuildStreamBridge as ProductionBridge } from '../server/build-stream-bridge.js';
import { BuildStreamWriter } from '../lib/build-stream-writer.js';

// The bridge's delivery guarantee is its safety poll; fs.watch is only an
// optimisation (see _startSafetyPoll). On macOS FSEvents delivery is late or
// absent under load (probe 2026-10-24: 1.0-1.5 s latency, 1 of 5 tmpdir watches
// silent while fseventsd sat at 100% CPU), so tests that sleep a fixed 200 ms
// and expect the watcher to have fired fail with `0 !== 7`. Drive reads from a
// 50 ms poll so these tests pin the bridge's mapping, not the OS's FSEvents.
class BuildStreamBridge extends ProductionBridge {
  constructor(composeDir, broadcast, opts = {}) {
    super(composeDir, broadcast, { pollIntervalMs: 50, ...opts });
  }
}

function writeLine(filePath, event, seq) {
  const line = JSON.stringify({ ...event, _seq: seq, _ts: Date.now() });
  appendFileSync(filePath, line + '\n');
}

describe('BuildStreamBridge', () => {
  let tmpDir;
  let composeDir;
  let filePath;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'bsb-test-'));
    composeDir = join(tmpDir, '.compose');
    mkdirSync(composeDir, { recursive: true });
    filePath = join(composeDir, 'build-stream.jsonl');
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('correlates sequential output and completion with its build across starts and resumes', () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));
    const events = [
      { type: 'build_start', flowId: 'first' },
      { type: 'build_step_start', flowId: 'first', stepId: 'execute' },
      { type: 'tool_use', tool: 'Read' },
      { type: 'tool_progress', tool: 'Read', elapsed: 2 },
      { type: 'tool_use_summary', summary: 'Read complete' },
      { type: 'assistant', content: 'Found the answer' },
      { type: 'build_step_done', stepId: 'execute' },
      { type: 'build_error', message: 'Advisory' },
      { type: 'build_end', status: 'complete' },
      { type: 'build_resume', flowId: 'second' },
      { type: 'assistant', content: 'Resumed output' },
      { type: 'assistant', content: 'Explicit flow', flowId: 'other' },
      { type: 'tool_progress', tool: 'Read', lane: { flowId: 'child' }, parentFlowId: 'second' },
      { type: 'build_stream_event', event: { kind: 'agent_relay', flow_id: 'typed' } },
    ];
    try {
      events.forEach((event, seq) => writeLine(filePath, event, seq));
      bridge._readNewLines();
      assert.deepEqual(broadcasts.map((msg) => msg.flowId), [
        ...Array(9).fill('first'), 'second', 'second', 'other', 'child', 'typed',
      ]);
      assert.equal(broadcasts[12].parentFlowId, 'second');
      assert.deepEqual(broadcasts[12].lane, { flowId: 'child' });
    } finally {
      bridge.stop();
    }
  });

  it('maps JSONL events to correct SSE shapes and broadcasts', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));

    // Start bridge first, then write events (live tailing)
    bridge.start();
    await sleep(100);

    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_step_start', stepId: 's1', stepNum: 1, totalSteps: 2, agent: 'claude', flowId: 'f1' }, 1);
    writeLine(filePath, { type: 'tool_use', tool: 'Read', input: { file_path: '/x' } }, 2);
    writeLine(filePath, { type: 'assistant', content: 'hello' }, 3);
    writeLine(filePath, { type: 'build_step_done', stepId: 's1', summary: 'done', flowId: 'f1' }, 4);
    writeLine(filePath, { type: 'build_error', message: 'oops' }, 5);
    writeLine(filePath, { type: 'build_end', status: 'complete', completionHeld: true, featureCode: 'T-1' }, 6);

    await sleep(200); // let debounced read fire

    bridge.stop();

    assert.equal(broadcasts.length, 7);

    // build_start
    assert.equal(broadcasts[0].type, 'system');
    assert.equal(broadcasts[0].subtype, 'build_start');
    assert.equal(broadcasts[0]._source, 'build');
    assert.equal(broadcasts[0].featureCode, 'T-1');

    // build_step_start -> build_step
    assert.equal(broadcasts[1].type, 'system');
    assert.equal(broadcasts[1].subtype, 'build_step');
    assert.equal(broadcasts[1].stepId, 's1');

    // tool_use -> assistant wrapper
    assert.equal(broadcasts[2].type, 'assistant');
    assert.equal(broadcasts[2].message.content[0].type, 'tool_use');
    assert.equal(broadcasts[2].message.content[0].name, 'Read');
    assert.equal(broadcasts[2]._source, 'build');

    // assistant -> text wrapper
    assert.equal(broadcasts[3].type, 'assistant');
    assert.equal(broadcasts[3].message.content[0].type, 'text');
    assert.equal(broadcasts[3].message.content[0].text, 'hello');

    // build_step_done
    assert.equal(broadcasts[4].type, 'system');
    assert.equal(broadcasts[4].subtype, 'build_step_done');

    // build_error
    assert.equal(broadcasts[5].type, 'error');
    assert.equal(broadcasts[5].message, 'oops');
    assert.equal(broadcasts[5].source, 'build');
    assert.equal(broadcasts[5]._source, 'build');

    // build_end
    assert.equal(broadcasts[6].type, 'system');
    assert.equal(broadcasts[6].subtype, 'build_end');
    assert.equal(broadcasts[6].status, 'complete');
    assert.equal(broadcasts[6].completionHeld, true);
  });

  it('forwards COMP-TEST-BOOTSTRAP-4-1 test_review events with findings to the cockpit', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));

    bridge.start();
    await sleep(100);

    const findings = [{ file: 'test/foo.test.js', line: 3, severity: 'should-fix', summary: 'assert true placeholder' }];
    writeLine(filePath, { type: 'test_review', clean: false, summary: '1 weak test', findings }, 0);

    await sleep(200);
    bridge.stop();

    assert.equal(broadcasts.length, 1);
    assert.equal(broadcasts[0].type, 'system');
    assert.equal(broadcasts[0].subtype, 'test_review');
    assert.equal(broadcasts[0].clean, false);
    assert.equal(broadcasts[0].summary, '1 weak test');
    assert.deepEqual(broadcasts[0].findings, findings);
    assert.equal(broadcasts[0]._source, 'build');
  });

  it('passes through STRAT-PAR-STREAM build_stream_event envelopes as buildStreamEvent', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));

    bridge.start();
    await sleep(100);

    const inner = {
      schema_version: '0.2.5',
      flow_id: 'f1',
      step_id: 'execute',
      task_id: 'task-001',
      seq: 0,
      ts: '2026-04-26T00:00:00Z',
      kind: 'agent_relay',
      metadata: { text: 'hi', role: 'assistant' },
    };

    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_stream_event', event: inner }, 1);

    await sleep(200);
    bridge.stop();

    assert.equal(broadcasts.length, 2);
    assert.equal(broadcasts[1].type, 'buildStreamEvent');
    assert.equal(broadcasts[1].event.kind, 'agent_relay');
    assert.equal(broadcasts[1].event.metadata.text, 'hi');
    assert.equal(broadcasts[1]._source, 'build');
  });

  it('drops malformed build_stream_event envelopes (missing inner kind)', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));

    bridge.start();
    await sleep(100);

    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_stream_event', event: { foo: 'bar' } }, 1);
    writeLine(filePath, { type: 'build_stream_event' }, 2); // missing event entirely

    await sleep(200);
    bridge.stop();

    // build_start passes; the two malformed envelopes are dropped.
    assert.equal(broadcasts.length, 1);
    assert.equal(broadcasts[0].subtype, 'build_start');
  });

  it('deduplicates events with same _seq', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));

    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0); // duplicate

    bridge.start();
    await sleep(200);
    bridge.stop();

    assert.equal(broadcasts.length, 1);
  });

  it('resets cursor on file replacement (inode change)', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));

    bridge.start();
    await sleep(100);

    // First build — live
    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_end', status: 'complete', featureCode: 'T-1' }, 1);

    await sleep(200);

    assert.equal(broadcasts.length, 2);

    // Replace file (new inode) — simulating new build
    unlinkSync(filePath);
    writeLine(filePath, { type: 'build_start', featureCode: 'T-2', flowId: 'f2' }, 0);

    await sleep(200);
    bridge.stop();

    assert.equal(broadcasts.length, 3);
    assert.equal(broadcasts[2].featureCode, 'T-2');
  });

  it('resets cursor on file truncation (size < cursor)', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));

    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_step_start', stepId: 's1', stepNum: 1, totalSteps: 1, agent: 'claude', flowId: 'f1' }, 1);

    bridge.start();
    await sleep(200);

    // Truncate file by overwriting with smaller content
    writeFileSync(filePath, JSON.stringify({ type: 'build_start', featureCode: 'T-2', flowId: 'f3', _seq: 0, _ts: Date.now() }) + '\n');

    await sleep(200);
    bridge.stop();

    // Should have caught up: 2 from first write + 1 from truncated write
    assert.ok(broadcasts.length >= 3);
  });

  it('catches up from existing file on start()', async () => {
    // Write events before bridge starts
    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_step_start', stepId: 's1', stepNum: 1, totalSteps: 1, agent: 'claude', flowId: 'f1' }, 1);

    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));
    bridge.start();
    await sleep(200);
    bridge.stop();

    assert.equal(broadcasts.length, 2);
  });

  it('a paused build ends the activity, says why, and is not replayed on startup', () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));
    const reason = 'FEAT-1 reached its limit of $5.00.';
    try {
      writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
      writeLine(filePath, { type: 'budget_warning', featureCode: 'T-1', text: 'Soon at the limit.' }, 1);
      writeLine(filePath, { type: 'build_paused', featureCode: 'T-1', flowId: 'f1', status: 'limit_reached', reason }, 2);
      bridge._readNewLines();
      assert.deepEqual([broadcasts[1].subtype, broadcasts[1].text], ['budget_warning', 'Soon at the limit.']);
      const paused = broadcasts[2];
      assert.deepEqual([paused.type, paused.subtype, paused.status, paused.reason, paused.featureCode, paused.flowId],
        ['system', 'build_paused', 'limit_reached', reason, 'T-1', 'f1']);
      assert.equal(bridge._isStaleOnStartup(), true);
    } finally {
      bridge.stop();
    }
  });

  it('skips stale file with build_end last line on startup', async () => {
    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_end', status: 'complete', featureCode: 'T-1' }, 1);

    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));
    bridge.start();
    await sleep(200);
    bridge.stop();

    // Stale file should be skipped
    assert.equal(broadcasts.length, 0);
  });

  it('skips malformed JSON lines without error', async () => {
    appendFileSync(filePath, '{"type":"build_start","featureCode":"T-1","flowId":"f1","_seq":0,"_ts":1}\n');
    appendFileSync(filePath, 'NOT VALID JSON\n');
    appendFileSync(filePath, '{"type":"build_end","status":"complete","featureCode":"T-1","_seq":1,"_ts":2}\n');

    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));
    bridge.start();
    await sleep(200);
    bridge.stop();

    // build_start is skipped (stale) if last line is build_end... but we're testing malformed in middle
    // Actually the last line is build_end so it's stale. Let's test differently.
  });

  it('handles malformed JSON lines in active stream', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));

    // Write initial active event
    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);

    bridge.start();
    await sleep(200);

    // Append malformed line followed by valid one
    appendFileSync(filePath, 'BROKEN JSON\n');
    writeLine(filePath, { type: 'build_step_start', stepId: 's1', stepNum: 1, totalSteps: 1, agent: 'claude', flowId: 'f1' }, 1);

    await sleep(200);
    bridge.stop();

    // Should have build_start + build_step (malformed skipped)
    assert.equal(broadcasts.length, 2);
    assert.equal(broadcasts[0].subtype, 'build_start');
    assert.equal(broadcasts[1].subtype, 'build_step');
  });

  it('buffers incomplete trailing lines', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));

    // Write a partial line (no newline)
    const partial = JSON.stringify({ type: 'build_start', featureCode: 'T-1', flowId: 'f1', _seq: 0, _ts: Date.now() });
    writeFileSync(filePath, partial); // no trailing \n

    bridge.start();
    await sleep(200);

    // Should not broadcast yet (incomplete line)
    assert.equal(broadcasts.length, 0);

    // Complete the line
    appendFileSync(filePath, '\n');
    await sleep(200);
    bridge.stop();

    assert.equal(broadcasts.length, 1);
    assert.equal(broadcasts[0].subtype, 'build_start');
  });

  it('all mapped events carry _source: "build"', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));

    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'tool_use', tool: 'Read', input: {} }, 1);
    writeLine(filePath, { type: 'assistant', content: 'text' }, 2);
    writeLine(filePath, { type: 'build_error', message: 'err' }, 3);

    bridge.start();
    await sleep(200);
    bridge.stop();

    for (const msg of broadcasts) {
      assert.equal(msg._source, 'build', `Event type=${msg.type} missing _source`);
    }
  });

  it('no mapped event produces system/init', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));

    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_step_start', stepId: 's1', stepNum: 1, totalSteps: 1, agent: 'claude', flowId: 'f1' }, 1);
    writeLine(filePath, { type: 'build_end', status: 'complete', featureCode: 'T-1' }, 2);

    bridge.start();
    await sleep(200);
    bridge.stop();

    for (const msg of broadcasts) {
      if (msg.type === 'system') {
        assert.notEqual(msg.subtype, 'init', 'Bridge must never emit system/init');
      }
    }
  });

  it('a quiet live driver still delivers its actual result after the silence threshold', async (t) => {
    const broadcasts = [];
    const writer = new BuildStreamWriter(composeDir, 'T-1', { flowId: 'f1' });
    const bridge = new BuildStreamBridge(composeDir, m => broadcasts.push(m), { crashTimeoutMs: 100 });
    t.after(() => bridge.stop());
    writer.write({ type: 'build_start', featureCode: 'T-1' });
    writer.write({ type: 'build_step_start', stepId: 'check' });
    bridge.start();
    await sleep(270);
    writer.write({ type: 'build_end', status: 'complete' });
    bridge._readNewLines();
    assert.deepEqual(broadcasts.filter(m => m.subtype === 'build_end').map(m => m.status), ['complete']);
  });

  it('a resumed flow is still delivered after its previous driver died', async (t) => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, m => broadcasts.push(m), { crashTimeoutMs: 100 });
    t.after(() => bridge.stop());
    writeLine(filePath, { type: 'build_start', flowId: 'f1', pid: process.pid, pidStartId: 'previous process' }, 0);
    writeLine(filePath, { type: 'build_step_start', stepId: 'check', flowId: 'f1' }, 1);
    bridge.start();
    await sleep(270);
    const next = new BuildStreamWriter(composeDir, 'T-1', { flowId: 'f1' });
    next.write({ type: 'build_resume', featureCode: 'T-1' });
    next.write({ type: 'build_end', status: 'complete' });
    bridge._readNewLines();
    assert.deepEqual(broadcasts.filter(m => m.subtype === 'build_end').map(m => m.status), ['crashed', 'complete']);
  });

  it('crash detection — emits synthetic build_end(crashed) after timeout during step', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg), {
      crashTimeoutMs: 200, // very short for testing
    });

    writeLine(filePath, { pid: process.pid, pidStartId: 'exited driver', type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_step_start', stepId: 's1', stepNum: 1, totalSteps: 1, agent: 'claude', flowId: 'f1' }, 1);

    bridge.start();
    await sleep(500); // wait for crash timeout
    bridge.stop();

    const crashEvent = broadcasts.find(m => m.type === 'system' && m.subtype === 'build_end' && m.status === 'crashed');
    assert.ok(crashEvent, 'Should emit synthetic build_end(crashed)');
  });

  it('crash timer reset — content events during step prevent false crash', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg), {
      crashTimeoutMs: 300,
    });

    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_step_start', stepId: 's1', stepNum: 1, totalSteps: 1, agent: 'claude', flowId: 'f1' }, 1);

    bridge.start();
    await sleep(100);

    // Keep resetting the timer with content events
    writeLine(filePath, { type: 'tool_use', tool: 'Read', input: {} }, 2);
    await sleep(100);
    writeLine(filePath, { type: 'assistant', content: 'working...' }, 3);
    await sleep(100);
    writeLine(filePath, { type: 'build_step_done', stepId: 's1', summary: 'done', flowId: 'f1' }, 4);

    await sleep(200);
    bridge.stop();

    const crashEvent = broadcasts.find(m => m.subtype === 'build_end' && m.status === 'crashed');
    assert.equal(crashEvent, undefined, 'Should not emit crash — content events kept timer alive');
  });

  it('crash suppression — late events after synthetic crash are suppressed', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg), {
      crashTimeoutMs: 150,
    });

    writeLine(filePath, { pid: process.pid, pidStartId: 'exited driver', type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_step_start', stepId: 's1', stepNum: 1, totalSteps: 1, agent: 'claude', flowId: 'f1' }, 1);

    bridge.start();
    await sleep(400); // crash fires

    const crashFired = broadcasts.some(m => m.subtype === 'build_end' && m.status === 'crashed');
    assert.ok(crashFired, 'Crash should have fired');
    const countBefore = broadcasts.length;

    // Late event from dead build
    writeLine(filePath, { type: 'tool_use', tool: 'Read', input: {} }, 2);
    await sleep(200);
    bridge.stop();

    assert.equal(broadcasts.length, countBefore, 'Late events after crash should be suppressed');
  });

  it('crash timer does NOT fire during gate wait', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg), {
      crashTimeoutMs: 150,
    });

    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_step_start', stepId: 's1', stepNum: 1, totalSteps: 1, agent: 'claude', flowId: 'f1' }, 1);
    writeLine(filePath, { type: 'build_step_done', stepId: 's1', summary: 'done', flowId: 'f1' }, 2);
    writeLine(filePath, { type: 'build_gate', stepId: 'g1', gateType: 'approval', flowId: 'f1' }, 3);

    bridge.start();
    await sleep(400); // wait longer than crash timeout
    bridge.stop();

    const crashEvent = broadcasts.find(m => m.subtype === 'build_end' && m.status === 'crashed');
    assert.equal(crashEvent, undefined, 'Crash timer should not fire during gate wait');
  });

  it('child-flow hierarchy metadata is preserved in mapping', async () => {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));

    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, {
      type: 'build_step_start', stepId: 'cs1', stepNum: 1, totalSteps: 2,
      agent: 'codex', flowId: 'child-f1', parentFlowId: 'f1',
    }, 1);
    writeLine(filePath, {
      type: 'build_step_done', stepId: 'cs1', summary: 'child done',
      flowId: 'child-f1', parentFlowId: 'f1',
    }, 2);

    bridge.start();
    await sleep(200);
    bridge.stop();

    const stepStart = broadcasts.find(m => m.subtype === 'build_step' && m.stepId === 'cs1');
    assert.ok(stepStart);
    assert.equal(stepStart.flowId, 'child-f1');
    assert.equal(stepStart.parentFlowId, 'f1');

    const stepDone = broadcasts.find(m => m.subtype === 'build_step_done');
    assert.ok(stepDone);
    assert.equal(stepDone.flowId, 'child-f1');
    assert.equal(stepDone.parentFlowId, 'f1');
  });

  it('skips stale gate on startup (build_gate last line with mtime > 24h)', async () => {
    // Write a build_gate as the last event and backdate mtime to >24h
    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_gate', stepId: 'review', flowId: 'f1' }, 1);

    // Backdate mtime to 25 hours ago
    const { utimesSync } = await import('node:fs');
    const past = new Date(Date.now() - 25 * 60 * 60 * 1000);
    utimesSync(filePath, past, past);

    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));
    bridge.start();
    await sleep(200);
    bridge.stop();

    assert.equal(broadcasts.length, 0, 'stale gate file (>24h) should be skipped on startup');
  });

  it('replays fresh gate on startup (build_gate last line with mtime < 24h)', async () => {
    // Write a build_gate as the last event — file is fresh (just written)
    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_gate', stepId: 'review', flowId: 'f1' }, 1);

    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));
    bridge.start();
    await sleep(200);
    bridge.stop();

    assert.ok(broadcasts.length >= 2, 'fresh gate file (<24h) should be replayed on startup');
    assert.equal(broadcasts[0].subtype, 'build_start');
    assert.equal(broadcasts[1].subtype, 'build_gate');
  });

  it('skips stale file with malformed last line on startup (mtime > crash timeout)', async () => {
    // Write a valid event followed by a malformed line
    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    appendFileSync(filePath, 'this is not json\n');

    // Backdate mtime to exceed crash timeout
    const { utimesSync } = await import('node:fs');
    const past = new Date(Date.now() - 10 * 60 * 1000); // 10 min ago
    utimesSync(filePath, past, past);

    const broadcasts = [];
    // Use a short crash timeout so 10 min ago exceeds it
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg), { crashTimeoutMs: 5000 });
    bridge.start();
    await sleep(200);
    bridge.stop();

    assert.equal(broadcasts.length, 0, 'stale file with malformed last line should be skipped');
  });

  it('skips stale no-sentinel non-gate file on startup (mtime > crash timeout)', async () => {
    // Write events that end with build_step_start (no build_end, no build_gate)
    writeLine(filePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);
    writeLine(filePath, { type: 'build_step_start', stepId: 's1', stepNum: 1, totalSteps: 2, agent: 'claude', flowId: 'f1' }, 1);

    // Backdate mtime to exceed crash timeout
    const { utimesSync } = await import('node:fs');
    const past = new Date(Date.now() - 10 * 60 * 1000); // 10 min ago
    utimesSync(filePath, past, past);

    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg), { crashTimeoutMs: 5000 });
    bridge.start();
    await sleep(200);
    bridge.stop();

    assert.equal(broadcasts.length, 0, 'stale non-terminal file (>crash timeout) should be skipped');
  });

  it('handles directory creation after server start (poll fallback)', async () => {
    // Use a non-existent directory
    const lateDirBase = mkdtempSync(join(tmpdir(), 'bsb-late-'));
    const lateComposeDir = join(lateDirBase, '.compose');
    const lateFilePath = join(lateComposeDir, 'build-stream.jsonl');

    const broadcasts = [];
    const bridge = new BuildStreamBridge(lateComposeDir, (msg) => broadcasts.push(msg));

    bridge.start();
    await sleep(100);

    // Now create the directory and file
    mkdirSync(lateComposeDir, { recursive: true });
    writeLine(lateFilePath, { type: 'build_start', featureCode: 'T-1', flowId: 'f1' }, 0);

    // Directory discovery polls on a fixed 2 s cadence; wait on the condition, not a clock.
    for (let waited = 0; broadcasts.length < 1 && waited < 15000; waited += 100) await sleep(100);
    bridge.stop();

    assert.ok(broadcasts.length >= 1, 'Should have picked up events after directory creation');

    rmSync(lateDirBase, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// COMP-AGENT-LANES (S02) — lane forwarding per case
// ---------------------------------------------------------------------------

describe('BuildStreamBridge lane forwarding (COMP-AGENT-LANES)', () => {
  let tmpDir;
  let composeDir;
  let filePath;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'bsb-lane-'));
    composeDir = join(tmpDir, '.compose');
    mkdirSync(composeDir, { recursive: true });
    filePath = join(composeDir, 'build-stream.jsonl');
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  const LANE = {
    flowId: 'f1', stepId: 'execute_tasks/1', itemIndex: 1,
    generation: 2, attempt: 1, label: 'security', agent: 'codex',
  };

  async function collect(events) {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));
    bridge.start();
    await sleep(100);
    events.forEach((event, i) => writeLine(filePath, event, i));
    await sleep(200);
    bridge.stop();
    return broadcasts;
  }

  it('forwards lane on every lane-bearing case', async () => {
    const cases = [
      { type: 'build_step_start', stepId: LANE.stepId, stepNum: '∥1', totalSteps: '?', agent: 'codex', flowId: 'f1', parallel: true, lane: LANE },
      { type: 'tool_use', tool: 'Read', input: { file_path: '/x' }, lane: LANE },
      { type: 'tool_use_summary', summary: 'read a file', output: 'ok', lane: LANE },
      { type: 'assistant', content: 'working', lane: LANE },
      { type: 'build_step_done', stepId: LANE.stepId, summary: 'done', flowId: 'f1', parallel: true, status: 'succeeded', outcome: 'complete', lane: LANE },
      { type: 'build_error', message: 'boom', stepId: LANE.stepId, lane: LANE },
    ];
    const broadcasts = await collect(cases);
    assert.equal(broadcasts.length, cases.length);
    for (const [i, msg] of broadcasts.entries()) {
      assert.deepEqual(msg.lane, LANE, `broadcast ${i} (${cases[i].type}) must forward the lane envelope`);
    }
  });

  it('build_step_done keeps missing prices distinct from a reported zero', async () => {
    const done = { type: 'build_step_done', stepId: 's', summary: 'x', flowId: 'f1' };
    const [unknown, free] = await collect([done, { ...done, cost_usd: 0, cumulative_cost_usd: 0 }]);
    assert.equal(unknown.cost_usd, undefined);
    assert.equal(unknown.cumulative_cost_usd, undefined);
    assert.equal(free.cost_usd, 0);
    assert.equal(free.cumulative_cost_usd, 0);
  });

  it('build_step_done forwards explicit status and outcome', async () => {
    const broadcasts = await collect([
      { type: 'build_step_done', stepId: 's', summary: 'x', flowId: 'f1', parallel: true, status: 'failed', outcome: 'failed', lane: LANE },
    ]);
    assert.equal(broadcasts[0].status, 'failed');
    assert.equal(broadcasts[0].outcome, 'failed');
  });

  it('build_error forwards stepId (lane-scoped failure)', async () => {
    const broadcasts = await collect([
      { type: 'build_error', message: 'item died', stepId: 'execute_tasks/2' },
    ]);
    assert.equal(broadcasts[0].stepId, 'execute_tasks/2');
  });

  it('build_error forwards laneTerminal so a terminal error can close its lane', async () => {
    const broadcasts = await collect([
      { type: 'build_error', message: 'fatal', stepId: LANE.stepId, laneTerminal: true, lane: LANE },
      { type: 'build_error', message: 'advisory', stepId: LANE.stepId, lane: LANE },
    ]);
    assert.equal(broadcasts[0].laneTerminal, true, 'terminal marker must survive the bridge');
    assert.ok(!('laneTerminal' in broadcasts[1]), 'advisory errors must not grow the marker');
  });

  it('lane-less events pass through unchanged (no lane/status keys added)', async () => {
    const broadcasts = await collect([
      { type: 'build_step_start', stepId: 's1', stepNum: 1, totalSteps: 2, agent: 'claude', flowId: 'f1' },
      { type: 'assistant', content: 'hello' },
      { type: 'build_step_done', stepId: 's1', summary: 'done', flowId: 'f1' },
      { type: 'build_error', message: 'oops' },
    ]);
    for (const msg of broadcasts) {
      assert.ok(!('lane' in msg), `${msg.subtype ?? msg.type} must not grow a lane key`);
    }
    assert.ok(!('status' in broadcasts[2]), 'done without status must not grow one');
    assert.ok(!('stepId' in broadcasts[3]), 'error without stepId must not grow one');
  });
});

// COMP-POLICY-CHECK-5 — pre-response policy matches reach both the step surface
// and the feature-level decision timeline.
describe('BuildStreamBridge — policy_violation', () => {
  let composeDir;
  let filePath;
  let tmpDir;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'bsb-policy-'));
    composeDir = join(tmpDir, '.compose');
    mkdirSync(composeDir, { recursive: true });
    filePath = join(composeDir, 'build-stream.jsonl');
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  async function collectPolicy(events) {
    const broadcasts = [];
    const bridge = new BuildStreamBridge(composeDir, (msg) => broadcasts.push(msg));
    bridge.start();
    await sleep(100);
    events.forEach((event, i) => writeLine(filePath, event, i));
    await sleep(200);
    bridge.stop();
    return broadcasts;
  }

  it('maps to a system event AND emits a decisionEvent alongside it', async () => {
    const broadcasts = await collectPolicy([{
      type: 'policy_violation',
      stepId: 'execute',
      rule: 'Never suggest stopping points',
      matched: '(?i)\\bwant me to continue\\b',
      suppressed: false,
      detail: 'Response matches ...',
      userMode: 'AUTONOMOUS',
      featureCode: 'COMP-POLICY-CHECK-5',
      buildId: 'b-1',
    }]);

    assert.equal(broadcasts.length, 2, 'one step event + one timeline event');

    const [mapped, timeline] = broadcasts;
    assert.equal(mapped.type, 'system');
    assert.equal(mapped.subtype, 'policy_violation');
    assert.equal(mapped.stepId, 'execute');
    assert.equal(mapped.rule, 'Never suggest stopping points');
    assert.equal(mapped.suppressed, false);
    assert.equal(mapped._source, 'build');

    assert.equal(timeline.type, 'decisionEvent');
    assert.equal(timeline.event.kind, 'policy_violation');
    assert.equal(timeline.event.feature_code, 'COMP-POLICY-CHECK-5');
    assert.equal(timeline.event.metadata.rule, 'Never suggest stopping points');
    assert.equal(timeline.event.metadata.suppressed, false);
    assert.equal(timeline.event.metadata.user_mode, 'AUTONOMOUS');
    assert.match(timeline.event.title, /^Policy violation:/);
  });

  it('a suppressed match is still broadcast, titled as suppressed', async () => {
    const broadcasts = await collectPolicy([{
      type: 'policy_violation',
      stepId: 'execute',
      rule: 'feedback-external-prose',
      matched: ' — ',
      suppressed: true,
      detail: 'Response matches ... suppressed',
      userMode: 'PACED',
      featureCode: 'F-1',
      buildId: null,
    }]);

    assert.equal(broadcasts.length, 2);
    assert.equal(broadcasts[0].suppressed, true);
    assert.match(broadcasts[1].event.title, /^Policy match suppressed:/);
  });
});
