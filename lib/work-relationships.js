// Relationship decisions only. The caller authenticates, validates the schema, serializes
// decisions and persists private reviews and accepted events in separate stores.

// === 1. IMPORTS ===
import { fingerprint as digest } from './work-contracts.js';
import { isDeepStrictEqual as same } from 'node:util';
export { reviewObservations } from './work-relationships-observations.js';

// === 2. TYPES & CONSTANTS ===
const accepted = event => ['apply', 'reverse'].includes(event.command.change?.op)
  && event.receipt.outcome !== 'rejected';

// === 3. PUBLIC API ===
/**
 * command is a validated relationship command. events are one subject's events, oldest first.
 * Synchronous policy reads under the writer lock:
 *   readSource(source, context) resolves one scoped {locator, sha256, identity?}, refusing ambiguity.
 *   readCatalog(project) returns {revision, features: string[], localRevision, localFeatures: string[]}.
 *   allowTarget(edge, context) confirms a work or workflow target or a cross-project grant.
 *   readPreview(digest) returns the private {command, detail} artifact.
 *   authorizeRelationship(command, preview) checks the current grant for this exact change.
 * Returns {previewDigest, before, after, proposal, source, catalogs, unresolved} for storage.
 */
export function decideRelationship(command, events, policy) {
  const { context, change } = command;
  if (context.baseVersion !== (events.at(-1)?.receipt.version ?? 0)) throw new Error('stale work version');
  if (change.op === 'preview') return preview(command, events, policy);
  if (!['apply', 'reverse'].includes(change.op)) throw new Error('invalid relationship operation');

  // 1. Bind the private review to this actor, request and current subject version.
  const saved = policy.readPreview(change.previewDigest);
  if (saved?.command?.change?.op !== 'preview' || !same(scope(context), scope(saved.command.context))) {
    throw new Error('missing preview or scope mismatch');
  }
  if (policy.authorizeRelationship?.(command, saved) !== true) throw new Error('relationship authorization required');

  // 2. Recompute independently. Neither an edited artifact nor fresh data may change a reviewed decision.
  const fresh = preview(saved.command, events, policy);
  if (fresh.previewDigest !== change.previewDigest || !same(fresh, saved.detail)) throw new Error('preview digest drift');
  if (fresh.unresolved.length) throw new Error('unresolved relationships: ' + fresh.unresolved.join(', '));

  // 3. A reversal must compensate exactly one event, including both halves of each replacement.
  if (change.op === 'reverse') {
    const inverse = inverseRelationshipEdits(events, change.event);
    if (change.reason !== fresh.proposal.reason || !same(inverse, fresh.proposal.edits)) {
      throw new Error('review the exact inverse and reversal reason');
    }
  }
  return fresh;
}

/** Rebuild active links as [{value: edge, previousEvent: eventId}] including compensations. */
export function relationshipsOf(events) {
  let links = new Map();
  for (const event of events.filter(accepted)) {
    links = editLinks(links, event.detail.proposal.edits, event.receipt.event);
  }
  return [...links.values()];
}

/** Supply these edits, current source and reason in a normal preview before reversing eventId. */
export function inverseRelationshipEdits(events, eventId) {
  const history = events.filter(accepted);
  const index = history.findIndex(event => event.receipt.event === eventId);
  if (index < 0) throw new Error('unknown relationship event');
  const edits = history[index].detail.proposal.edits;
  const touched = new Set(edits.flatMap(keysOf));
  // A removed edge has no live version. Look for intervening edits even if it is absent again.
  for (const later of history.slice(index + 1)) {
    if (later.detail.proposal.edits.flatMap(keysOf).some(key => touched.has(key))) {
      throw new Error('affected relationship changed since original event');
    }
  }
  return edits.map(({ op, previous, value }) => {
    if (op === 'remove') return { op: 'add', value: previous };
    const old = { previous: value, previousEvent: eventId };
    return op === 'add' ? { op: 'remove', ...old } : { op: 'replace', ...old, value: previous };
  });
}

/**
 * Compare an applied controller result against fresh links(subject) and required
 * projections [{name, edges: edge[] | null}]. Null means no read-back yet.
 * Mirror failures only require projection repair, never a new canonical edit.
 */
export function verifyRelationshipReadBack({ receipt, detail }, links, projections = []) {
  if (receipt?.outcome !== 'applied' || !detail?.proposal) throw new Error('expected applied relationship receipt');
  const expected = detail.after.map(digest).sort();
  const matches = edges => same(expected, edges.map(digest).sort());
  const written = detail.proposal.edits.filter(edit => edit.value);
  const current = written.every(edit => links.some(link =>
    link.previousEvent === receipt.event && same(link.value, edit.value)));
  return {
    canonical: current && matches(links.map(link => link.value)) ? 'verified' : 'conflict',
    projections: projections.map(({ name, edges }) => ({
      name, status: edges == null ? 'pending' : matches(edges) ? 'verified' : 'conflict',
    })),
  };
}

// === 4. INTERNAL HELPERS ===
// The idempotency key is distinct for review and mutation.
function scope({ actor, request, subject, baseVersion }) {
  return { actor, request, subject, baseVersion };
}

// Re-read source and authority on each preview and on commit.
function preview(command, events, policy) {
  const { context, change: { proposal } } = command;
  const source = policy.readSource(proposal.source, context);
  if (!source || source.locator !== proposal.source.locator || source.sha256 !== proposal.source.sha256) {
    throw new Error('stale or ambiguous source');
  }
  const identity = source.identity;
  if (identity && (Array.isArray(identity) || identity.unresolvedReason ||
      ['workspace', 'project', 'work'].some(k => k in identity && identity[k] !== context.subject[k]) ||
      ('lane' in identity && (!identity.lane || !identity.attempt)))) {
    throw new Error('ambiguous source identity');
  }

  const current = relationshipsOf(events);
  const before = current.map(link => link.value);
  const links = new Map(current.map(link => [edgeKey(link.value), link]));
  const next = editLinks(links, proposal.edits, null, context.subject);
  const after = [...next.values()].map(link => link.value);
  const catalogs = validateTargets(proposal.edits, context, policy);
  const unresolved = [];
  if (after.some(edge => edge.kind === 'standalone') && after.some(edge => edge.kind === 'contributes')) {
    unresolved.push('standalone conflicts with a declared contribution');
  }
  const detail = { before, after, proposal, source, catalogs, unresolved };
  return { ...detail, previewDigest: digest({ command, detail }) };
}

// Verify every old value against the same pre-edit snapshot. Install new links only after all removals.
function editLinks(links, edits, previousEvent, subject) {
  const next = new Map(links);
  for (const edit of edits) {
    if (!edit.previous) continue;
    const key = edgeKey(edit.previous);
    const old = next.get(key);
    if (!old || old.previousEvent !== edit.previousEvent || !same(old.value, edit.previous)) {
      throw new Error('previous relationship changed: ' + nameOf(edit.previous, subject));
    }
    next.delete(key);
  }
  for (const { value } of edits) {
    if (!value) continue;
    const key = edgeKey(value);
    if (next.has(key)) throw new Error('duplicate relationship: ' + nameOf(value, subject) + ' is linked already');
    next.set(key, { value, previousEvent });
  }
  const changed = next.size !== links.size || [...next].some(([key, link]) => !same(links.get(key)?.value, link.value));
  if (!changed) throw new Error('no relationship change: ' + edits.map(({ previous, value }) => nameOf(value ?? previous, subject)).join(', ') + ' stays as it is');
  return next;
}

// Require current authority for new references. Historical links may be withdrawn after a move.
function validateTargets(edits, context, policy) {
  const catalogs = new Map();
  for (const { previous, value } of edits) {
    for (const edge of [previous, value]) {
      if (!edge || edge.kind === 'standalone') continue;
      const { target, kind } = edge;
      const foreign = target.project && target.project !== context.subject.project;
      if (target.workspace && target.workspace !== context.subject.workspace) throw new Error('cross-workspace target: a link of ' + context.subject.work + ' cannot leave the workspace ' + context.subject.workspace);
      if (same(target, context.subject)) throw new Error('self target: ' + target.work + ' cannot be linked to itself');
      if ((foreign || kind !== 'contributes') && policy.allowTarget?.(edge, context) !== true) {
        throw new Error('missing relationship target or permission: ' + nameOf(edge, context.subject));
      }
      if (kind !== 'contributes') continue;
      const { project, feature, catalogRevision } = target;
      if (!catalogs.has(project)) catalogs.set(project, policy.readCatalog(project));
      const catalog = catalogs.get(project);
      if (!catalog?.revision || !Array.isArray(catalog.features)) {
        throw new Error(`missing project authority: the features of ${project} cannot be read, so ${feature} cannot be checked`);
      }
      if (edge !== value) continue;
      if (catalog.revision !== catalogRevision) {
        throw new Error(`stale catalog revision: the features of ${project} changed since ${feature} was chosen, read them again`);
      }
      const found = catalog.features.filter(id => id === feature).length;
      if (!found) throw new Error(`missing feature ${feature}: the project ${project} has no such feature`);
      if (found > 1) throw new Error(`ambiguous feature ${feature}: the project ${project} has it ${found} times`);
    }
  }
  return [...catalogs].map(([project, catalog]) => catalogView(project, catalog));
}

// What a refusal is about. The target in another project stays unnamed: the caller may have no right to know that it exists.
function nameOf({ kind, target, reason }, subject) {
  if (kind === 'standalone') return 'standalone' + (reason ? ` (${reason})` : '');
  if (target.project && subject && target.project !== subject.project) return kind + ' link to another project';
  if (target.feature) return 'feature ' + target.feature;
  return kind + ' ' + (target.work ?? [target.workflow, target.step].filter(Boolean).join(' / '));
}

// Compare local drafts without treating their contents as authority.
function catalogView(project, { revision, features, localRevision, localFeatures }) {
  if (!localRevision || !Array.isArray(localFeatures)) throw new Error('missing local catalog of ' + project);
  const local = new Set(localFeatures);
  const main = new Set(features);
  return {
    project, revision, localRevision,
    digest: digest([[...features].sort(), [...localFeatures].sort()]),
    missingLocally: features.filter(id => !local.has(id)).sort(),
    onlyLocal: localFeatures.filter(id => !main.has(id)).sort(),
  };
}

// Logical identity survives catalog revision and standalone reason changes.
function edgeKey({ kind, target }) {
  if (kind === 'standalone') return kind;
  if (kind === 'contributes') return JSON.stringify([kind, target.project, target.feature]);
  return digest({ kind, target });
}

function keysOf({ previous, value }) {
  return [previous, value].filter(Boolean).map(edgeKey);
}
