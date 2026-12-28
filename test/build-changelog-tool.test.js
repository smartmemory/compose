/** The change log is part of the work: a tool writes it where the agent works. Its records stay in the project. */
import './helpers/git-env-scrub.js';
import './helpers/own-port.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { reserveWork } from '../lib/build-work/record.js';
import { copyAround, workFolder, writeFolder } from '../lib/build-work/place.js';
import { fixtureWork, git, project, put, read } from './helpers/build-work.js';

const LINE = { date_or_version: '2026-12-27', code: 'TEST-1', summary: 'logged by a tool', idempotency_key: 'once' };

/** The real tool server in the agent's folder. No COMPOSE_TARGET: an agent may start its tools without it. */
async function tools(cwd, action) {
  const { COMPOSE_TARGET: _, ...env } = process.env;
  const client = new Client({ name: 'test-agent', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('server/compose-mcp.js')], cwd, stderr: 'ignore',
      env: { ...env, COMPOSE_TOOL_SURFACE: 'full' } }));
    return await action(async (name, input) => {
      const reply = await client.callTool({ name, arguments: input });
      assert.equal(!!reply.isError, false, reply.content[0].text);
      return JSON.parse(reply.content[0].text);
    }, client);
  } finally { await client.close(); }
}

function ready(t) {
  const root = project(t);
  put(root, '.compose/compose.json', JSON.stringify({ version: 2, workspaceId: 'log' }));
  put(root, 'CHANGELOG.md', '# Changelog\n');
  put(root, 'docs/features/TEST-1/feature.json', JSON.stringify({ code: 'TEST-1', description: 'case', phase: 'Phase 1', status: 'PLANNED' }));
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'case');
  return root;
}

test('a line of a build is in its copy, and the project keeps its own log and gets the event', async t => {
  const root = ready(t);
  const work = fixtureWork(t, root);
  await tools(work.cwd, async call => {
    assert.equal((await call('add_changelog_entry', LINE)).idempotent, false);
    assert.equal((await call('get_changelog_entries', {})).entries[0].summary, LINE.summary);
  });
  assert.match(read(work.cwd, 'CHANGELOG.md'), /logged by a tool/);
  assert.equal(read(root, 'CHANGELOG.md'), '# Changelog\n');
  assert.equal(git(root, 'status', '--porcelain', '--', 'CHANGELOG.md'), '');
  assert.match(read(root, '.compose/data/feature-events.jsonl'), /add_changelog_entry/);
  assert.equal(existsSync(join(work.cwd, '.compose/data/feature-events.jsonl')), false);
  const next = fixtureWork(t, root);
  await tools(next.cwd, call => call('add_changelog_entry', LINE));
  assert.match(read(next.cwd, 'CHANGELOG.md'), /logged by a tool/, 'the key of a copy that was not merged does not swallow the line');
});

test('a parallel task writes in its own folder, and a person writes in the project', async t => {
  const root = ready(t);
  const work = fixtureWork(t, root);
  const lane = join(work.root, '..', 'lane');
  git(work.root, 'worktree', 'add', '-q', '--detach', lane, 'HEAD');
  await tools(lane, call => call('add_changelog_entry', LINE));
  assert.match(read(lane, 'CHANGELOG.md'), /logged by a tool/);
  assert.equal(read(work.cwd, 'CHANGELOG.md'), '# Changelog\n');
  assert.equal(read(root, 'CHANGELOG.md'), '# Changelog\n');
  await tools(root, call => call('add_changelog_entry', LINE));
  assert.match(read(root, 'CHANGELOG.md'), /logged by a tool/);
});

test('the place is told from the folder: below the copy, a project in a subfolder, code in another repository', t => {
  const root = project(t);
  const work = reserveWork({ project: join(root, 'app'), code: 'TEST-1', mode: 'feature' });
  t.after(() => rmSync(dirname(work.root), { recursive: true, force: true }));
  mkdirSync(join(work.cwd, 'deep'), { recursive: true });
  git(work.root, 'init', '-q');
  assert.deepEqual(copyAround(join(work.cwd, 'deep')), { project: join(root, 'app'), folder: work.cwd });
  assert.equal(copyAround(root), null);
  const elsewhere = project(t);
  assert.equal(workFolder(elsewhere, 'CHANGELOG.md', work.cwd), elsewhere);
  assert.equal(workFolder(join(root, 'app'), 'CHANGELOG.md', work.cwd), work.cwd);
  put(work.root, '.gitignore', 'CHANGELOG.md\n');
  assert.equal(workFolder(join(root, 'app'), 'CHANGELOG.md', work.cwd), join(root, 'app'), 'an ignored log would go with the copy');
  assert.throws(() => writeFolder(join(root, 'app'), 'CHANGELOG.md', work.cwd), { code: 'BUILD_WRITE_REFUSED', message: /ignored by Git.*after the merge/ });
  assert.equal(writeFolder(elsewhere, 'CHANGELOG.md', work.cwd), elsewhere);
});

const NOTE = { date: '2026-12-27', slug: 'told-by-a-tool', summary_for_index: 'Told', sections:
  { what_happened: 'One.', what_we_built: 'Two.', what_we_learned: 'Three.', open_threads: 'Four.' } };
const WRITERS = ['write_journal_entry', 'judgment_position_create', 'judgment_position_amend', 'judgment_joint_add', 'judgment_transition',
  'judgment_ledger_append', 'judgment_person_write', 'judgment_situation_write', 'judgment_goal_write'];

test('an agent of a build cannot write in the project with the tools for its journal, its judgments or an ignored log', async t => {
  const root = ready(t);
  put(root, '.gitignore', '.compose/data/\nCHANGELOG.md\n');
  git(root, 'rm', '-q', '--cached', 'CHANGELOG.md');
  git(root, 'commit', '-qam', 'the log is private');
  const work = fixtureWork(t, root);
  const before = git(root, 'status', '--porcelain', '-uall');
  await tools(work.cwd, async (_call, client) => {
    for (const [name, input] of [...WRITERS.map(name => [name, name === WRITERS[0] ? NOTE : {}]), ['add_changelog_entry', LINE]]) {
      const reply = await client.callTool({ name, arguments: input });
      assert.equal(reply.isError, true, name);
      assert.match(reply.content[0].text, /Nothing was written.*after the merge/, name);
    }
  });
  assert.equal(git(root, 'status', '--porcelain', '-uall'), before);
  assert.equal(read(root, 'CHANGELOG.md'), '# Changelog\n');
  assert.equal(git(work.cwd, 'status', '--porcelain', '-uall'), '');
  await tools(root, call => call('write_journal_entry', NOTE));
  assert.equal(existsSync(join(root, 'docs/journal/2026-12-27-session-0-told-by-a-tool.md')), true, 'a person can');
});
