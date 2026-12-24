// The plan as its records were committed. One commit is one complete plan: every record of that tree, nothing from an event log.
import { join, posix } from 'node:path';
import { membership } from '../roadmap-portfolio.js';
import { gitIn } from './git-read.js';
import { allowed } from './record-status.js';

const POINTER = '.compose/roadmap-portfolio.json';
const MAX_RECORD = 1024 * 1024;
const literal = (path) => path.replace(/[\\*?[\]]/g, '\\$&');

/** Where the records lie: one folder for a single project, the folders of the committed manifest for a combined roadmap. */
function scopes(source, text) {
  if (!source.combined) return [{ project: null, folder: source.folder }];
  const { products, projects } = membership(JSON.parse(text));
  return [...projects.values()].map((p) => ({
    project: p.id,
    folder: posix.join(products.get(p.product).root, p.records),
  }));
}

// A blob never changes, so versions that share a record read it once.
function blobs(root, ids, held) {
  const wanted = [...new Set(ids)].filter((id) => !held.has(id));
  if (!wanted.length) return held;
  const out = gitIn(root, ['cat-file', '--batch'], { input: Buffer.from(wanted.join('\n') + '\n'), encoding: 'buffer' });
  let at = 0;
  for (const id of wanted) {
    const line = out.indexOf(10, at);
    const [, type, size] = out.toString('utf8', at, line).split(' ');
    if (type !== 'blob') throw new Error('Unreadable committed record');
    const end = line + 1 + Number(size);
    held.set(id, Number(size) > MAX_RECORD ? null : out.toString('utf8', line + 1, end));
    at = end + 1;
  }
  return held;
}

const strings = (list) => (Array.isArray(list) ? list.filter((v) => typeof v === 'string' && v) : []);

function row(item, project) {
  const name = (code, owner = project) => (owner == null ? code : owner + ':' + code);
  const links = (item.links ?? []).filter(
    (l) => l?.kind === 'depends_on' && typeof l.to_code === 'string' && (project != null || l.to_project === undefined),
  );
  const to = (list) => list.map((l) => name(l.to_code, l.to_project ?? project));
  return {
    title: String(item.description || item.code),
    status: item.status,
    priority: item.priority ?? null,
    phase: item.phase == null ? null : String(item.phase),
    ...(item.parent && { parent: name(item.parent) }),
    ...(item.commitment && { commitment: item.commitment }),
    depends_on: [...new Set([
      ...(project == null ? strings(item.depends_on) : []),
      ...to(links.filter((l) => l.strength !== 'soft')),
    ])].sort(),
  };
}

/** Every record of one commit. Throws when that commit holds no plan that could be read whole. */
export function recordPlan(source, sha, held = new Map()) {
  const { root } = source;
  const text = source.combined ? gitIn(root, ['show', sha + ':./' + POINTER]) : null;
  const rows = new Map(), omitted = new Set(), projects = new Set(), aliases = new Map();
  const found = scopes(source, text).map((scope) => {
    const listed = gitIn(root, ['ls-tree', '-r', '-z', sha, ...(scope.folder === '.' ? [] : ['--', scope.folder + '/'])]);
    const files = listed.split('\0').filter(Boolean).flatMap((entry) => {
      const [meta, path] = entry.split('\t');
      const [mode, , blob] = meta.split(' ');
      const parts = posix.relative(scope.folder, path).split('/');
      return parts.length === 2 && parts[1] === 'feature.json' ? [{ code: parts[0], blob, plain: mode.startsWith('100') }] : [];
    });
    return { ...scope, files };
  });
  blobs(root, found.flatMap((s) => s.files.filter((f) => f.plain).map((f) => f.blob)), held);
  for (const { project, files } of found) {
    for (const { code, blob, plain } of files) {
      const id = project == null ? code : project + ':' + code;
      let item = null;
      try {
        item = plain && allowed.test(code) ? JSON.parse(held.get(blob)) : null;
      } catch {
        /* Named as left out below. */
      }
      if (item?.code !== code || typeof item.status !== 'string' || !item.status.trim()) {
        omitted.add(id);
        continue;
      }
      rows.set(id, row(item, project));
      if (project != null) projects.add(project);
      for (const old of strings(item.aliases)) aliases.set(project == null ? old : project + ':' + old, id);
    }
  }
  if (!rows.size) throw new Error('No committed records');
  for (const r of rows.values()) r.depends_on = [...new Set(r.depends_on.map((id) => (rows.has(id) ? id : aliases.get(id) ?? id)))].sort();
  return { rows, omitted, projects };
}

/** Commits that touched a record, newest first, on this branch only. */
export function recordLog(source, head, limit) {
  const { root } = source;
  const text = source.combined ? gitIn(root, ['show', head + ':./' + POINTER]) : null;
  const paths = scopes(source, text).map((s) => ':(glob)' + (s.folder === '.' ? '' : literal(s.folder) + '/') + '*/feature.json');
  if (source.combined) paths.push(':(glob)' + POINTER);
  return gitIn(root, ['log', '--first-parent', '-' + limit, '--format=%H%x00%cI%x00%an%x00%s', head, '--', ...paths], { globs: true });
}

/** null when this snapshot's records cannot be read from Git, else where they are and the commit it stands on. */
export function recordSource(root, dir, combined, head) {
  const at = combined ? root : dir;
  const sha = head(join(at, 'record'));
  return sha ? { root: at, folder: '.', combined, head: sha } : null;
}
