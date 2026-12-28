/**
 * test/build-tool-records.test.js: what Compose's own tools write during a build
 * (COMP-V2-ACCEPTANCE-FIXES-1, fix27). Replaces build-mcp-writes, build-reports and the record cases of build-file-reservations.
 *
 * The agent works in the copy, and the tools of Compose keep the records of the project. Only the change log belongs to the
 * work of the build: its line is written in the copy and comes with the merge. The judgment tools are refused, because
 * their files would be work of the copy and records of the project at once. A record they write arrives in the
 * project once, is not lost with the copy, and is not taken for work of the build. The server is the real one, started in
 * the folder of the agent with the environment a build gives its agents.
 */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { buildEnvironment } from '../lib/build-work/commands.js';
import { resolveIdeaboxPath } from '../lib/project-paths.js';
import { OPTS, assertMerged, git, isRecord, lost, project, put, read } from './helpers/private-build.js';
import { files, makes, sideBySide } from './helpers/private-pairs.js';

const SERVER = resolve('server/compose-mcp.js');
const count = (text, part) => text.split(part).length - 1;

/** Calls the tools the way an agent of this build does. A refusal is returned, not thrown. */
async function tools(dir, action) {
  const client = new Client({ name: 'test-agent', version: '1' });
  const { COMPOSE_SESSION_PROFILE: ofThisRun, ...env } = process.env; // who runs the tests is not who runs the build
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], cwd: dir, stderr: 'ignore',
      env: buildEnvironment({ ...env, COMPOSE_TOOL_SURFACE: 'full' }) }));
    return await action(async (name, input) => {
      const reply = await client.callTool({ name, arguments: input });
      return { refused: !!reply.isError, text: reply.content[0].text };
    });
  } finally { await client.close(); }
}
const done = (reply) => { assert.equal(reply.refused, false, reply.text); return reply; };
const entry = (code) => ({ code, description: `${code} found on the way`, phase: 'Phase 1' });
const IDEA = { workspace: 'private-build', requestKey: 'test-012345', title: 'Check this assumption' };
const JUDGMENT = { slug: 'objective', conviction: { level: 'high', source: 'stated' },
  claims: [{ id: 'c1', text: 'A rule can expire.', grounding: 'ASSERT', elicitation: { asked: 'What should we check?', answered_at: '2026-12-01T10:05:00Z', answer_ref: 'test' } }] };
const LOGGED = { date_or_version: '2026-12-27', code: 'FE-1', summary: 'logged by a tool' };

// Each: the call, the files it must leave in the project, and a text that must be there once.
const RECORDS = {
  'a new roadmap entry': ['add_roadmap_entry', entry('NEW-1'), ['ROADMAP.md', 'docs/features/NEW-1/feature.json'], 'NEW-1 found on the way'],
  'a follow-up': ['propose_followup', { parent_code: 'FE-1', description: 'the missing case', rationale: 'the missing case' }, ['ROADMAP.md', 'docs/features/FE-1-1/feature.json', 'docs/features/FE-1-1/design.md'], 'the missing case'],
  'an idea': ['capture_idea', IDEA, [resolveIdeaboxPath], IDEA.title],
};
const named = (p, list) => list.map((file) => (typeof file === 'function' ? file(p.dir) : join(p.dir, file)));

// 1. Once in the project, whatever becomes of the build

for (const [what, [tool, input, written, text]] of Object.entries(RECORDS)) {
  test(`${what} that an agent records with a tool is in the project once, at once and after the merge`, OPTS, async (t) => {
    const p = project(t);
    let folder;
    const seen = () => named(p, written).map((path) => count(read('/', path), text));
    const run = await p.completed('FE-1', { make: async (dir) => {
      makes('FE-1')(dir);
      await tools(dir, async (call) => done(await call(tool, input)));
      folder = { atOnce: seen(), inCopy: git(dir, 'status', '--porcelain', '-uall') };
    } });
    assertMerged(p, run);
    assert.ok(folder.atOnce.every((n) => n === 1), JSON.stringify(folder));
    assert.deepEqual(seen(), folder.atOnce);
    assert.equal(folder.inCopy.split('\n').filter((row) => !files('FE-1').some((file) => row.endsWith(file))).join('\n'), '', 'the copy holds the work alone');
    assert.deepEqual(p.commitOf('FE-1').filter((file) => !isRecord(file)), files('FE-1'));
  });
}

test('a judgment is refused during a build with a way to keep it, nothing is written, and the build goes on', OPTS, async (t) => {
  const p = project(t);
  let reply, inCopy;
  const run = await p.completed('FE-1', { make: async (dir) => {
    makes('FE-1')(dir);
    reply = await tools(dir, (call) => call('judgment_position_create', JUDGMENT));
    inCopy = existsSync(join(dir, 'docs/judgment'));
  } });
  assert.equal(reply.refused, true);
  assert.match(reply.text, /Nothing was written\. Go on with the task, name the text in your answer, and add it in the project after the merge\./);
  assertMerged(p, run);
  assert.deepEqual([inCopy, existsSync(join(p.dir, 'docs/judgment'))], [false, false]);
  assert.deepEqual(p.commitOf('FE-1').filter((file) => !isRecord(file)), files('FE-1'));
});

test('records of a build that broke off stay, and a later try does not write them again', OPTS, async (t) => {
  const p = project(t);
  const record = async (dir) => tools(dir, async (call) => { await call('add_roadmap_entry', entry('NEW-1')); done(await call('capture_idea', IDEA)); });
  await p.failed('FE-1', { make: async (dir) => { makes('FE-1')(dir); await record(dir); }, check: lost });
  const entries = () => [count(read(p.dir, 'ROADMAP.md'), 'NEW-1 found on the way'), count(read('/', resolveIdeaboxPath(p.dir)), IDEA.title)];
  assert.deepEqual(entries(), [1, 1]);
  assertMerged(p, await p.completed('FE-1', { make: record }));
  assert.deepEqual(entries(), [1, 1]);
});

test('two builds record at the same time: every entry is in the project once, and in no commit of the other', OPTS, async (t) => {
  const p = project(t, { codes: ['FE-1', 'FE-2'] });
  const works = Object.fromEntries(['FE-1', 'FE-2'].map((code) => [code, async (dir) => {
    makes(code)(dir);
    await tools(dir, async (call) => { for (const n of [1, 2, 3]) done(await call('add_roadmap_entry', entry(`${code}-NEW-${n}`))); });
  }]));
  const { one, two } = await sideBySide(p, 'FE-1', 'FE-2', { works });
  for (const [code, run] of [['FE-1', one], ['FE-2', two]]) {
    assertMerged(p, run);
    assert.deepEqual(p.commitOf(code).filter((file) => !isRecord(file)), files(code));
    for (const n of [1, 2, 3]) {
      assert.equal(count(read(p.dir, 'ROADMAP.md'), `${code}-NEW-${n} found on the way`), 1);
      assert.equal(JSON.parse(read(p.dir, `docs/features/${code}-NEW-${n}/feature.json`)).status, 'PLANNED');
    }
  }
  for (const code of ['FE-1', 'FE-2']) assert.equal(p.status(code), 'COMPLETE');
});

// 2. Beside a person, and beside the work of the build

test('a call that is refused writes nothing, and the draft of a person beside the records stays', OPTS, async (t) => {
  const p = project(t);
  put(p.dir, 'docs/features/FE-1/private.md', 'my draft\n');
  put(p.dir, 'CHANGELOG.md', 'my draft\n');
  let reply;
  const run = await p.completed('FE-1', { make: async (dir) => {
    makes('FE-1')(dir);
    await tools(dir, async (call) => { reply = await call('add_changelog_entry', {}); done(await call('add_roadmap_entry', entry('NEW-1'))); });
  } });
  assertMerged(p, run);
  assert.equal(reply.refused, true, reply.text);
  assert.equal(read(p.dir, 'CHANGELOG.md'), 'my draft\n');
  assert.equal(read(p.dir, 'docs/features/FE-1/private.md'), 'my draft\n');
  assert.deepEqual(p.commitOf('FE-1').filter((file) => !isRecord(file)), files('FE-1'));
});

test('a tool logs a line and the agent writes another one in the log of its copy: both come with the merge, once', OPTS, async (t) => {
  const p = project(t, { files: { 'CHANGELOG.md': '# Changelog\n' } });
  let during;
  const make = async (dir) => {
    makes('FE-1')(dir);
    appendFileSync(join(dir, 'CHANGELOG.md'), '\n- written by the agent\n');
    await tools(dir, async (call) => done(await call('add_changelog_entry', LOGGED)));
    during = [dir, p.dir].map((root) => count(read(root, 'CHANGELOG.md'), LOGGED.summary));
  };
  const run = await p.completed('FE-1', { make });
  assert.deepEqual(during, [1, 0], 'the line is in the copy, not yet in the project');
  assertMerged(p, run);
  const log = git(p.dir, 'show', 'HEAD:CHANGELOG.md');
  for (const text of [LOGGED.summary, 'written by the agent']) assert.equal(count(log, text), 1, log);
  assert.equal(git(p.dir, 'status', '--porcelain', '--', 'CHANGELOG.md'), '');
  assert.deepEqual(p.commitOf('FE-1').filter((file) => !isRecord(file)), ['CHANGELOG.md', ...files('FE-1')]);
});

test('a try that broke off after its tool logged a line: the next one logs it again, and it is on the branch once', OPTS, async (t) => {
  const p = project(t);
  const make = async (dir) => { makes('FE-1')(dir); await tools(dir, async (call) => done(await call('add_changelog_entry', LOGGED))); };
  await p.failed('FE-1', { make, check: lost });
  assert.equal(existsSync(join(p.dir, 'CHANGELOG.md')), false);
  assertMerged(p, await p.completed('FE-1', { make }));
  assert.equal(count(git(p.dir, 'show', 'HEAD:CHANGELOG.md'), LOGGED.summary), 1);
});

test('two builds log with a tool at the same time: both lines are on the branch, each once', OPTS, async (t) => {
  const p = project(t, { codes: ['FE-1', 'FE-2'], files: { 'CHANGELOG.md': '# Changelog\n' } });
  const works = Object.fromEntries(['FE-1', 'FE-2'].map((code) => [code, async (dir) => {
    makes(code)(dir);
    await tools(dir, async (call) => done(await call('add_changelog_entry', { ...LOGGED, code, summary: `logged for ${code}` })));
  }]));
  const { one, two } = await sideBySide(p, 'FE-1', 'FE-2', { works });
  for (const run of [one, two]) { assert.equal(run.status, 'complete', run.why()); assertMerged(p, run); }
  const log = git(p.dir, 'show', 'HEAD:CHANGELOG.md');
  for (const code of ['FE-1', 'FE-2']) assert.equal(count(log, `logged for ${code}`), 1, log);
});

test('an entry that a tool filed during a build can be built next, without a commit of a person', OPTS, async (t) => {
  const p = project(t);
  await p.completed('FE-1', { make: async (dir) => { makes('FE-1')(dir); await tools(dir, async (call) => done(await call('add_roadmap_entry', entry('NEW-1')))); } });
  const next = await p.completed('NEW-1', { make: makes('NEW-1') });
  assertMerged(p, next);
  assert.equal(p.status('NEW-1'), 'COMPLETE');
  assert.equal(count(read(p.dir, 'ROADMAP.md'), 'NEW-1 found on the way'), 1);
});
