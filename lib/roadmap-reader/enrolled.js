// Resolve the frozen evidence against the active records. Only the latter set status and ordering.
import { portableHistory } from '../roadmap-history-export.js';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { hash } from '../roadmap-journal.js';
import { liveRecordsConfig } from '../roadmap-live-records.js';
import { resolveFeaturesPath } from '../project-paths.js';
import { entryAt } from '../roadmap-entry-read.js';

export function restoreEvidence(snapshot, read, manifest) {
  const { data, dir: root, locations, history } = snapshot;
  const { digest, workspace, project, evidence } = data.enrollment;
  const folder = join(root, '.compose/roadmaps', digest);
  const portable = data.enrollment.catalog && !existsSync(join(folder, 'evidence.json'));
  const archive = JSON.parse(read(root, join(folder, portable ? 'catalog.json' : 'evidence.json'), 48 * 1024 * 1024));
  const live = liveRecordsConfig(root);
  if (
    workspace !== data.workspace ||
    hash(archive) !== (portable ? data.enrollment.catalog : evidence) ||
    !live ||
    relative(root, live.source) !== archive.source
  )
    throw Error('Enrollment evidence changed');
  if (portable)
    Object.assign(archive, {
      entries: [],
      changes: [],
      tasks: [],
      history: portableHistory(root, data.enrollment) ?? { events: [], invalid: 0, hasLog: false },
    });
  let sourceChanged = true;
  try {
    const text = read(root, live.source, 16 * 1024 * 1024);
    sourceChanged = createHash('sha256').update(text).digest('hex') !== archive.roadmapRevision;
    if (portable && !sourceChanged) archive.lines = text.split('\n');
  } catch {
    /* The canonical records remain usable without a current narrative copy. */
  }
  const sourceDir = resolveFeaturesPath(root);
  const old = new Map(archive.rows.map((r) => [r.code, r]));
  const resolve = new Map(),
    entries = new Map(),
    archived = new Map(archive.entries);
  const reasons = new Map(archive.changes.map((c) => [c.id, c.reason]));
  const oldDocs = new Map();
  const features = [],
    references = [];
  for (const f of data.features) {
    if (f.project !== project) throw Error('Enrollment project changed');
    const r = old.get(f.code);
    if (!r) {
      features.push(f);
      continue;
    }
    if (r.id !== f.code && !f.aliases?.includes(project + ':' + r.id)) throw Error('Legacy alias missing');
    for (const key of [r.id, f.code]) resolve.set(key, f.id);
    const files = manifest(sourceDir, r.id);
    delete files['feature.json'];
    oldDocs.set(f.id, join(sourceDir, r.id));
    Object.assign(f, {
      parent: r.parent,
      placed_by: r.placed_by,
      source: r.source,
      files: { ...files, ...f.files },
      legacyId: r.id,
      aliases: [...(f.aliases ?? []), r.id, f.code],
      statusNote: reasons.get(r.id),
      ambiguous: r.ambiguous,
      invalidRecord: r.invalidRecord || f.invalidRecord,
      bug: r.bug,
      landedWork: r.landedWork,
    });
    if (r.archived) {
      f.archived = true;
      references.push(f);
      entries.set(f.id, archived.get(r.id));
    } else {
      features.push(f);
      if (r.source.line && archive.lines)
        entries.set(f.id, entryAt(archive.lines, r.source.line, { mustName: r.id, sourceRel: r.source.file }));
    }
  }
  const tasks = archive.tasks.map((t) => ({ ...t, parent: resolve.get(t.parent) ?? t.parent }));
  const blocks = [...archive.groups];
  if (features.some((r) => r.parent === '@records'))
    blocks.push({ level: 'block', id: '@records', title: 'Records outside the narrative roadmap' });
  if (features.some((r) => r.parent === project))
    blocks.push({ level: 'block', id: project, title: 'New project records' });
  const historical = archive.history.events.map((e) => ({ ...e, code: resolve.get(e.code) ?? e.code }));
  history.events.push(...historical);
  history.hasLog ||= archive.history.hasLog;
  history.invalid += archive.history.invalid;
  Object.assign(data, {
    features,
    references,
    blocks,
    tasks,
    skipped: archive.skipped,
    extra: archive.extra,
    roadmapRevision: archive.roadmapRevision,
    archiveCount: archive.archiveCount,
    archiveUnavailable: archive.archiveUnavailable,
    project,
    importSummary: {
      sourceChanged,
      ...(portable ? { localEvidenceUnavailable: true } : {}),
      excluded: archive.excluded ?? archive.claims.filter((c) => c.disposition === 'exclude').length,
      source: archive.source,
    },
  });
  Object.assign(snapshot, { entries, oldDocs, resolve, path: live.source, head: archive.head });
  return snapshot;
}
