import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimBuildStart, KICKOFF, startIsClaimed } from '../lib/build-start-claim.js';
import { runNew } from '../lib/new.js';

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'test_compose_new_'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, '.compose'));
  writeFileSync(join(cwd, '.compose/compose.json'), '{"version":1}');
  return cwd;
}

for (const held of ['folder', 'item']) {
  test(`a competing ${held} claim keeps compose new out of initialization and the questionnaire`, (t) => {
    const cwd = project(t);
    const release = claimBuildStart(cwd, held === 'folder' ? KICKOFF : basename(cwd), 'new');
    try {
      const child = spawnSync(process.execPath, [resolve('bin/compose.js'), 'new', 'Test', '--ask'], {
        cwd, timeout: 60_000, encoding: 'utf8', input: '',
        env: { ...process.env, HOME: cwd, COMPOSE_NO_PLUGIN_INSTALL: '1', COMPOSE_NO_BROWSER: '1', COMPOSE_PORT: '1' },
      });
      assert.ifError(child.error);
      assert.equal(existsSync(join(cwd, 'pipelines/new.stratum.yaml')), false, child.stdout);
      assert.equal(readFileSync(join(cwd, '.compose/compose.json'), 'utf8'), '{"version":1}');
      assert.equal(existsSync(join(cwd, '.compose/questionnaire.json')), false);
      assert.equal(child.status, 1, child.stderr);
      assert.match(child.stderr, /already running/);
    } finally { release(); }
    assert.equal(startIsClaimed(cwd, KICKOFF), false);
  });
}

test('both claims span setup and are released even if the person cancels or setup fails', async (t) => {
  const cwd = project(t);
  for (const failed of [false, true]) {
    let prepared = false;
    const run = runNew('Test', { cwd, prepare: async () => {
      assert.ok(startIsClaimed(cwd, KICKOFF));
      assert.ok(startIsClaimed(cwd, basename(cwd)));
      prepared = true;
      if (failed) throw new Error('setup failed');
      return null;
    } });
    if (failed) await assert.rejects(run, /setup failed/);
    else assert.equal((await run).status, 'aborted');
    assert.ok(prepared);
    assert.equal(startIsClaimed(cwd, KICKOFF), false);
    assert.equal(startIsClaimed(cwd, basename(cwd)), false);
  }
});
