// Preserve explicit legacy path pairs as workspace locators, never write a second catalog.
import { dirname, join } from 'node:path';
import { existsSync, realpathSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolveRoadmapPath, resolveFeaturesPath } from './project-paths.js';
import { capture } from './roadmap-reader/snapshot.js';
import { roadmapService } from './roadmap-service.js';
import { hostPolicy } from './roadmap-host.js';
import { execFileSync } from 'node:child_process';

function enrolledRoot(path) {
  if (!existsSync(path)) return null;
  for (let dir = realpathSync(path); dirname(dir) !== dir; dir = dirname(dir)) {
    const manifest = join(dir, '.compose/roadmap-portfolio.json');
    if (existsSync(manifest) && enrollmentIn(manifest)) return dir;
  }
  return null;
}

function enrollmentIn(manifest) {
  try {
    return JSON.parse(readFileSync(manifest, 'utf8'))?.enrollment;
  } catch (error) {
    throw Error(manifest + ' cannot be read (' + error.message + '). Nothing was changed');
  }
}

const real = (path) => (existsSync(path) ? realpathSync(path) : path);
function assertSameWorkspace(root, roadmap, features) {
  const own = { roadmap: resolveRoadmapPath(root), features: resolveFeaturesPath(root) };
  if (real(roadmap) === real(own.roadmap) && real(features) === real(own.features)) return;
  throw Error(
    'Roadmap and features must name the same enrolled workspace. ' + root + ' is an enrolled workspace with its own ' +
    own.roadmap + ' and ' + own.features + ', and ' + roadmap + ' lies inside it. ' +
    'Run the command in ' + root + ', or move the inner project out of that folder. Nothing was changed',
  );
}

export function enrolledCommand(args, roadmap, features) {
  const root = enrolledRoot(roadmap) ?? enrolledRoot(features);
  if (!root) return null;
  assertSameWorkspace(root, roadmap, features);
  const [operation, input, target] = args;
  const val = (flag) => {
    const i = args.indexOf(flag);
    if (i < 0) return undefined;
    if (!args[i + 1]?.trim() || args[i + 1].startsWith('--')) throw Error(flag + ' needs a value');
    return args[i + 1].trim();
  };
  const { data } = capture(root,{readOnly:args.includes('--dry-run')});
  const { workspace, project } = data.enrollment;
  const find = (name) => data.features.find((f) => f.code === name || f.legacyId === name);
  const file = operation === 'file';
  const code = file ? input : find(input)?.code;
  if (!code || (!file && (!target || target.startsWith('--')))) throw Error('Supply a current feature and status');
  const values = { status: (file ? (val('--status') ?? 'PLANNED') : target).toUpperCase() };
  if (!file && values.status === 'COMPLETE')
    throw Error('COMPLETE needs landed evidence: compose roadmap complete ' + code + ' --commit <repository>=<sha> --owner-said "<quote>"');
  if (file) {
    values.description = val('--title');
    if (!values.description || /[\r\n]/.test(values.description)) throw Error('Supply a one-line title');
    if (val('--priority')) values.priority = val('--priority').toUpperCase();
    if (val('--blocks')) throw Error('Add reverse prerequisites separately on their dependent features');
    if (val('--depends'))
      values.dependencies = val('--depends')
        .split(',')
        .map((s) => {
          const id = s.trim();
          return { to_code: find(id)?.code ?? id };
        });
    const filing = {};
    for (const key of ['severity', 'target', 'kind', 'lane', 'came-from', 'source', 'phase'])
      if (val('--' + key)) filing[key] = val('--' + key);
    if (val('--body-file')) filing.body = readFileSync(val('--body-file'), 'utf8');
    if (Object.keys(filing).length) values.filing = filing;
  }
  const command = {
    workspace,
    project,
    code,
    operation: file ? 'create' : 'edit',
    values,
    revision: data.revision,
    request: randomUUID(),
    reason: val('--note') ?? (file ? 'File backlog item ' + code : 'Set ' + code + ' to ' + values.status),
  };
  const preview = roadmapService(root, 'preview', command);
  if (args.includes('--dry-run')) return preview;
  return roadmapService(root, 'apply', { ...command, digest: preview.digest });
}

function gitIn(path, ...args) {
  return execFileSync('git', args, { cwd: path, encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

// compose roadmap complete <CODE> --commit <repository>=<sha> [--commit ...] --owner-said "<quote>" [--by <who>] [--dry-run]
// The same enrolled 'complete' operation the API runs. The host binding's completion
// block still decides approval and which repositories count; landingEvidence still checks
// every commit (on origin/main, changes files, one per repository names the feature).
// This command only refreshes origin/main, expands short SHAs and puts the approver's
// words in the reason that the completion record and receipt keep.
export function enrolledComplete(args, roadmap, features) {
  const root = enrolledRoot(roadmap) ?? enrolledRoot(features);
  if (!root) throw Error('compose roadmap complete needs an enrolled workspace');
  assertSameWorkspace(root, roadmap, features);
  const one = (flag) => {
    const i = args.indexOf(flag);
    if (i < 0) return undefined;
    if (!args[i + 1]?.trim() || args[i + 1].startsWith('--')) throw Error(flag + ' needs a value');
    return args[i + 1].trim();
  };
  const specs = args.flatMap((a, i) => (a === '--commit' ? [args[i + 1] ?? ''] : []));
  const ownerSaid = one('--owner-said');
  const by = one('--by');
  if (!ownerSaid || /[\r\n]/.test(ownerSaid)) throw Error('Supply the approval as one line: --owner-said "<quote>"');
  if (!specs.length) throw Error('Supply at least one --commit <repository>=<sha>');
  const { data } = capture(root, { readOnly: args.includes('--dry-run') });
  const { workspace, project } = data.enrollment;
  const record = data.features.find((f) => f.code === args[1] || f.legacyId === args[1]);
  if (!record) throw Error('Supply a current feature');
  const repositories = hostPolicy(root)?.projects?.[project]?.completion?.repositories ?? {};
  const fetched = new Set();
  const evidence = specs.map((spec) => {
    const at = spec.indexOf('=');
    const repository = spec.slice(0, at), sha = spec.slice(at + 1);
    if (at < 1 || !/^[0-9a-fA-F]{7,40}$/.test(sha)) throw Error('Expected --commit <repository>=<sha>, got ' + JSON.stringify(spec));
    const binding = repositories[repository];
    if (!binding?.path) throw Error('Repository ' + repository + ' is not in the host binding completion list');
    if (!fetched.has(repository) && !args.includes('--no-fetch')) {
      fetched.add(repository);
      try { gitIn(binding.path, 'fetch', '-q', 'origin', 'main'); }
      catch (e) { console.error('WARNING roadmap complete: git fetch origin main failed in ' + repository + ', checking the last fetched origin/main: ' + (e.stderr || e.message).toString().trim()); }
    }
    let commit;
    try { commit = gitIn(binding.path, 'rev-parse', '--verify', '--quiet', sha + '^{commit}'); }
    catch { throw Error('No commit ' + sha + ' in ' + repository); }
    return { repository, commit };
  });
  const reason = 'Owner approved COMPLETE: "' + ownerSaid + '"' + (by ? ' (applied by ' + by + ')' : '');
  const command = {
    workspace,
    project,
    code: record.code,
    operation: 'complete',
    values: { evidence },
    revision: data.revision,
    request: randomUUID(),
    reason,
  };
  const preview = roadmapService(root, 'preview', command);
  if (args.includes('--dry-run')) return preview;
  return roadmapService(root, 'apply', { ...command, digest: preview.digest });
}
