// Assemble the read-only catalog in memory. Files are addressed only through this cut's manifest.
import { versionTags } from '../release-label.js';
import { fileVersion } from './file-version.js';
import { scopedSource } from './scope.js';
import { restoreEvidence } from './enrolled.js';
import { localCode, recordPrerequisites } from '../roadmap-prerequisite.js';
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join, relative, basename, dirname } from 'node:path';
import { journal, scopedHistory, locked, settleEnrollment, PENDING_FILING } from '../roadmap-journal.js';
import { realpathSync } from 'node:fs';
import { portfolioCatalog } from './portfolio.js';
import { membership } from '../roadmap-portfolio.js';
import { checkFactors, qualified, recordFaultText, roadmapIndex, unresolvedParents } from '../roadmap-model.js';
import { deriveId } from '../discover-workspaces.js';
import { liveRecordsConfig } from '../roadmap-live-records.js';
import { buildRoadmapRecords } from '../roadmap-records-build.js';
import { guardedFile, entryAt } from '../roadmap-entry-read.js';
import { resolveFeaturesPath } from '../project-paths.js';
import { membershipOf } from './membership.js';
import { tableRecords, excessTableRows } from './table.js';
import { statusSource, isNarrativeOwned } from '../roadmap-config.js';
import { openLinks, archiveEntries } from './sources.js';
import { eventsOf, historyHead } from './history.js';
import { recordSource } from './record-plans.js';
import { allowed, recordStatus } from './record-status.js';

const digest = (text) => createHash('sha256').update(text).digest('hex');
const badRecord = 'Missing or invalid feature record';
const names = ['feature.json', 'design.md', 'plan.md', 'blueprint.md', 'report.md'];

// No directory traversal, symlink escapes or arbitrary file paths from requests.
function read(root, path, max) {
  const file = guardedFile(path, root);
  if (statSync(file).size > max) throw new Error('File too large');
  return readFileSync(file, 'utf8');
}

// Record file hashes at capture so a later read cannot silently mix in a revised plan.
function manifest(dir, id, documents = names) {
  if (!allowed.test(id)) return {};
  const files = {};
  for (const name of documents) {
    try {
      files[name] = digest(read(dir, join(dir, id, name), 1024 * 1024));
    } catch {
      /* Unavailable evidence stays absent. */
    }
  }
  return files;
}

/** The short codes a parent declares as items of its members. Whether the member has them is said by the portfolio (composition.js). */
function declaredElsewhere(root) {
  try {
    return new Set((membershipOf(realpathSync(root))?.workspaces ?? []).flatMap((w) => w.links ?? []).map((id) => id.slice(id.indexOf(':') + 1)));
  } catch {
    return new Set(); // a malformed membership is reported by its own reader
  }
}

// Record-owned projects (including Compose itself) group by the recorded phase.
function featureCatalog(root, dir, allowEmpty) {
  const recordVersions = new Map([[dir, fileVersion(dir)]]);
  const workspace = deriveId({ root }).id;
  const items = [];
  const groups = new Map(),
    features = [],
    skipped = [];
  for (const folder of readdirSync(dir, { withFileTypes: true })) {
    if (!folder.isDirectory() || !allowed.test(folder.name)) continue;
    const file = join(dir, folder.name, 'feature.json');
    try {
      recordVersions.set(file, fileVersion(file));
      const plan = join(dir, folder.name, 'plan.md');
      recordVersions.set(plan, fileVersion(plan));
      // Overview can start from design folders that do not yet declare a record.
      if (allowEmpty && !lstatSync(file, { throwIfNoEntry: false })) continue;
      const f = JSON.parse(read(dir, file, 1024 * 1024));
      if (f.code !== folder.name || typeof f.status !== 'string' || !f.status.trim()) throw new Error();
      const title = String(f.phase || 'Unplaced');
      if (!groups.has(title)) groups.set(title, { id: title, title, level: 'block' });
      const { needs, fault } = recordPrerequisites(workspace, f.code, f);
      // Keep bad declarations visible without feeding malformed links to the index.
      items.push(fault ? { ...f, links: [] } : f);
      features.push({
        level: 'feature',
        id: f.code,
        parent: title,
        title: String(f.title || f.description || f.code),
        status: f.status,
        priority: f.priority,
        depends_on: needs,
        ...(fault && { invalidRecord: true, recordFault: fault }),
        source: { file: relative(root, file) },
      });
    } catch {
      skipped.push({ id: folder.name, reason: badRecord });
    }
  }
  const byCode = new Map(items.map((item) => [item.code, item]));
  const disconnected = unresolvedParents(items);
  const classified = items.length && items.every((item) => item.level);
  let index;
  const faults = new Map(),
    broken = new Set();
  const elsewhere = classified ? declaredElsewhere(root) : new Set();
  if (classified) {
    // Validate the connected portion without hiding declared prerequisites to orphans.
    const clean = items
      .filter((i) => !disconnected.has(i.code))
      .map((item) => ({
        ...item,
        links: item.links?.filter((link) => !disconnected.has(link.to_code) && (byCode.has(link.to_code) || !elsewhere.has(link.to_code))),
      }));
    index = clean.length && roadmapIndex({ workspace, project: workspace, items: clean }, faults, broken);
    groups.clear();
  }
  for (const row of features) {
    if (disconnected.has(row.id)) {
      const item = byCode.get(row.id);
      row.parent = '@unresolved-parent';
      row.itemLevel = item.level;
      row.declaredParent = item.parent ?? null;
      row.invalidRecord = true;
      row.statusNote = 'Unresolved parent · ' + (item.parent || 'not recorded');
      groups.set(row.parent, { id: row.parent, title: 'Unresolved parents', level: 'block' });
      continue;
    }
    if (!index) continue;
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
      suggestions: byCode
        .get(row.id)
        .links?.filter((link) => link.kind === 'depends_on' && link.strength === 'soft')
        .map((link) => link.to_code),
      aliases: item.aliases,
      dependencySource: 'feature.json',
      ...(faults.has(qualified(workspace, row.id)) && { linkFaults: faults.get(qualified(workspace, row.id)),
        removableLinks: index.misfits(row.id).map(({ kind, to_code }) => ({ kind, to_code })) }),
      // One record that does not fit is named and held back. The others stay readable (C6-D-1).
      ...(broken.has(qualified(workspace, row.id)) && { invalidRecord: true, recordFault: recordFaultText(byCode.get(row.id), true) }),
    });
  }
  const used = new Set(features.map((row) => row.parent));
  const visible = [...groups.values()].filter((g) => used.has(g.id));
  const subitems = new Map(items.filter(f => Array.isArray(f.items) && f.items.length).map(f => [f.code, f.items.length]));
  return { records: [...visible, ...features], not_parsed: skipped, recordVersions, subitems };
}

function catalogOf(root, dir, allowEmpty = false) {
  const cfg = liveRecordsConfig(root);
  if (!cfg) {
    if (!existsSync(dir) && (allowEmpty || membershipOf(realpathSync(root)))) return { records: [], not_parsed: [] };
    return featureCatalog(root, dir, allowEmpty);
  }
  scopedSource(root, cfg.workspace);
  scopedSource(root, cfg.source);
  const text = read(cfg.workspace, cfg.source, 16 * 1024 * 1024);
  const roadmapFile = relative(cfg.workspace, cfg.source);
  const data = buildRoadmapRecords({
    text,
    root: cfg.workspace,
    roadmapFile,
    paths: cfg.paths,
    mixedTables: cfg.mixedTables,
    explicitEdges: true,
    knownDep: () => true,
    warn: () => {},
  });
  if (!data.records.some((row) => row.level === 'feature')) {
    const table = tableRecords(text, roadmapFile);
    if (table) {
      // Even if none of the headings was readable, their diagnostics matter.
      table.not_parsed.push(...data.not_parsed.filter(row => row.reason === 'no-status-line'));
      if (!isNarrativeOwned(root) && existsSync(dir)) {
        const typed = featureCatalog(root, dir, allowEmpty);
        if (typed.records.some((row) => row.level === 'feature')) {
          const groups = new Set(typed.records.filter((r) => r.level === 'block').map((r) => r.id));
          const owners = new Map(typed.records.filter((r) => r.level === 'feature').map((r) => [r.id, r]));
          for (const row of table.records) {
            if (row.level !== 'feature') continue;
            const existing = owners.get(row.id);
            if (existing) {
              existing.tableSource = row.source;
              if (!typed.subitems.has(row.id) && existing.status !== row.status)
                existing.tableDrift = 'Roadmap: ' + row.status + ' · Record: ' + existing.status;
              continue;
            }
            if (!groups.has(row.parent)) {
              typed.records.push(table.records.find((b) => b.level === 'block' && b.id === row.parent));
              groups.add(row.parent);
            }
            typed.records.push(row);
          }
          typed.not_parsed.push(...excessTableRows(table.not_parsed, typed.subitems));
          return { ...typed, text, path: cfg.source, workspace: cfg.workspace, mixedTables: cfg.mixedTables };
        }
      }
      return { ...table, text, path: cfg.source, workspace: cfg.workspace, mixedTables: cfg.mixedTables };
    }
  }
  return { ...data, text, path: cfg.source, workspace: cfg.workspace, mixedTables: cfg.mixedTables };
}

// Keep roadmap membership and edges intact. A differing record is evidence, never a second inferred edge.
function withEvidence(row, dir, project, preferRecord, subitems, labels) {
  const files = manifest(dir, row.id);
  const result = { ...row, files, depends_on: [...new Set((row.depends_on ?? []).map(id => localCode(project, id)))] };
  const compare = (record) => {
    delete result.statusNote;
    return Object.assign(result, recordStatus(row, record, preferRecord));
  };
  if (!files['feature.json']) return compare(undefined);
  try {
    const raw = read(dir, join(dir, row.id, 'feature.json'), 1024 * 1024);
    const record = JSON.parse(raw);
    if (digest(raw) !== files['feature.json'] || record.code !== row.id) throw new Error();
    if (Array.isArray(record.items) && record.items.length) subitems?.set(row.id, record.items.length);
    if (typeof record.promotedFrom === 'string') result.promotedFrom = record.promotedFrom;
    if (/^bug\b/i.test(record.roadmap?.kind ?? record.kind ?? '')) result.bug = true;
    if (compare(record).invalidRecord || row.archived) return result;
    if (labels && record.tags) labels.set(row.id, versionTags(record.tags));
    if (record.planningFactors !== undefined) {
      try {
        result.planningFactors = checkFactors(record.planningFactors);
      } catch {
        result.invalidRecord = true;
        result.statusNote = [result.statusNote, 'Invalid planning factors. Verify this record.'].filter(Boolean).join(' · ');
      }
    }
    if (!row.source.line) return result;
    const { needs, typed, fault } = recordPrerequisites(project, row.id, record);
    if (fault) {
      result.invalidRecord = true;
      result.statusNote = [result.statusNote, fault].filter(Boolean).join(' · ');
    } else if (typed || Array.isArray(record.depends_on)) {
      if ((typed || row.source.table) && !row.dependencySource) {
        result.depends_on = needs;
        result.dependencySource = 'feature.json';
        return result;
      }
      const current = new Set(result.depends_on);
      if (current.size !== needs.length || needs.some(id => !current.has(id))) result.alternative = needs;
    }
  } catch {
    compare(null);
  }
  return result;
}

export function readPortfolio(root, broken, files = manifest, showAbsent = false, memory = null) {
  root = realpathSync(root);
  return portfolioCatalog(root, deriveId({ root }).id, { read, manifest: files, digest, memory }, broken, showAbsent);
}

/**
 * For a look at the records only: one whose feature.json and plan.md kept their stamps comes from `memory` ({ last, next, since }).
 * The other documents are not read here, so nothing kept depends on them. Whoever writes uses readPortfolio, always from disk.
 */
export function readRecords(root, showAbsent, memory) {
  return readPortfolio(root, undefined, (dir, id) => manifest(dir, id, ['feature.json']), showAbsent, memory);
}

// Replay needs project membership and the original assignment evidence, but
// never opens an attachment. Keep this shorter read out of the document cache.
export function activityCatalog(root) {
  return captureFor(root, { allowEmpty: true, showAbsent: true }, (dir, id) => manifest(dir, id, ['feature.json'])).data;
}

/** `showAbsent` is for the pages only: see portfolioCatalog. What starts or writes work reads without it, except the checks for a release hold and a dropped item, which would otherwise let that work pass. */
export function capture(root, options = {}) {
  return captureFor(root, options, manifest);
}

function captureFor(root, { readOnly = true, requested = [], allowEmpty = false, showAbsent = false }, files) {
  const at = new Date().toISOString();
  const workspaceId = deriveId({ root }).id;
  const physical = realpathSync(root);
  let prior = journal(physical);
  if (prior.pending) {
    if (prior.pending.operation === 'file-proposal') throw Error(PENDING_FILING);
    if (readOnly) throw Error('Pending roadmap change. Run compose roadmap durability recover.');
    prior = locked(physical, (log) => settleEnrollment(physical, log, readPortfolio(physical)));
  }
  const portfolio = readPortfolio(physical, new Set(), files, showAbsent);
  if (portfolio) {
    const log = journal(physical);
    if (log.pending || prior.pending || prior.events.length !== log.events.length) throw Error('Portfolio changed');
    return portfolioSnapshot(root, workspaceId, at, portfolio, scopedHistory(log, workspaceId), files);
  }
  return captureSource(root, requested, allowEmpty);
}

// Offline re-import must read the original declarations without changing the live pointer.
export function captureSource(root, requested = [], allowEmpty = false) {
  const at = new Date().toISOString();
  const dir = scopedSource(root, resolveFeaturesPath(root));
  const { records, not_parsed, text, path, workspace, recordVersions, tableLines, mixedTables } = catalogOf(root, dir, allowEmpty);
  const subitems = new Map();
  const labels = new Map();
  const blocks = [],
    features = [],
    tasks = [];
  const workspaceId = deriveId({ root }).id;
  const preferRecord = !!path && statusSource(root) === 'record';
  for (const { last_changed, ...row } of records) {
    // Without blame, last_changed is a placeholder. It must never become a date in the UI.
    if (row.level === 'block') blocks.push(row);
    if (row.level === 'task') tasks.push(row);
    if (row.level === 'feature') {
      const table = tableLines?.get(row.id);
      if (table && table.line === row.source.line) row.source.table = true;
      const feature = withEvidence(row, dir, workspaceId, preferRecord || (table && mixedTables === 'record'), table && subitems, labels);
      if (table?.headingStatus && table.headingStatus !== feature.status && feature.files['feature.json'] && !feature.invalidRecord)
        feature.headingStatus = table.headingStatus;
      if (table?.headingStatus && table.status !== table.headingStatus && !feature.files['feature.json'])
        feature.tableConflict = { code: row.id, heading: table.headingStatus, table: table.status };
      features.push(feature);
    }
  }
  const skipped = subitems.size ? [
    ...not_parsed.filter(item => !item.table),
    ...excessTableRows(not_parsed.filter(item => item.table), subitems),
  ] : not_parsed;
  if (!allowEmpty && !features.length && !membershipOf(realpathSync(root))) throw new Error('No readable features');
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
  // The saved parent snapshot and the combined read must include the same
  // integration evidence, even when no active item refers to it.
  let integrations;
  try {
    integrations = membershipOf(realpathSync(root))?.integrationItems;
  } catch {
    // A malformed composition must not hide the standalone roadmap.
  }
  const wanted = integrations ?? requested;
  const archive = path ? archiveEntries(workspace, path, features, skipped, read, wanted) : null;
  const entries = archive?.entries ?? new Map();
  const references = [];
  for (const ref of archive?.references ?? []) {
    const row = withEvidence(ref, dir, workspaceId, preferRecord);
    if (!['COMPLETE', 'DONE', 'LANDED', 'SHIPPED'].includes(row.status) || row.invalidRecord) {
      entries.delete(row.id);
      continue;
    }
    // Keep the source disagreement visible and hold downstream work for review.
    if (row.statusNote) row.invalidRecord = true;
    references.push(row);
  }
  const remaining = refs => {
    const restored = new Set(refs.map(row => row.id));
    return skipped.filter(row => row.reason !== 'unquoted-status' || !restored.has(row.id));
  };
  const history = { ...eventsOf(log ?? ''), hasLog: log != null };
  const extra = [];
  if (path) {
    // A record the folder scan already could not read is one entry, not two.
    const members = new Set([...features, ...skipped.filter((row) => row.reason === badRecord)].map((f) => f.id));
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
    skipped: remaining(references),
    extra,
    preferRecord,
  };
  const revision = digest(JSON.stringify([content, [...entries], history, head]));
  // A parent may request historical evidence the standalone owner never reads.
  // Derive both revisions from one file pass so a concurrent edit cannot split them.
  let ownerRevision = revision;
  if (!integrations && requested.size && references.length) {
    const local = new Set(features.flatMap(row => row.depends_on));
    const refs = references.filter(row => local.has(row.id));
    if (refs.length !== references.length) {
      const owner = { ...content, references: refs, skipped: remaining(refs) };
      ownerRevision = digest(JSON.stringify([owner, [...entries].filter(([id]) => local.has(id)), history, head]));
    }
  }
  const data = {
    ...content,
    revision,
    cut: randomUUID(),
    workspace: workspaceId,
    project: basename(root),
    at,
  };
  addVersionTags(data.features, labels);
  return {
    data,
    ownerRevision,
    dir,
    root: realpathSync(root),
    recordVersions,
    mixedTables,
    path,
    head,
    records: path ? null : recordSource(root, dir, null, historyHead),
    lines: text?.split('\n'),
    history,
    entries,
  };
}

// A presentation of feature.json, whose hash is already in the revision.
// Derive it after hashing so opening a newer reader cannot invalidate an approval.
function addVersionTags(features, labels) {
  for (const row of features) {
    const tags = labels.get(row.id);
    if (tags?.length && !row.invalidRecord && !row.ambiguous) row.versionTags = tags;
  }
}

// The log keeps every change. Only the projects in the combined roadmap today are shown, as items and as prerequisites.
function membersOnly(history, projects) {
  const member = (id) => projects.includes(id.slice(0, id.indexOf(':')));
  const row = (r) => r && { ...r, depends_on: r.depends_on.filter(member) };
  const events = history.events.filter((e) => member(e.id)).map((e) => ({ ...e, before: row(e.before), after: row(e.after) }));
  return { ...history, events, hasLog: events.length > 0 };
}

// Never attribute unscoped workspace history to one of several same-code records.
function portfolioSnapshot(root, workspace, at, { locations, recordVersions, config, plans, absent = [], ...catalog }, log, files) {
  const projects = [...membership(config).projects.keys()];
  const history = membersOnly(log, projects);
  const content = {
    ...catalog,
    workspace,
    project: null,
    references: [],
    tasks: [],
    skipped: absent,
    extra: [],
    graph: null,
    preferRecord: true,
    roadmapRevision: null,
  };
  const data = { ...content, revision: digest(JSON.stringify([content, history])), cut: randomUUID(), at };
  const physicalRoot = realpathSync(root);
  const records = recordSource(physicalRoot, physicalRoot, projects, historyHead);
  const snapshot = { data, dir: root, physicalRoot, locations, recordVersions, history, records };
  if (data.enrollment) restoreEvidence(snapshot, read, files);
  const labels = new Map();
  for (const { project, items } of plans) {
    for (const item of items) if (item.tags) labels.set(qualified(project, item.code), versionTags(item.tags));
  }
  addVersionTags(data.features, labels);
  return snapshot;
}

export function documentAt(snapshot, id, name) {
  const row =
    snapshot.data.features.find((item) => item.id === id) ?? snapshot.data.references.find((item) => item.id === id);
  if (row && snapshot.entries?.has(id) && name === 'entry') return snapshot.entries.get(id);
  if (!row) return null;
  if (name === 'entry' && snapshot.lines) {
    const { line, file, table } = row.tableSource ?? row.source;
    if (!line) return null;
    return entryAt(table ? snapshot.lines.slice(0, line) : snapshot.lines, line, { mustName: id, sourceRel: file });
  }
  if (!names.includes(name) || !Object.hasOwn(row.files, name)) return null;
  const folder =
    name !== 'feature.json' && snapshot.oldDocs?.has(id)
      ? snapshot.oldDocs.get(id)
      : snapshot.locations
        ? dirname(snapshot.locations.get(id).file)
        : join(snapshot.dir, id);
  if (snapshot.root) scopedSource(snapshot.root, join(folder, name));
  const text = read(snapshot.dir, join(folder, name), 1024 * 1024);
  if (digest(text) !== row.files[name]) return { changed: true };
  return { text, source: id + '/' + name, revision: row.files[name] };
}
