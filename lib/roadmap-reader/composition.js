import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { deriveId } from '../discover-workspaces.js';
import { completed } from './plan-projection.js';
import { sameShort } from './groups.js';
import { initiativeMatches } from './initiative.js';
import { membershipOf, membershipRevision, sourceRevision } from './membership.js';
import { capture } from './snapshot.js';
import { projectRoadmap } from './relationships.js';
import { itemStatusOf } from '../item-statuses.js';
import { withShown } from '../shown-status.js';
function check(ok) {
  if (!ok) throw Error('Invalid roadmap membership');
}
// Only the server (or an explicit local registry) can resolve workspace identities.
// Pin the physical directory and declarations, then check them again after the worker read.
export function bindRoadmaps(root, resolve) {
  root = realpathSync(root);
  const nodes = [],
    seen = new Set(),
    roots = new Set();
  function visit(id, path, portfolioOnly) {
    if (seen.has(id)) return;
    check(seen.size < 64);
    seen.add(id);
    let member, dir;
    try {
      check(typeof path === 'string' && path.length > 0);
      dir = realpathSync(path);
      check(!roots.has(dir) && deriveId({ root: dir }).id === id);
      member = membershipOf(dir);
    } catch {
      if (nodes.length === 0) throw Error('Invalid roadmap membership');
      nodes.push({ id });
      return;
    }
    roots.add(dir);
    nodes.push({ id, root: dir, member, ...(portfolioOnly && { portfolioOnly: true }) });
    for (const link of member?.workspaces ?? []) {
      let next;
      try {
        next = resolve(link.id);
      } catch {
        /* ambiguous registrations are unavailable */
      }
      visit(link.id, next?.root, next?.portfolioOnly);
    }
  }
  visit(deriveId({ root }).id, root);
  return nodes[0].member ? nodes : [];
}

// Compare only independent roadmaps explicitly available to this server. No
// browser-supplied value is resolved as a path or registered as a workspace.
export function comparisonPeers(currentRoot, bindings) {
  const choices = new Map();
  for (const { id, root, portfolioOnly } of bindings) {
    if (root === currentRoot || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(id)) continue;
    try {
      if (!membershipOf(root)) choices.set(id, { id, root, ...(portfolioOnly && { portfolioOnly: true }) });
    } catch {
      // Fail closed for stale bindings and unreadable declarations.
    }
  }
  return choices;
}

// Enrollment attaches a reviewed explanation for preserving a status.
// Legacy readers use the same field for conflicting or missing evidence.
function statusDisputed(data, row) {
  return row.statusNote && !(data.importSummary && row.legacyId);
}
function project(data, root) {
  return withShown(projectRoadmap(data).features, itemStatusOf(root, data.project)).map((row) => ({
    id: row.id,
    title: row.title,
    status: row.status,
    ...(row.shown && { shown: row.shown }),
    group: row.parent,
    priority: row.priority,
    project: row.project,
    product: row.product,
    ...(typeof row.promotedFrom === 'string' && { promotedFrom: row.promotedFrom }),
    planningFactors: row.planningFactors,
    repositories: row.repositories,
    source: row.source?.table ? 'Roadmap table' : 'Feature record',
    note:
      [
        row.statusNote,
        row.tableDrift,
        ...(row.review ?? []).map((r) => 'Check prerequisite ' + r.id + ' (' + r.reason + ')'),
      ]
        .filter(Boolean)
        .join(' · ') || undefined,
    declaredParent: row.declaredParent,
    depends_on: row.depends_on,
    prerequisites: row.prerequisites,
    ...(row.ambiguous && { ambiguous: true }),
    uncertain: !!(row.invalidRecord || row.ambiguous || statusDisputed(data, row) || row.review?.length),
  }));
}
// Historical evidence can settle a prerequisite. It never increases the
// current workload and a parent may only speak for its integration items.
function archivedEvidence(data, member) {
  const owned = member && new Set(member.integrationItems ?? []);
  const active = new Set(data.features.map(row => row.id));
  return data.references.filter(row =>
    row.archived && completed(row) &&
    !row.invalidRecord && !row.ambiguous && !statusDisputed(data, row) && !row.review?.length &&
    !active.has(row.id) && (!owned || owned.has(row.id))
  ).map(({ id, title, status }) => ({
    id, title, status, source: 'Archived completion', group: 'History', archived: true, depends_on: [],
  }));
}
// An enrolled project writes its ids with the project in front ("desk:PLAN-4"). A parent's own copy and its link may
// leave that out. Exactly one match counts: two projects with the same short code stay unresolved.
export function namedBy(rows, code) {
  const exact = rows.find((r) => r.id === code);
  if (exact) return exact;
  const found = sameShort(rows, code);
  return found.length === 1 ? found[0] : undefined;
}
export function composedRoadmaps(nodes, held) {
  const review = held && initiativeMatches(held);
  if (!nodes.length) return null;
  const byId = new Map(),
    issues = [];
  // A parent can be the only consumer of an archived child item.
  // Collect all requests before reading a shared owner, regardless of traversal order.
  const requested = new Map(nodes.map(({ id, member }) => [id, new Set(member?.integrationItems)]));
  for (const { member } of nodes)
    for (const child of member?.workspaces ?? [])
      for (const code of child.links ?? []) requested.get(child.id)?.add(code);
  const workspaces = nodes.map(({ id, root, member, portfolioOnly, openedAs = root }) => {
    const item = { id, children: (member?.workspaces ?? []).map((w) => w.id), rows: [], references: [], links: [] };
    if (portfolioOnly) item.portfolioOnly = true;
    byId.set(id, item);
    try {
      // Preserve the opened name in source revisions while pinning the actual folder.
      check(root && realpathSync(openedAs) === root && deriveId({ root: openedAs }).id === id);
      const snapshot = capture(openedAs, { readOnly: true, requested: requested.get(id), showAbsent: true });
      const { data, ownerRevision } = snapshot;
      check(data.workspace === id);
      item.revision = data.revision;
      item.ownerRevision = ownerRevision ?? data.revision;
      item.membershipRevision = membershipRevision(member);
      item.sourceRevision = sourceRevision(data, root, item.membershipRevision);
      item.at = data.at;
      item.references = archivedEvidence(data, member);
      item.rows = project(data, root);
      review?.include(snapshot);
      item.excluded = data.skipped?.length ?? 0;
    } catch (error) {
      item.unavailable = true;
      item.unavailableReason = !root
        ? 'Open this workspace separately to confirm its identity'
        : error?.message === 'No readable features'
          ? 'No readable roadmap records in this workspace. Design documents alone do not establish status.'
          : error?.code === 'ENOENT' || error?.message === 'file not found'
            ? 'No readable roadmap records. Check the configured source file.'
            : 'Roadmap unavailable. Check the registered workspace and refresh.';
      issues.push({ workspace: id, reason: item.unavailableReason });
    }
    return item;
  });
  // Resolve links before filtering any parent. A repeated workspace is counted once.
  for (const { id, member } of nodes) {
    const item = byId.get(id);
    if (!member || item.unavailable) continue;
    const keep = new Set(member.integrationItems ?? []),
      rows = new Map(item.rows.map((r) => [r.id, r]));
    // Keep missing integrations reserved. A child with a matching short code cannot take their place.
    item.integrationItems = [...keep];
    for (const code of keep)
      if (!rows.has(code) && !item.references.some(r => r.id === code)) issues.push({ workspace: id, code, reason: 'Integration item missing' });
    for (const child of member.workspaces) {
      const target = byId.get(child.id);
      const sources = target ? [...target.rows, ...target.references] : [];
      for (const code of child.links ?? []) {
        const ref = namedBy([...rows.values()].filter((r) => !keep.has(r.id)), code);
        const candidate = namedBy(sources, code);
        // A parent's old copy can omit the project. Its owner must confirm any explicit qualifier.
        const project = candidate?.project ?? (candidate?.id.includes(':') ? candidate.id.split(':')[0] : child.id);
        const row = !code.includes(':') || code.startsWith(project + ':') ? candidate : undefined;
        const ambiguous = !candidate && sameShort(sources, code).length > 1;
        const targetId = row?.id ?? (target?.unavailable && code.startsWith(child.id + ':') ? code.slice(child.id.length + 1) : code);
        const resolved =
          row &&
          !row.uncertain &&
          (!target.children.length || nodes.find((n) => n.id === child.id).member.integrationItems?.includes(row.id));
        const drift = !!(ref && resolved && row.status !== ref.status);
        item.links.push({
          workspace: child.id,
          code,
          // The names it has in its own roadmap and in this one, when the link writes it another way.
          ...(targetId !== code && { id: targetId }),
          ...(ambiguous && { ambiguous }),
          ...(ref && ref.id !== code && { copy: ref.id }),
          status: resolved ? row.status : null,
          drift,
          recorded: ref?.status,
        });
        if (!resolved || drift)
          issues.push({ workspace: id, code, reason: drift ? 'Child status changed' : 'Child link unresolved',
            ...(drift && { recorded: ref.status, owner: child.id, status: row.status }) });
        if (ref) rows.delete(ref.id);
      }
    }
    item.rows = [...rows.values()].filter((r) => keep.has(r.id));
    item.unclassified = [...rows.values()].filter(row => !keep.has(row.id));
    for (const code of rows.keys())
      if (!keep.has(code))
        issues.push({ workspace: id, code, reason: 'Classify as an integration item or a child link' });
  }
  for (const item of workspaces) {
    const seen = new Set(),
      stack = new Set(),
      stats = { total: 0, done: 0, blocked: 0, uncertain: 0, unavailable: 0 };
    function count(id) {
      if (stack.has(id)) {
        if (id === item.id) issues.push({ workspace: id, reason: 'Circular membership' });
        return;
      }
      if (seen.has(id)) return;
      seen.add(id);
      stack.add(id);
      const w = byId.get(id);
      if (w.unavailable) stats.unavailable++;
      for (const row of w.rows) {
        stats.total++;
        if (row.uncertain) stats.uncertain++;
        else if (completed(row)) stats.done++;
        else if (row.status === 'BLOCKED') stats.blocked++;
      }
      for (const child of w.children) count(child);
      stack.delete(id);
    }
    count(item.id);
    item.rollup = stats;
  }
  // A parent's own revision does not cover its membership file or a child's records.
  // Keep observation times out so an identical refresh preserves the private plan.
  const basis = nodes.map(({ id, root, member }) => [id, root ?? null, member ?? null, byId.get(id).revision ?? null]);
  const revision = createHash('sha256').update(JSON.stringify(basis)).digest('hex');
  return { root: nodes[0].id, revision, workspaces, issues, ...(review && { initiative: review.finish(workspaces) }) };
}
