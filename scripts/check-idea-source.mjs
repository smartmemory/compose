#!/usr/bin/env node
// Rehearse first import from an immutable input copy. Report counts and optional line references.
// This does not test an existing provider's overlays or authorize a migration.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { parseIdeabox, serializeIdeabox } from '../lib/ideabox.js';
import { renderIdeaboxFrom } from '../lib/fluid/render-ideabox.js';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { resolveIdeaboxPath } from '../lib/project-paths.js';
import { inspectIdeaSource } from '../lib/fluid/idea-source.js';
import { hashMarkdown } from '../lib/fluid/ideabox-manifest.js';
import { LocalFluidProvider } from '../lib/fluid/local-provider.js';
import { ensureIdeaboxMigrated, IdeaboxUnreadable } from '../lib/fluid/ideabox-migrate.js';
import { ideaboxView } from '../lib/fluid/ideabox-view.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { withOwnership } from '../lib/roadmap-reader/membership.js';
import { reconcileIdeas } from '../lib/fluid/idea-reconciliation.js';

const options = process.argv.slice(3);
const detailed = options.includes('--review');
if (!process.argv[2] || process.argv[2].startsWith('--') ||
    new Set(options).size !== options.length || options.some(flag => !['--review', '--roadmap', '--roundtrip'].includes(flag)))
  throw new Error('Usage: node scripts/check-idea-source.mjs WORKSPACE [--review] [--roadmap] [--roundtrip]');
const workspace = resolve(process.argv[2]);
const source = resolveIdeaboxPath(workspace);
const bytes = readFileSync(source);
const revision = hashMarkdown(bytes.toString('utf8'));
const review = inspectIdeaSource(bytes.toString('utf8'));
const root = mkdtempSync(join(tmpdir(), 'test_compose_idea_source_'));
try {
  const path = join(root, 'docs', 'product', 'ideabox.md');
  mkdirSync(join(root, 'docs', 'product'), { recursive: true });
  writeFileSync(path, bytes, { mode: 0o600 });
  const provider = await new LocalFluidProvider().init(root);
  let blocked = false;
  try {
    await ensureIdeaboxMigrated(provider, path);
  } catch (error) {
    if (!(error instanceof IdeaboxUnreadable)) throw error;
    blocked = true;
  }
  if (blocked !== !!review?.blocked) throw Error('Inspection and import disagree');
  if (blocked && (await provider.listRecords()).length) throw Error('Refusal left records');
  if (!blocked && (await ensureIdeaboxMigrated(provider, path)).imported.length) throw Error('Retry wrote records');
  let roundtrip;
  if (options.includes('--roundtrip')) {
    roundtrip = blocked ? { skipped: 'blocked' } : await verifyProjection(provider, path);
  }
  let comparison;
  if (options.includes('--roadmap')) {
    const data = withOwnership(workspace, capture(workspace).data);
    const { items, ...revisions } = reconcileIdeas(review ?? { revision, rows: [] }, data);
    const counts = {};
    for (const { reasons } of items)
      for (const reason of reasons) counts[reason] = (counts[reason] ?? 0) + 1;
    comparison = {
      ...revisions, ids: items.length, flagged: items.filter(i => i.reasons.length).length,
      counts, ...(detailed && { items }),
    };
  }
  if (!readFileSync(path).equals(bytes) || !readFileSync(source).equals(bytes)) throw Error('Source changed');
  const { ideas, killed, clusters } = await ideaboxView(provider);
  const rows = review?.rows ?? [];
  const groups = new Map();
  for (const { id, ids, line, section } of rows) {
    if (!groups.has(id)) groups.set(id, []);
    const category = ['Ideas', 'Promoted Ideas', 'Killed Ideas'].includes(section) ? section : 'Other';
    groups.get(id).push({ line, category, ids });
  }
  const repeated = [...groups].filter(([, entries]) => entries.length > 1);
  const sameSection = repeated.filter(([, entries]) => new Set(entries.map(e => e.category)).size < entries.length);
  const inspect = [...groups].filter(([, entries]) => entries.length > 1 || entries.some(e => e.ids.length > 1));
  console.log(JSON.stringify({
    revision, headings: review?.rows.length ?? 0, distinctLeadingIds: review?.distinct ?? 0,
    repeatedLeadingIds: review?.repeated ?? 0, multipleIds: review?.rows.filter(r => r.ids.length > 1).length ?? 0,
    repeatedWithinCategory: sameSection.length,
    ...(detailed && { review: Object.fromEntries(inspect) }),
    roundtrip, comparison, blocked, imported: { ideas: ideas.length, killed: killed.length, clusters: clusters.length },
  }));
  if (blocked) process.exitCode = 2;
  else if (roundtrip && !roundtrip.ok) process.exitCode = 3;
} finally {
  rmSync(root, { recursive: true, force: true });
}

// Compare every parsed field by identity. Never print bodies, labels, notes or
// titles on a mismatch. A stable projection alone cannot prove the first import.
async function verifyProjection(provider, path) {
  const markdown = await renderIdeaboxFrom(provider, { outPath: path });
  const before = parseIdeabox(bytes.toString('utf8'));
  const after = parseIdeabox(markdown);
  const rows = source => [...source.ideas, ...source.killed];
  const index = new Map(rows(after).map(row => [row.id, row]));
  const changed = [];
  for (const row of rows(before)) {
    const other = index.get(row.id);
    index.delete(row.id);
    const fields = other ? [...new Set([...Object.keys(row), ...Object.keys(other)])]
      .filter(k => !isDeepStrictEqual(row[k], other[k])) : ['missing'];
    if (fields.length) changed.push({ id: row.id, fields });
  }
  for (const id of index.keys()) changed.push({ id, fields: ['unexpected'] });
  const identities = rows(before).length === rows(after).length &&
    new Set(rows(after).map(i => i.id)).size === rows(after).length;
  const clusters = isDeepStrictEqual(before.clusters, after.clusters);
  const stable = serializeIdeabox(after) === markdown;
  const restore = join(root, 'test_compose_restore');
  mkdirSync(restore);
  const copy = join(restore, 'ideabox.md');
  writeFileSync(copy, markdown, { mode: 0o600 });
  const second = await new LocalFluidProvider().init(restore);
  await ensureIdeaboxMigrated(second, copy);
  const restored = await renderIdeaboxFrom(second, { outPath: copy }) === markdown;
  const ok = identities && !changed.length && clusters && stable && restored;
  return { ok, identities, clusters, stable, restored, changed: changed.length, ...(detailed && { differences: changed }) };
}
