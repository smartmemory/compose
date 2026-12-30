/** One private build from start to merge with the real engine: a step whose agent the test plays, then the save and the merge. */
import './git-env-scrub.js';
import './own-port.js';
import { dirname, join } from 'node:path';
import { existsSync, rmSync } from 'node:fs';
import { runBuild } from '../../lib/build.js';
import { installAgentHarness, runBuildWithAgentFactory } from './ts-agent-harness.js';
import { listWork } from '../../lib/build-work/record.js';
import { addFileTest, project, git, put } from './build-work.js';

const spec = `version: 1
contracts:
  PhaseResult:
    phase: string
    artifact: string
    outcome: string
    summary: string
    files_changed: string[]?
    commit_hash: string?
flows:
  entry: work
  work:
    input:
      featureCode: string?
      description: string?
      implementer_agent: string?
      reviewer_agent: string?
    output:
      from: "\${ship.output}"
      contract: PhaseResult
    steps:
      - id: make
        agent: claude
        do: "write the output"
        out: PhaseResult
        ensure:
          - expr: "file_exists(result.artifact)"
        attempts: 1
      - id: ship
        after: [make]
        agent: claude
        do: "ship"
        out: PhaseResult
        attempts: 1
`;

/** `after` = steps behind ship, as text of the pipeline. `settings` = what the person has set for the project. */
export function start(t, action, { after = '', settings, tests = true } = {}) {
  const cwd = project(t);
  if (tests) addFileTest(cwd, 'result.txt');
  const code = 'CASE-1';
  const feature = 'docs/features/' + code;
  const record = feature + '/feature.json';
  put(cwd, '.compose/compose.json', JSON.stringify({ version: 2, workspaceId: 'test-private', capabilities: { stratum: true, lifecycle: true } }));
  put(cwd, record, JSON.stringify({ code, description: 'private build', phase: 'Phase 1', status: 'PLANNED' }));
  put(cwd, 'pipelines/private-case.stratum.yaml', spec + after);
  if (settings) put(cwd, '.compose/data/settings.json', JSON.stringify(settings));
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-qm', 'case');
  put(cwd, 'local-only.md', 'my draft');
  put(cwd, feature + '/design.md', 'approved input');
  let dispatched;
  const factory = (_type, opts) => ({
    async *run(prompt) {
      dispatched = opts.cwd;
      const artifact = action({ cwd, folder: opts.cwd, prompt, feature });
      yield { type: 'assistant', content: JSON.stringify({ phase: 'make', artifact, outcome: 'complete', summary: 'made' }) };
    }, interrupt() {}, get isRunning() { return false; },
  });
  t.after(() => {
    if (!existsSync(cwd)) return;
    for (const work of listWork(cwd)) rmSync(dirname(work.root), { recursive: true, force: true });
  });
  const options = { cwd, template: 'private-case', description: 'private build', skipTriage: true, gateOpts: { nonInteractive: true } };
  return {
    cwd, record, dispatched: () => dispatched,
    go: () => runBuildWithAgentFactory(runBuild, code, { ...options, connectorFactory: factory }),
    /** The same with the caller's engine, so that a second start meets the run of the first. */
    goWith: stratum => { installAgentHarness(stratum, factory, cwd); return runBuild(code, { ...options, stratum }); },
  };
}
