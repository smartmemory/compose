// Isolated, Git-enrolled project with a linked approval policy and clone helper.
import './git-env-scrub.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { capture } from '../../lib/roadmap-reader/snapshot.js';
import { prepareEnrollment, enroll } from '../../lib/roadmap-enrollment.js';
import { gitRules } from '../../lib/roadmap-git.js';
import { roadmapService } from '../../lib/roadmap-service.js';

export function git(root, ...args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: join(root, '..') },
  }).trim();
}
export function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-durability-')));
  const root = join(dir, 'sample');
  const old = process.env.COMPOSE_ROADMAP_POLICY;
  t.after(() => {
    if (old === undefined) delete process.env.COMPOSE_ROADMAP_POLICY;
    else process.env.COMPOSE_ROADMAP_POLICY = old;
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(join(root, '.compose'), { recursive: true });
  mkdirSync(join(root, 'docs/features'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ paths: { roadmap: 'docs/ROADMAP.md' } }));
  writeFileSync(join(root, 'docs/ROADMAP.md'), '### FIX-1 — Keep source\n**Status:** PLANNED\n');
  const review = { decisions: { sourceRevision: capture(root).data.revision }, work: [] };
  const { receipt, config } = prepareEnrollment(root, review);
  enroll(root, review, receipt.digest);
  const records = config.products[0].projects[0].records;
  writeFileSync(join(root, '.compose/roadmap-changes/.gitignore'), gitRules);
  writeFileSync(join(root, '.gitignore'), '**/evidence.json\n.compose/data/\n');
  git(root, 'init', '-q');
  git(root, 'config', 'user.name', 'Compose Test');
  git(root, 'config', 'user.email', 'compose@example.invalid');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'baseline');
  function bind(path) {
    process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({
      root: path,
      workspace: 'sample',
      actor: 'planner',
      projects: { sample: { records } },
    });
  }
  bind(root);
  const command = {
    workspace: 'sample',
    project: 'sample',
    code: 'FIX-1',
    operation: 'edit',
    reason: 'Include in delivery',
    request: 'test-select',
    values: { commitment: 'active' },
  };
  const prepare = (change = command) => ({ ...change, digest: roadmapService(root, 'preview', change).digest });
  const clone = () => {
    const path = join(dir, 'restored/sample');
    git(root, 'clone', '-q', '--no-local', root, path);
    // Clones do not inherit the source repository's local test identity.
    git(path, 'config', 'user.name', 'Compose Test');
    git(path, 'config', 'user.email', 'compose@example.invalid');
    bind(path);
    return path;
  };
  return { root, records, command, prepare, clone };
}
