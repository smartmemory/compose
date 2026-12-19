// Assemble the read-only catalog in memory. Files are addressed only through this cut's manifest.
import { restoreEvidence } from './enrolled.js';
import { localPrerequisite } from '../roadmap-prerequisite.js';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join, relative, basename, dirname } from 'node:path';
import { journal, scopedHistory, locked, settleEnrollment } from '../roadmap-journal.js';
import { realpathSync } from 'node:fs';
import { portfolioCatalog } from './portfolio.js';
import { roadmapIndex } from '../roadmap-model.js';
import { deriveId } from '../discover-workspaces.js';
import { liveRecordsConfig } from '../roadmap-live-records.js';
import { buildRoadmapRecords } from '../roadmap-records-build.js';
import { guardedFile, entryAt } from '../roadmap-entry-read.js';
import { resolveFeaturesPath } from '../project-paths.js';
import { statusSource } from '../roadmap-config.js';
import { openLinks, archiveEntries } from './sources.js';
import { eventsOf, historyHead } from './history.js';

const digest = (text) => createHash('sha256').update(text).digest('hex');
const names = ['feature.json', 'design.md', 'plan.md', 'blueprint.md', 'report.md'];
const allowed = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/;

// No directory traversal, symlink escapes or arbitrary file paths from requests.
function read(root, path, max) {
  const file = guardedFile(path, root);
  if (statSync(file).size > max) throw new Error('File too large');
  return readFileSync(file, 'utf8');
}

// Record file hashes at capture so a later read cannot silently mix in a revised plan.
function manifest(dir, id) {
  if (!allowed.test(id)) return {};
  const files = {};
  for (const name of names) {
    try {
      files[name] = digest(read(dir, join(dir, id, name), 1024 * 1024));
    } catch {
      /* Unavailable evidence stays absent. */
    }
  }
  return files;
}

// Record-owned projects (including Compose itself) group by the recorded phase.
function featureCatalog(root, dir) {
  const items = [];
  const groups = new Map(),
    features = [],
    skipped = [];
  for (const folder of readdirSync(dir, { withFileTypes: true })) {
    if (!folder.isDirectory() || !allowed.test(folder.name)) continue;
    const file = join(dir, folder.name, 'feature.json');
    try {
      const f = JSON.parse(read(dir, file, 1024 * 1024));
      if (f.code !== folder.name || typeof f.status !== 'string') throw new Error();
      const title = String(f.phase || 'Unplaced');
      if (!groups.has(title)) groups.set(title, { id: title, title, level: 'block' });
      const links = (f.links ?? []).filter((l) => localPrerequisite(l)).map((l) => l.to_code);
      const deps = [
        ...new Set(
          [...(Array.isArray(f.depends_on) ? f.depends_on : []), ...links].filter((v) => typeof v === 'string'),
        ),
      ];
      items.push(f);
      features.push({
        level: 'feature',
        id: f.code,
        parent: title,
        title: String(f.description || f.code),
        status: f.status,
        priority: f.priority,
        depends_on: deps,
        source: { file: relative(root, file) },
      });
    } catch {
      skipped.push({ id: folder.name, reason: 'Missing or invalid feature record' });
    }
  }
  // A fully classified project uses its one validated hierarchy. A legacy phase is only a grouping hint.
  if (items.length && items.every((item) => item.level)) {
    const index = roadmapIndex({ workspace: deriveId({ root }).id, project: basename(root), items });
    groups.clear();
    for (const row of features) {
      const item = index.resolve(row.id);
      let owner = item;
      while (owner.parent) owner = index.resolve(owner.parent);
      const group = owner.level === 'initiative' ? owner.code : '@ungrouped';
      groups.set(group, {
        level: 'block',
        id: group,
        title: owner.level === 'initiative' ? owner.description : 'Independent features',
      });
      Object.assign(row, {
        parent: group,
        itemParent: item.parent,
        itemLevel: item.level,
        suggestions: item.links
          .filter((link) => link.kind === 'depends_on' && link.strength === 'soft')
          .map((link) => link.to_code),
        depends_on: item.links
          .filter((link) => link.kind === 'depends_on' && link.strength !== 'soft')
          .map((link) => link.to_code),
        aliases: item.aliases,
        dependencySource: 'feature.json',
      });
    }
  }
  return { records: [...groups.values(), ...features], not_parsed: skipped };
}

function catalogOf(root, dir) {
  const cfg = liveRecordsConfig(root);
  if (!cfg) return featureCatalog(root, dir);
  const text = read(cfg.workspace, cfg.source, 16 * 1024 * 1024);
  const roadmapFile = relative(cfg.workspace, cfg.source);
  const data = buildRoadmapRecords({
    text,
    root: cfg.workspace,
    roadmapFile,
    paths: cfg.paths,
    explicitEdges: true,
    knownDep: () => true,
    warn: () => {},
  });
  return { ...data, text, path: cfg.source, workspace: cfg.workspace };
}

// Keep roadmap membership and edges intact. A differing record is evidence, never a second inferred edge.
function withEvidence(row, dir, preferRecord) {
  const files = manifest(dir, row.id);
  const result = { ...row, files };
  if (preferRecord && !row.archived) result.statusNote = 'Roadmap status only. No matching status record.';
  if (!files['feature.json']) return result;
  try {
    const raw = read(dir, join(dir, row.id, 'feature.json'), 1024 * 1024);
    const record = JSON.parse(raw);
    if (digest(raw) !== files['feature.json'] || record.code !== row.id) throw new Error();
    if (/^bug\b/i.test(record.roadmap?.kind ?? record.kind ?? '')) result.bug = true;
    if (typeof record.status === 'string' && record.status.trim()) {
      if (preferRecord) {
        result.status = record.status;
        delete result.statusNote;
      }
      if (row.status !== record.status) result.statusNote = 'Roadmap: ' + row.status + ' · Record: ' + record.status;
    }
    if (row.archived) return result;
    const links = Array.isArray(record.links)
      ? record.links
          .filter((l) => localPrerequisite(l) && typeof l.to_code === 'string' && l.to_code)
          .map((l) => l.to_code)
      : [];
    if (row.source.line && (links.length || Array.isArray(record.depends_on))) {
      const legacy = Array.isArray(record.depends_on) ? record.depends_on : [];
      const deps = [...new Set([...legacy, ...links].filter((id) => typeof id === 'string' && id))];
      if (links.length && !row.dependencySource) {
        result.depends_on = deps;
        result.dependencySource = 'feature.json';
        return result;
      }
      const current = new Set(row.depends_on);
      if (current.size !== new Set(deps).size || deps.some((id) => !current.has(id))) result.alternative = deps;
    }
  } catch {
    result.invalidRecord = true;
    result.statusNote = 'Feature record unreadable or mismatched. Showing the roadmap status.';
  }
  return result;
}

export function readPortfolio(root) {
  root = realpathSync(root);
  return portfolioCatalog(root, deriveId({ root }).id, { read, manifest, digest });
}

export function capture(root) {
  const at = new Date().toISOString();
  const workspaceId = deriveId({ root }).id;
  const physical = realpathSync(root);
  let prior = journal(physical);
  if (prior.pending) {
    prior = locked(physical, (log) => settleEnrollment(physical, log, readPortfolio(physical)));
  }
  const portfolio = readPortfolio(physical);
  if (portfolio) {
    const log = journal(physical);
    if (prior.pending || prior.events.length !== log.events.length) throw Error('Portfolio changed');
    return portfolioSnapshot(root, workspaceId, at, portfolio, scopedHistory(log, workspaceId));
  }
  return captureSource(root);
}

// Offline re-import must read the original declarations without changing the live pointer.
export function captureSource(root) {
  const at = new Date().toISOString();
  const dir = resolveFeaturesPath(root);
  const { records, not_parsed: skipped, text, path, workspace } = catalogOf(root, dir);
  const blocks = [],
    features = [],
    tasks = [];
  const preferRecord = !!path && statusSource(root) === 'record';
  for (const { last_changed, ...row } of records) {
    // Without blame, last_changed is a placeholder. It must never become a date in the UI.
    if (row.level === 'block') blocks.push(row);
    if (row.level === 'task') tasks.push(row);
    if (row.level === 'feature') features.push(withEvidence(row, dir, preferRecord));
  }
  if (!features.length) throw new Error('No readable features');
  let log;
  try {
    log = read(root, join(root, '.compose/data/feature-events.jsonl'), 64 * 1024 * 1024);
  } catch {
    /* Optional audit log. */
  }
  const head = path ? historyHead(path) : null;
  const roadmapRevision = path ? digest(text) : null;
  const duplicates = new Set(skipped.filter((s) => s.reason === 'duplicate-id').map((s) => s.id));
  for (const row of features) if (duplicates.has(row.id)) row.ambiguous = true;
  const graph = path ? openLinks(workspace, path, features, read) : null;
  const archive = path ? archiveEntries(workspace, path, features, skipped, read) : null;
  const entries = archive?.entries ?? new Map();
  const references = [];
  for (const ref of archive?.references ?? []) {
    const row = withEvidence(ref, dir, preferRecord);
    if (!['COMPLETE', 'DONE', 'LANDED', 'SHIPPED'].includes(row.status) || row.invalidRecord) {
      entries.delete(row.id);
      continue;
    }
    references.push({ ...ref, files: row.files });
  }
  const restored = new Set(references.map((row) => row.id));
  for (let n = skipped.length - 1; n >= 0; n--)
    if (skipped[n].reason === 'unquoted-status' && restored.has(skipped[n].id)) skipped.splice(n, 1);
  const history = { ...eventsOf(log ?? ''), hasLog: log != null };
  const extra = [];
  if (path) {
    const members = new Set(features.map((f) => f.id));
    try {
      for (const id of readdirSync(dir)) {
        if (members.has(id) || !allowed.test(id)) continue;
        try {
          const record = JSON.parse(read(dir, join(dir, id, 'feature.json'), 1024 * 1024));
          if (record.code === id) extra.push(id);
          else skipped.push({ id, reason: 'Feature record does not match its folder' });
        } catch (error) {
          if (existsSync(join(dir, id, 'feature.json'))) skipped.push({ id, reason: 'Unreadable feature record' });
        }
      }
    } catch {
      /* A roadmap can stand alone. */
    }
  }
  if (path && digest(read(workspace, path, 16 * 1024 * 1024)) !== roadmapRevision) throw new Error('Source changed');
  const content = {
    graph,
    references,
    archiveCount: archive?.count ?? 0,
    archiveUnavailable: !!archive?.unavailable,
    roadmapRevision,
    blocks,
    features,
    tasks,
    skipped,
    extra,
    preferRecord,
  };
  const data = {
    ...content,
    revision: digest(JSON.stringify([content, [...entries], history, head])),
    cut: randomUUID(),
    workspace: deriveId({ root }).id,
    project: basename(root),
    at,
  };
  return {
    data,
    dir,
    path,
    head,
    lines: text?.split('\n'),
    history,
    entries,
  };
}

// Never attribute unscoped workspace history to one of several same-code records.
function portfolioSnapshot(root, workspace, at, { locations, config, plans, ...catalog }, history) {
  const content = {
    ...catalog,
    workspace,
    project: null,
    references: [],
    tasks: [],
    skipped: [],
    extra: [],
    graph: null,
    preferRecord: true,
    roadmapRevision: null,
  };
  const data = { ...content, revision: digest(JSON.stringify([content, history])), cut: randomUUID(), at };
  const snapshot = { data, dir: root, locations, history };
  return data.enrollment ? restoreEvidence(snapshot, read, manifest) : snapshot;
}

export function documentAt(snapshot, id, name) {
  const row =
    snapshot.data.features.find((item) => item.id === id) ?? snapshot.data.references.find((item) => item.id === id);
  if (row && snapshot.entries?.has(id) && name === 'entry') return snapshot.entries.get(id);
  if (!row) return null;
  if (name === 'entry' && snapshot.lines) {
    return entryAt(snapshot.lines, row.source.line, { mustName: id, sourceRel: row.source.file });
  }
  if (!names.includes(name) || !Object.hasOwn(row.files, name)) return null;
  const folder =
    name !== 'feature.json' && snapshot.oldDocs?.has(id)
      ? snapshot.oldDocs.get(id)
      : snapshot.locations
        ? dirname(snapshot.locations.get(id).file)
        : join(snapshot.dir, id);
  const text = read(snapshot.dir, join(folder, name), 1024 * 1024);
  if (digest(text) !== row.files[name]) return { changed: true };
  return { text, source: id + '/' + name, revision: row.files[name] };
}
