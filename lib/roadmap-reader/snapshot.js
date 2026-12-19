// Assemble the read-only catalogue in memory. Files are addressed only through this cut's manifest.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join, relative, basename } from 'node:path';
import { liveRecordsConfig } from '../roadmap-live-records.js';
import { buildRoadmapRecords } from '../roadmap-records-build.js';
import { guardedFile, entryAt } from '../roadmap-entry-read.js';
import { resolveFeaturesPath } from '../project-paths.js';
import { statusSource } from '../roadmap-config.js';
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
      const links = (f.links ?? []).filter((l) => l.kind === 'depends_on').map((l) => l.to_code);
      const deps = [
        ...new Set(
          [...(Array.isArray(f.depends_on) ? f.depends_on : []), ...links].filter((v) => typeof v === 'string'),
        ),
      ];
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
  if (digest(read(cfg.workspace, cfg.source, 16 * 1024 * 1024)) !== digest(text)) throw new Error('Source changed');
  return { ...data, text, path: cfg.source };
}

// Keep roadmap membership and edges intact. A differing record is evidence, never a second inferred edge.
function withEvidence(row, dir, preferRecord) {
  const files = manifest(dir, row.id);
  const result = { ...row, files };
  if (preferRecord) result.statusNote = 'Roadmap status only. No matching status record.';
  if (!files['feature.json']) return result;
  try {
    const raw = read(dir, join(dir, row.id, 'feature.json'), 1024 * 1024);
    const record = JSON.parse(raw);
    if (digest(raw) !== files['feature.json'] || record.code !== row.id) throw new Error();
    if (typeof record.status === 'string') {
      if (preferRecord) {
        result.status = record.status;
        delete result.statusNote;
      }
      if (row.status !== record.status) result.statusNote = 'Roadmap: ' + row.status + ' · Record: ' + record.status;
    }
    if (row.source.line && Array.isArray(record.depends_on)) {
      const deps = record.depends_on.filter((id) => typeof id === 'string');
      const current = new Set(row.depends_on);
      if (current.size !== new Set(deps).size || deps.some((id) => !current.has(id))) result.alternative = deps;
    }
  } catch {
    result.statusNote = 'Feature record unreadable or mismatched. Showing the roadmap status.';
  }
  return result;
}

export function capture(root) {
  const at = new Date().toISOString();
  const dir = resolveFeaturesPath(root);
  const { records, not_parsed: skipped, text, path } = catalogOf(root, dir);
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
  const revision = digest(text ?? JSON.stringify(features));
  const extra = [];
  if (path) {
    const members = new Set(features.map((f) => f.id));
    try {
      for (const id of readdirSync(dir)) {
        if (members.has(id) || !allowed.test(id)) continue;
        try {
          if (JSON.parse(read(dir, join(dir, id, 'feature.json'), 1024 * 1024)).code === id) extra.push(id);
        } catch {
          /* Only readable, matching records qualify. */
        }
      }
    } catch {
      /* A roadmap can stand alone. */
    }
  }
  const data = {
    extra,
    preferRecord,
    cut: randomUUID(),
    project: basename(root),
    at,
    revision,
    blocks,
    features,
    tasks,
    skipped,
  };
  return {
    data,
    dir,
    path,
    head,
    lines: text?.split('\n'),
    history: { ...eventsOf(log ?? ''), hasLog: log != null },
  };
}

export function documentAt(snapshot, id, name) {
  const row = snapshot.data.features.find((item) => item.id === id);
  if (!row) return null;
  if (name === 'entry' && snapshot.lines) {
    return entryAt(snapshot.lines, row.source.line, { mustName: id, sourceRel: row.source.file });
  }
  if (!names.includes(name) || !Object.hasOwn(row.files, name)) return null;
  const text = read(snapshot.dir, join(snapshot.dir, id, name), 1024 * 1024);
  if (digest(text) !== row.files[name]) return { changed: true };
  return { text, source: id + '/' + name, revision: row.files[name] };
}
