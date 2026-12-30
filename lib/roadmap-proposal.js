// A proposal contributes one reviewed, journaled batch per writing project.
// Only the registered portfolio of this workspace can receive a change.

// === 1. IMPORTS ===
import { createHash } from 'node:crypto';
import { relative } from 'node:path';
import { readFileSync } from 'node:fs';
import { compileInternal } from './work-contracts.js';
import { readProposal } from './planning-proposals.js';
import { filingDelta, filingOwners, projectDelta } from './proposal-delta.js';
import { bytes, hash } from './roadmap-journal.js';
import { composedRoadmaps } from './roadmap-reader/composition.js';
import { membershipOf } from './roadmap-reader/membership.js';
import { recordsDataDir, withRecordsReadLock } from './records.js';

// === 2. PUBLIC API ===
export const checkFiling = compileInternal(JSON.parse(readFileSync(
  new URL('../docs/features/COMP-V21-PROPOSAL/filing-contract.json', import.meta.url), 'utf8')));
// Reject a supplied actor, file contents, extra authority or a free-form destination.
export function validateFiling(command, fields) {
  fields(command, ['operation', 'workspace', 'project', 'code', 'request', 'reason', 'revision', 'values']);
  fields(command.values, ['proposal']);
  try { checkFiling(command); }
  catch { throw Error('Invalid proposal filing command'); }
}

// Return a historical receipt on reopening, even after subsequent saves. A new
// request cannot use an old digest to approve the same project twice.
export function priorFiling(log, command) {
  return log.events.find(event => matches(event, command) && event.project === command.project);
}

// Derive the same immutable delta for preview and application.
export function planFiling(root, command, log, access, destination, catalog) {
  const { workspace, project, revision, values } = command;
  const saved = current(root, command);
  if (!catalog || membershipOf(root)) throw Error('File in the owning project with its own writable portfolio.');
  // 1. Reconstruct the verified state before our own preceding project writes.
  const prior = log.events.filter(event => matches(event, command));
  const { plans, anchor } = filingOrigin(root, workspace, catalog, prior, saved, log);
  const filed = new Set(prior.map(event => event.project));
  // 2. Validate the full graph, then only the additions authorized by this project.
  const all = filingDelta(workspace, catalog.config, plans, saved);
  const owners = filingOwners(workspace, all);
  const projects = owners.map(row => row.project);
  const selected = projectDelta(workspace, catalog, all, owners, project, filed);
  const changes = selected.map(row => images(root, command, row, access, destination, catalog));
  // 3. A receipt names the frozen proposal and checks. It cannot start or accept work.
  const outputs = saved.content.outputs.filter(output => output.consumer.project === project);
  const source = { kind: 'proposal', proposal: values.proposal, revision, target: saved.content.target,
    source: saved.source, projects, owners, outputDigest: hash(outputs), anchor };
  return { changes, source, outputs, pending: projects.filter(id => !filed.has(id)), skipped: [] };
}

// Keep another editor from advancing or setting aside the proposal during installation.
export function whileCurrent(root, command, commit) {
  return withRecordsReadLock(recordsDataDir({ root }), () => {
    current(root, command);
    return commit();
  });
}

// A filing is complete only when every project that had changes has its own receipt.
export function filingReceipt(event, events) {
  const { workspace, project, request, operation, sequence, changes, ts, checksum } = event;
  const receipt = { workspace, project, request, operation, sequence, ts, checksum, count: changes.length, codes: changes.map(row => row.code) };
  const { proposal, revision, target, projects } = event.source;
  const done = new Set(events.filter(row => row.operation === 'file-proposal' && row.workspace === event.workspace
    && row.source?.proposal === proposal && row.source?.revision === revision).map(row => row.project));
  return checkFiling({ committed: true, receipt: { ...receipt, proposal, revision, target }, pending: projects.filter(id => !done.has(id)) });
}

// === 3. INTERNAL HELPERS ===
// Request identity and saved proposal identity are checked separately.
function matches(event, command) {
  return event.operation === 'file-proposal' && event.workspace === command.workspace
    && event.source?.proposal === command.values.proposal && event.source?.revision === command.revision
    && event.source.target.work === command.code;
}

// Read a verified proposal head. Never substitute the newest revision for the reviewed one.
function current(root, command) {
  const saved = readProposal(root, command.values.proposal, {});
  if (saved.aside || saved.current !== command.revision || saved.selected.content.target.work !== command.code)
    throw Error('The proposal or its target changed. Review the latest saved revision.');
  return saved.selected;
}

// The first approval requires the exact original graph. Later ones may see
// only this proposal's recorded writes. A different checkout or edit stops filing.
export function filingOrigin(root, workspace, catalog, prior, saved, log) {
  if (!prior.length) {
    const family = composedRoadmaps([{ id: workspace, root }]);
    if (family.workspaces[0].unavailable || family.revision !== saved.source)
      throw Error('The roadmap changed. Refresh the proposal and review it again.');
  }
  const docs = new Map([...catalog.locations].map(([id, loc]) => [id, loc.files]));
  const plans = catalog.plans.map(plan => {
    const event = prior.find(entry => entry.project === plan.project);
    if (!event) return plan;
    const rows = new Map(plan.items.map(row => [row.code, row]));
    for (const { code, before, after } of event.changes) {
      const id = plan.project + ':' + code;
      const files = docs.get(id);
      if (!files || files['feature.json'] !== digest(after))
        throw Error('Previously filed work changed: ' + id + '. ' + remainingSteps);
      if (before === null) { docs.delete(id); rows.delete(code); }
      else {
        docs.set(id, { ...files, 'feature.json': digest(before) });
        rows.set(code, JSON.parse(before));
      }
    }
    return { ...plan, items: [...rows.values()] };
  });
  const previous = prior.length ? prior[0].previous : log.events.at(-1)?.checksum ?? null;
  const anchor = hash([root, workspace, catalog.config, Object.fromEntries(docs), previous]);
  if (prior.length && (prior[0].source.anchor !== anchor || prior[0].sequence + prior.length - 1 !== log.events.length))
    throw Error('The roadmap changed after partial filing. ' + remainingSteps);
  return { plans, anchor };
}

const remainingSteps = 'Keep the receipts. Continue with remaining work to draft a new revision. Leave filed work out of new features and keep it as a prerequisite where needed.';

const digest = text => createHash('sha256').update(text).digest('hex');

// Use exactly the same policy and file binding as single-item and other bulk changes.
function images(root, command, row, access, destination, catalog) {
  const code = row.id.work;
  if (!/^[A-Z][A-Z0-9-]{0,158}[A-Z0-9]$/.test(code)) throw Error('Unsupported record code: ' + code);
  access.assertOwned(code);
  const file = destination(root, { project: command.project, code }, access, catalog);
  const before = bytes(file);
  if (hash(JSON.parse(before)) !== hash(row.before)) throw Error('Record changed: ' + code);
  const after = JSON.stringify(row.after, null, 2) + '\n';
  if (Buffer.byteLength(after) > 1024 * 1024) throw Error('Record too large: ' + code);
  return { code, before, after, path: relative(root, file) };
}
