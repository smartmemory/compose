/** Runs that only write documents work in the project itself, with and without Git. Code still needs Git. */
import './helpers/own-port.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, realpathSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runBuild } from '../lib/build.js';
import { runBuildWithAgentFactory } from './helpers/ts-agent-harness.js';
import { listWork } from '../lib/build-work/record.js';
import { project, git, put, read } from './helpers/build-work.js';

const spec = `version: 1
contracts:
  R:
    artifact: string
    outcome: string
    summary: string
flows:
  entry: work
  work:
    input:
      projectName: string?
      intent: string?
      featureCode: string?
      description: string?
      implementer_agent: string?
      reviewer_agent: string?
    output:
      from: "\${write.output}"
      contract: R
    steps:
      - id: write
        agent: claude
        do: "write the document"
        out: R
        ensure:
          - expr: "file_exists(result.artifact)"
        attempts: 1
`;

function plainFolder(t) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'documents-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

async function run(cwd, { code = 'PLAN-A', mode, template, artifact }) {
  put(cwd, '.compose/compose.json', JSON.stringify({ version: 2, workspaceId: 'documents', capabilities: { stratum: true, lifecycle: true } }));
  put(cwd, 'pipelines/' + template + '.stratum.yaml', spec);
  const folders = [];
  const factory = (_type, opts) => ({
    async *run() {
      folders.push(opts.cwd);
      put(opts.cwd, artifact, '# Written');
      yield { type: 'assistant', content: JSON.stringify({ artifact, outcome: 'complete', summary: 'written' }) };
    }, interrupt() {}, get isRunning() { return false; },
  });
  const result = await runBuildWithAgentFactory(runBuild, code, { cwd, mode, template, connectorFactory: factory,
    description: 'an idea', skipTriage: true, gateOpts: { nonInteractive: true } });
  return { result, folders };
}

const lastRecord = cwd => JSON.parse(readFileSync(join(cwd, '.compose/data/active-build.json'), 'utf8'));

test('a plan in a folder without Git writes its document there and promises no commit', async t => {
  const cwd = plainFolder(t);
  const { result, folders } = await run(cwd, { mode: 'plan', template: 'plan', artifact: 'docs/plans/PLAN-A/plan.md' });
  assert.equal(result.ok, true);
  assert.deepEqual(folders, [cwd]);
  assert.equal(read(cwd, 'docs/plans/PLAN-A/plan.md'), '# Written');
  assert.equal(existsSync(join(cwd, '.git')), false, 'Git is never set up for the person');
  assert.deepEqual(listWork(cwd), []);
  assert.equal(lastRecord(cwd).workspace, undefined);
});

test('a plan in a Git project leaves commits and drafts to the person', async t => {
  const cwd = project(t);
  put(cwd, 'draft.md', 'mine');
  const before = git(cwd, 'rev-parse', 'HEAD');
  const { result, folders } = await run(cwd, { mode: 'plan', template: 'plan', artifact: 'docs/plans/PLAN-A/plan.md' });
  assert.equal(result.ok, true);
  assert.deepEqual(folders, [cwd]);
  assert.equal(git(cwd, 'rev-parse', 'HEAD'), before);
  assert.equal(git(cwd, 'diff', '--cached', '--name-only'), '');
  assert.equal(read(cwd, 'draft.md'), 'mine');
  assert.deepEqual(listWork(cwd), []);
});

test('a research run without Git writes its report, and the item stays open', async t => {
  const cwd = plainFolder(t);
  put(cwd, 'docs/features/ASK-1/feature.json', JSON.stringify({ code: 'ASK-1', description: 'question', phase: 'Phase 1', status: 'PLANNED' }));
  const { result, folders } = await run(cwd, { code: 'ASK-1', template: 'research', artifact: 'docs/report.md' });
  assert.equal(result.ok, true);
  assert.deepEqual(folders, [cwd]);
  assert.notEqual(JSON.parse(read(cwd, 'docs/features/ASK-1/feature.json')).status, 'COMPLETE');
});

test('a build that writes code is refused without Git, before any agent starts', async t => {
  const cwd = plainFolder(t);
  put(cwd, 'docs/features/CODE-1/feature.json', JSON.stringify({ code: 'CODE-1', description: 'code', phase: 'Phase 1', status: 'PLANNED' }));
  let folders = null;
  await assert.rejects(async () => { ({ folders } = await run(cwd, { code: 'CODE-1', template: 'build', artifact: 'made.js' })); },
    /needs a Git project with an initial commit/);
  assert.equal(folders, null);
  assert.equal(existsSync(join(cwd, 'made.js')), false);
  assert.equal(existsSync(join(cwd, '.git')), false);
});
