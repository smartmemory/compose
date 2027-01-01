// T03. Read the project's own journal and registered Git objects. Never accept a caller's list of shipped features.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openLocalWork } from './work-control-host.js';
import { digest } from './work-contracts.js';
import { blobId, comparePackedTree, STAMP } from './release-identity.js';
import { readBlob, repository, tryGit } from './work-execution-targets.js';

/**
 * Packages of other folders carry no stamp. The one folder of a registered repository whose committed files the archive repeats,
 * with nothing missing, changed or added, is where it came from: { path, folder, commit }. Null when none or more than one does.
 */
export function packedFolder(root, directory) {
  const location = join(root, '.compose/data/work-control/policy.json');
  if (!existsSync(location)) return null;
  const policy = JSON.parse(readFileSync(location, 'utf8')), manifest = readFileSync(join(directory, 'package.json'));
  const paths = new Set(Object.keys(policy.execution?.repositories ?? {}).map(name => repository(policy, name).path));
  const found = [...paths].flatMap(path => foldersWith(path, manifest).filter(({ tree, commit }) =>
    comparePackedTree(directory, commit, tryGit(path, ['ls-tree', '-r', '-z', tree]))?.length === 0));
  return found.length === 1 ? found[0] : null;
}

/** Each folder of the checked-out commit that has exactly this package.json. */
function foldersWith(path, manifest) {
  const commit = tryGit(path, ['rev-parse', '--verify', 'HEAD^{commit}'])?.trim();
  if (!commit) return [];
  const wanted = blobId(manifest, commit);
  return (tryGit(path, ['ls-tree', '-r', '-z', commit]) ?? '').split('\0').flatMap(line => {
    const [head, name = ''] = line.split(/\t(.*)/s);
    if (head.split(' ')[2] !== wanted || !/(?:^|\/)package\.json$/.test(name)) return [];
    const folder = name.slice(0, -'package.json'.length);
    return [{ path, folder, commit, tree: folder ? commit + ':' + folder.slice(0, -1) : commit }];
  });
}

/** So many files without a review are kept by name. The others are counted. */
const NAMED_FILES = 200;

/** A byte-preserving build can prove a change directly. Generated or omitted files need stronger build evidence. */
export function inspectReleaseItems(root, identity, files, directory, from = null) {
  if (!directory || (!from && !files.has(STAMP)) || !files.has('package.json')) return null;
  const host = openLocalWork(root, { system: true });
  if (!host) return null;
  const location = join(root, '.compose/data/work-control/policy.json');
  const original = readFileSync(location, 'utf8'), policy = JSON.parse(original);
  if (policy.workspace !== host.workspace || policy.project !== host.project ||
      (policy.roadmapProject ?? policy.project) !== host.roadmapProject) return null;
  const items = [], sources = new Map(), covered = new Set([STAMP]);
  const reviewed = host.reviewEvidence(item => item.features.length === 1);
  for (const item of reviewed) {
    const filed = host.status(item.work).intake?.features;
    if (filed?.length !== 1 || filed[0].module !== null || filed[0].code !== item.features[0]) continue;
    const matching = confirmedChanges(item).filter(change => {
      const { path } = repository(policy, change.repository);
      if (!sources.has(path)) sources.set(path, from ? from.path === path : matchingSource(path, identity, directory));
      return sources.get(path);
    });
    if (matching.length !== 1) continue;
    const [change] = matching, { repository: name, reviewed: head, landed, repositories } = change;
    if (!included(repository(policy, name).path, change, identity.commit, files, from?.folder)) continue;
    for (const path of change.paths) covered.add(path.slice(from?.folder?.length ?? 0));
    items.push({ feature: filed[0].code, revision: filed[0].sha256, work: item.work, workVersion: item.evidence.current,
      repository: name, reviewed: head, landed, parts: { verified: matching.length, total: repositories } });
  }
  if (!items.length || readFileSync(location, 'utf8') !== original) return null;
  const others = [...files.keys()].filter(path => !covered.has(path)).sort();
  return { workspace: host.workspace, project: host.roadmapProject, items, others: { total: others.length, names: others.slice(0, NAMED_FILES) } };
}

/** Require an independent exact review of this version and a confirmed landing for all of its repositories. */
function confirmedChanges({ evidence }) {
  const detail = evidence.details.find(row => row.number === evidence.current);
  const attempt = detail?.attempts.at(-1);
  if (evidence.holds.length || attempt?.state !== 'landed') return [];
  const passed = evidence.reviews.some(row => row.current && row.covers && row.basis === 'exact' && row.verdict === 'pass' &&
    !row.replaced && !row.rejected && row.version === evidence.current && !detail.authors?.includes(row.by));
  if (!passed || !detail.authors?.length) return [];
  return detail.repositories.flatMap(({ name, base, head, files }) => {
    const landing = attempt.repositories.find(r => r.name === name && r.state === 'succeeded');
    if (!landing?.commit || !head.verified || !base.verified || !files?.total || files.total !== files.rows.length) return [];
    if (!files.rows.every(row => ['added', 'changed'].includes(row.change))) return [];
    // Counted from every repository of the work, including one that cannot be verified here.
    return [{ repository: name, reviewed: head.commit, landed: landing.commit, paths: files.rows.map(row => row.path),
      repositories: detail.repositories.length }];
  });
}

// Require a registered source commit with the packaged name and version. A copied stamp alone is insufficient.
function matchingSource(path, identity, directory) {
  const contents = tryGit(path, ['cat-file', 'blob', identity.commit + ':package.json']);
  if (!contents) return false;
  const meta = JSON.parse(contents);
  if (meta.name !== identity.package || meta.version !== identity.version) return false;
  const listing = tryGit(path, ['ls-tree', '-r', '-z', identity.commit]);
  const extra = comparePackedTree(directory, identity.commit, listing);
  return extra !== null && extra.every(name => name === STAMP);
}

/** Check all reviewed paths against the landed and built trees, then compare the actual packed bytes. A path outside the packed
 * folder is not in the package. */
function included(path, { reviewed, landed, paths }, built, files, folder = '') {
  if (tryGit(path, ['merge-base', '--is-ancestor', landed, built]) === null) return false;
  for (const revision of new Set([landed, built])) {
    if (revision !== reviewed && tryGit(path, ['--literal-pathspecs', 'diff', '--quiet', '--no-ext-diff',
      '--no-textconv', reviewed, revision, '--', ...paths]) === null) return false;
  }
  for (const name of paths) {
    const packed = name.startsWith(folder) ? name.slice(folder.length) : null;
    if (packed === null || !files.has(packed)) return false;
    const row = tryGit(path, ['--literal-pathspecs', 'ls-tree', reviewed, '--', name]);
    const blob = /^100(?:644|755) blob ([a-f0-9]+)\t/.exec(row)?.[1];
    if (!blob) return false;
    const bytes = readBlob(path, blob);
    if (digest(bytes) !== files.get(packed)) return false;
  }
  return true;
}
