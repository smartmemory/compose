/** Real Stratum checks a file produced in the dispatched folder before Compose delivers the exact revision. */
import './helpers/git-env-scrub.js';
import './helpers/own-port.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { chmodSync, existsSync } from 'node:fs';
import { listWork } from '../lib/build-work/record.js';
import { StratumMcpClient } from '../lib/stratum-mcp-client.js';
import { resolveStratumMcpConnection } from '../lib/stratum-engine.js';
import { git, put, read } from './helpers/build-work.js';
import { start } from './helpers/private-case.js';

test('a real file_exists guard accepts private output and the original keeps its drafts and only control record', async t => {
  const f = start(t, ({ cwd, folder, prompt, feature }) => {
    assert.notEqual(folder, cwd);
    assert.ok(prompt.includes(join(folder, feature)));
    assert.equal(read(folder, feature + '/design.md'), 'approved input');
    assert.equal(existsSync(join(folder, 'local-only.md')), false);
    assert.equal(existsSync(join(folder, '.compose/data/build-records')), false);
    put(folder, 'result.txt', 'worker');
    put(folder, 'unreported.js', 'also mine');
    put(cwd, 'during.txt', 'person');
    return 'result.txt';
  });
  const result = await f.go();
  assert.equal(result.status, 'complete', JSON.stringify(result));
  assert.notEqual(f.dispatched(), f.cwd);
  assert.equal(read(f.cwd, 'result.txt'), 'worker');
  assert.equal(read(f.cwd, 'during.txt'), 'person');
  assert.equal(git(f.cwd, 'show', '--pretty=format:', '--name-only', 'HEAD'), 'result.txt\nunreported.js');
  const [work] = listWork(f.cwd);
  assert.equal(work.delivery.commit, git(f.cwd, 'rev-parse', 'HEAD'));
  assert.equal(work.phase, 'removed');
  assert.equal(existsSync(f.dispatched()), false);
});

test('a stale file in the original cannot pass the engine guard on a missing result', async t => {
  const f = start(t, () => 'local-only.md');
  const base = git(f.cwd, 'rev-parse', 'HEAD');
  const result = await f.go();
  assert.notEqual(f.dispatched(), f.cwd);
  assert.ok(f.dispatched());
  assert.notEqual(result.status, 'complete');
  assert.notEqual(JSON.parse(read(f.cwd, f.record)).status, 'COMPLETE');
  assert.equal(git(f.cwd, 'rev-parse', 'HEAD'), base);
  assert.equal(read(f.cwd, 'local-only.md'), 'my draft');
});

test('a commit that Git refuses is the reason the kept copy gives', async t => {
  const f = start(t, ({ folder }) => {
    put(folder, 'result.txt', 'worker');
    return 'result.txt';
  });
  put(f.cwd, '.git/hooks/pre-commit', '#!/bin/sh\necho "the linter says no" >&2\nexit 1\n');
  chmodSync(join(f.cwd, '.git/hooks/pre-commit'), 0o755);
  const base = git(f.cwd, 'rev-parse', 'HEAD');
  const result = await f.go();
  assert.equal(result.status, 'failed');
  assert.equal(git(f.cwd, 'rev-parse', 'HEAD'), base);
  const [work] = listWork(f.cwd);
  assert.equal(work.phase, 'retained');
  assert.match(work.reason, /the linter says no/);
  assert.equal(read(work.root, 'result.txt'), 'worker');
});

test('a merged build whose record still says running, its program gone, does not keep the next build of the item from starting', async t => {
  let text = 'first';
  const f = start(t, ({ folder }) => { put(folder, 'result.txt', text); return 'result.txt'; });
  const answers = [];
  // A build closes its connection, so each start gets its own. The store of the engine is the same.
  const go = async () => {
    const stratum = new StratumMcpClient();
    await stratum.connect({ ...resolveStratumMcpConnection(f.cwd), env: { ...process.env, STRATUM_STATE_ROOT: join(f.cwd, '.compose/data/engine') } });
    const cancel = stratum.flowCancel.bind(stratum);
    stratum.flowCancel = async id => {
      const answer = await cancel(id);
      answers.push({ id, status: answer.status });
      return answer;
    };
    try { return await f.goWith(stratum); } finally { await stratum.close(); }
  };
  assert.equal((await go()).status, 'complete');
  const file = '.compose/data/active-build.json';
  const record = JSON.parse(read(f.cwd, file));
  put(f.cwd, file, JSON.stringify({ ...record, status: 'running', pid: 2147483647 }));
  text = 'second';
  assert.equal((await go()).status, 'complete');
  assert.equal(read(f.cwd, 'result.txt'), 'second');
  assert.deepEqual(answers, [{ id: record.flowId, status: 'completed' }], 'the engine itself says that the earlier run is over');
});

test('an agent that is refused before it starts: its sentence is the reason, nothing is merged and the copy stays', async t => {
  const sentence = 'Devin cannot keep the original project unchanged here. Choose Claude or Codex for this step.';
  const f = start(t, () => { throw new Error(sentence); });
  const base = git(f.cwd, 'rev-parse', 'HEAD');
  let shown;
  try { shown = JSON.stringify(await f.go()); } catch (error) { shown = error.message; }
  assert.ok(shown.includes(sentence), shown);
  assert.equal(git(f.cwd, 'rev-parse', 'HEAD'), base);
  const [work] = listWork(f.cwd);
  assert.equal(work.phase, 'retained');
  assert.ok(existsSync(work.root));
  assert.ok(JSON.stringify(work).includes(sentence), JSON.stringify(work));
});
