// A batch is one writing project and one journal entry. Only bulk edits support bulk undo.
// A merge is a dedicated proposal. Its preview includes every redirected record.
import { checkFiling, filingReceipt, planFiling, priorFiling, validateFiling, whileCurrent } from './roadmap-proposal.js';
import { consolidate } from './roadmap-consolidate.js';
import { groupSelection } from './roadmap-group-selection.js';
import { realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { bytes, hash, journal, locked, persist, settleEnrollment } from './roadmap-journal.js';
import { roadmapGit, checkpoint } from './roadmap-git.js';
import { capture, readPortfolio } from './roadmap-reader/snapshot.js';
import { openForPlanning } from './roadmap-reader/commitment.js';
import { checkChange } from './roadmap-model.js';

const validCode = (value) => typeof value === 'string' && /^[A-Z][A-Z0-9-]{0,158}[A-Z0-9]$/.test(value);
const view = ({
  description,
  priority,
  commitment,
  status,
  parent,
  class: workClass,
  links,
  supersededBy,
  repositories,
  build_requirements,
}) => ({
  title: description,
  priority: priority ?? null,
  commitment: commitment ?? 'backlog',
  status,
  parent: parent ?? null,
  class: workClass ?? null,
  supersededBy,
  links,
  repositories,
  build_requirements,
});

function validate(command, fields) {
  const { workspace, project, request, reason, operation, revision, values, codes, undo } = command;
  const editing = operation === 'bulk-edit';
  fields(command, [
    'workspace',
    'project',
    'request',
    'reason',
    'operation',
    ...(editing ? ['revision', 'values', 'codes', 'groups'] : ['undo']),
  ]);
  if (
    typeof workspace !== 'string' ||
    typeof project !== 'string' ||
    typeof request !== 'string' ||
    !/^[a-zA-Z0-9._-]{1,128}$/.test(request) ||
    typeof reason !== 'string' ||
    !reason.trim() ||
    reason.length > 800
  )
    throw Error('Invalid bulk command');
  if (!editing) {
    if (typeof undo !== 'string' || !undo) throw Error('Missing bulk receipt');
    return;
  }
  fields(values, ['priority', 'class', 'parent', 'commitment', 'status', 'consolidateInto']);
  if (command.groups !== undefined) {
    if (
      codes !== undefined ||
      !Array.isArray(command.groups) ||
      !command.groups.length ||
      !command.groups.every((g) => typeof g === 'string' && g) ||
      typeof revision !== 'string' ||
      Object.keys(values).length !== 1 ||
      values.commitment !== 'active'
    )
      throw Error('Invalid group promotion');
    return;
  }
  if (values.consolidateInto !== undefined && (Object.keys(values).length !== 1 || !validCode(values.consolidateInto)))
    throw Error('Merge requires a separate preview');
  if (
    !Object.keys(values).length ||
    typeof revision !== 'string' ||
    !revision ||
    !Array.isArray(codes) ||
    !codes.length ||
    codes.length > 100 ||
    new Set(codes).size !== codes.length ||
    !codes.every(validCode)
  )
    throw Error('Select 1–100 distinct backlog items');
  if (
    (values.status !== undefined && values.status !== 'PARKED') ||
    (values.commitment !== undefined && values.commitment !== 'active') ||
    (values.status && values.commitment) ||
    (values.parent !== undefined && values.parent !== null && !validCode(values.parent)) ||
    (values.class !== undefined && !['fix', 'code', 'plan/doc', 'review', 'merge'].includes(values.class))
  )
    throw Error('Invalid bulk action');
}

function planBatch(root, command, log, access, destination, catalog) {
  const { workspace, project, undo, values } = command;
  const prior = log.events.find(
    (e) => e.workspace === workspace && e.request === undo && e.project === project && e.operation === 'bulk-edit',
  );
  if (undo && !prior) throw Error('Unknown bulk edit');
  const originals = new Map(prior?.changes.map((c) => [c.code, c]));
  const rows = catalog.plans.find((p) => p.project === project).items;
  const byCode = new Map(rows.map((r) => [r.code, r]));
  const changes = [],
    skipped = [];
  const merge = values?.consolidateInto
    ? consolidate(catalog, project, byCode, command.codes, values.consolidateInto)
    : null;
  for (const code of merge?.keys() ?? command.codes ?? originals.keys()) {
    access.assertOwned(code);
    const file = destination(root, { project, code }, access, catalog);
    const row = byCode.get(code),
      before = bytes(file);
    if (!row || !before || hash(row) !== hash(JSON.parse(before))) throw Error('Record missing or changed: ' + code);
    let after;
    if (prior) {
      const original = originals.get(code);
      const touched = log.events
        .slice(prior.sequence)
        .some((e) => e.project === project && (e.code === code || e.changes?.some((c) => c.code === code)));
      if (touched || before !== original.after) throw Error('Cannot undo changed record: ' + code);
      after = original.before;
      byCode.set(code, JSON.parse(after));
    } else if (merge) {
      byCode.set(code, merge.get(code));
      after = JSON.stringify(merge.get(code), null, 2) + '\n';
    } else {
      if (!openForPlanning(row) || row.commitment === 'active') throw Error('Outside the backlog: ' + code);
      if (values.parent !== undefined && row.level !== 'feature')
        throw Error('Only features can be assigned to initiatives: ' + code);
      if (values.status && row.status !== 'PLANNED') throw Error('Only unstarted work can be parked: ' + code);
      const next = { ...row, ...values };
      if (next.parent === null) delete next.parent;
      if (hash(view(next)) === hash(view(row))) {
        skipped.push(code);
        continue;
      }
      byCode.set(code, next);
      after = JSON.stringify(next, null, 2) + '\n';
    }
    if (Buffer.byteLength(after) > 1024 * 1024) throw Error('Record too large: ' + code);
    changes.push({ code, before, after, path: relative(root, file) });
  }
  if (!changes.length) throw Error('All selected items already have these values.');
  const plans = catalog.plans.map((p) => (p.project === project ? { ...p, items: [...byCode.values()] } : p));
  checkChange(workspace, catalog.config, catalog.plans, plans);
  return { changes, skipped };
}

// Validate the host binding before reading, reviewing or replaying a batch.
export function bulkService(root, mode, input, { fields, scope, destination }) {
  root = realpathSync(root);
  const { digest, ...command } = input;
  if (!['preview', 'apply'].includes(mode) || (mode === 'preview' && digest !== undefined))
    throw Error('Invalid action');
  const filing = command.operation === 'file-proposal';
  if (filing) validateFiling(command, fields);
  else validate(command, fields);
  const access = scope(root, command);
  const fingerprint = hash([access.policy, command]);
  const retryFingerprint = hash([access.retryPolicy, command]);
  const context = { root, command, mode, digest, access, destination, filing, fingerprint, retryFingerprint };
  if (mode === 'preview') return runBatch(context, journal(root));
  return locked(root, log => {
    const approval = filing ? { fingerprint, digest } : undefined;
    return runBatch(context, log.pending ? settleEnrollment(root, log, readPortfolio(root), approval) : log);
  });
}

// A retry is a lookup first. Never re-derive a completed write from a newer draft.
function runBatch(context, log) {
  if (log.pending) throw Error('Pending request requires exact retry');
  const { root, command, mode, digest, fingerprint, retryFingerprint, filing } = context;
  const existing = log.events.find(e => e.request === command.request);
  if (existing) {
    if ((existing.fingerprint !== fingerprint && existing.retryFingerprint !== retryFingerprint) ||
      (mode === 'apply' && existing.digest !== digest)) throw Error('Request conflict');
    if (mode === 'apply') roadmapGit(root, log, command.request);
    else if (filing) roadmapGit(root, log);
    return result(existing, log.events);
  }
  const filed = filing && priorFiling(log, command);
  if (filed) {
    if (mode === 'apply') throw Error('Request conflict. This project already has a filing receipt.');
    roadmapGit(root, log);
    return result(filed, log.events);
  }
  const plan = prepareBatch(context, log);
  const preview = previewBatch(plan);
  if (filing) checkFiling(preview);
  if (mode === 'preview') return preview;
  if (digest !== plan.body.digest) throw Error('Preview changed. Review again.');
  return commitBatch(context, log, plan.body);
}

// Use the ordinary group and undo checks for grooming. A filing has its own
// source proof because a previously authorized project can now be present.
function prepareBatch(context, log) {
  const { root, command, access, destination, filing, fingerprint, retryFingerprint } = context;
  const { workspace, project, request, operation, reason, undo } = command;
  const snapshot = !filing && !undo && capture(root).data;
  if (snapshot && snapshot.revision !== command.revision) throw Error('Plan revision changed. Reload and review again.');
  const catalog = readPortfolio(root);
  const previous = log.events.at(-1)?.checksum ?? null;
  let proposal = command;
  if (command.groups) {
    const rows = groupSelection(snapshot, command);
    if (new Set(rows.map(r => r.parent)).size !== new Set(command.groups).size || rows.some(r => !validCode(r.code)))
      throw Error('Group no longer available. Reload and review again.');
    proposal = { ...command, codes: rows.map(r => r.code) };
  }
  const { changes, skipped, source, pending, outputs } = filing
    ? planFiling(root, command, log, access, destination, catalog)
    : planBatch(root, proposal, log, access, destination, catalog);
  const facts = [fingerprint, previous, catalog.config, catalog.plans, catalog.features, changes];
  const body = {
    workspace, project, request, reason, operation, undo, changes,
    ...(filing && { source }),
    actor: access.actor,
    ...(access.membershipDigest && { membershipDigest: access.membershipDigest }),
    fingerprint, retryFingerprint,
    digest: hash(filing ? [...facts, source] : facts),
    previous, sequence: log.events.length + 1, ts: new Date().toISOString(),
  };
  if (Buffer.byteLength(JSON.stringify(body)) + 100 > 2 * 1024 * 1024)
    throw Error('Select fewer records to fit the roadmap journal.');
  return { body, skipped, pending, outputs };
}

// Keep private proposal text out of the journal. Show the checks to the reviewer.
function previewBatch({ body, skipped, pending, outputs }) {
  const { workspace, project, request, operation, reason, digest, source } = body;
  return {
    workspace, project, request, operation, reason, digest, skipped,
    ...(source && { pending, proposal: source.proposal, revision: source.revision, target: source.target, outputs }),
    changes: body.changes.map(({ code, before, after }) => {
      const record = JSON.parse(after);
      return { code, before: before === null ? null : view(JSON.parse(before)), after: view(record),
        ...(source && record.planningFactors && { planningFactors: record.planningFactors }) };
    }),
  };
}

// Recheck the same destinations, install the reviewed images and record one receipt.
function commitBatch({ root, access, destination, command, filing }, log, body) {
  const { workspace, project, changes } = body;
  const store = roadmapGit(root, log);
  if (store && (store.records !== access.records || store.enrollment.workspace !== workspace || store.enrollment.project !== project))
    throw Error('Roadmap Git baseline changed');
  const commit = () => {
    access.verifyMembership();
    return persist(root, null, log, body, () => {
      const snapshot = readPortfolio(root);
      for (const change of changes)
        if (destination(root, { project, code: change.code }, access, snapshot) !== join(root, change.path))
          throw Error('Destination changed');
    });
  };
  const event = filing ? whileCurrent(root, command, commit) : commit();
  if (store) checkpoint(store, event);
  return result(event, filing ? [...log.events, event] : null);
}

function result(event, events) {
  if (event.operation === 'file-proposal') return filingReceipt(event, events);
  const { workspace, project, request, operation, sequence, changes, ts, checksum } = event;
  const receipt = { workspace, project, request, operation, sequence, ts, checksum, count: changes.length };
  return { committed: true, receipt };
}
