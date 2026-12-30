// Read the proposal's own numbered receipts. A missing or damaged history
// never prevents opening the draft, and it cannot authorize a new write.

// === 1. IMPORTS ===
import { realpathSync } from 'node:fs';
import { filingDelta, filingOwners } from './proposal-delta.js';
import { filingReceipt } from './roadmap-proposal.js';
import { writableProjects } from './roadmap-service.js';
import { journal, hash } from './roadmap-journal.js';
import { roadmapGit } from './roadmap-git.js';
import { readPortfolio } from './roadmap-reader/snapshot.js';
import { membershipOf } from './roadmap-reader/membership.js';

// === 2. PUBLIC API ===
export function proposalReceipts(root, workspace, record) {
  const { id, selected } = record;
  const { revision, content } = selected;
  const belongs = event => event?.operation === 'file-proposal' && event.workspace === workspace &&
    event.source?.proposal === id && event.source?.revision === revision;
  try {
    root = realpathSync(root);
    const log = journal(root);
    const filed = log.events.filter(belongs);
    const pending = belongs(log.pending) ? log.pending : null;
    const first = filed[0] ?? pending;
    const receipts = filed.map(event => filingReceipt(event, filed).receipt);
    const saved = { receipts };
    if (first) {
      // Only the owner's receipt can complete a stage. Never count a later
      // revision, a repeated request or an interrupted write as an approval.
      const { owners, projects } = first.source;
      const done = new Set(filed.map(row => row.project));
      if (done.size !== filed.length || hash(owners.map(row => row.project)) !== hash(projects) ||
          [...filed, ...(pending ? [pending] : [])].some(event =>
            !projects.includes(event.project) || hash(event.source.owners) !== hash(owners) ||
            event.source.source !== selected.source || hash(event.source.target) !== hash(content.target)))
        throw Error('Filing history changed');
      saved.projects = owners;
      saved.pending = projects.filter(project => !done.has(project));
    }
    if (log.pending) return { ...saved, hold: 'A roadmap change was interrupted. Check its receipt before continuing.',
      ...(pending && recovery(root, workspace, pending)) };
    if (filed.length) {
      try { saved.storage = roadmapGit(root, log) ? 'git' : 'local'; }
      catch {
        return { ...saved, storage: 'unconfirmed',
          hold: 'A local receipt exists. Check the roadmap Git checkpoint before continuing.',
          ...(filed.at(-1) === log.events.at(-1) && recovery(root, workspace, filed.at(-1))) };
      }
    }
    if (record.aside || revision !== record.current || saved.pending?.length === 0) return saved;
    return openProjects(root, workspace, selected, saved);
  } catch {
    return { hold: 'Could not verify filing history. Check the roadmap receipts before trying again.' };
  }
}

// === 3. INTERNAL HELPERS ===
// A status read never retries a request. Return the original envelope only
// for recovery of the matching intent. Apply rechecks the exact host policy.
function recovery(root, workspace, event) {
  try {
    const catalog = readPortfolio(root);
    if (catalog && !membershipOf(root) && writableProjects(root, { workspace, ...catalog }).includes(event.project))
      return { recovery: approvedRequest(event) };
  } catch { /* History stays readable without current permission to recover. */ }
  return {};
}

function approvedRequest({ workspace, project, request, reason, operation, digest, source }) {
  return { workspace, project, request, reason, operation, digest, code: source.target.work,
    revision: source.revision, values: { proposal: source.proposal } };
}

// First read shows the expected project order. The authoritative preview
// checks the current graph and host again before a person can confirm it.
function openProjects(root, workspace, selected, saved) {
  let catalog;
  try {
    if (membershipOf(root)) return { ...saved, hold: 'Open the owning workspace to file its work.' };
    if (saved.projects) return saved;
    catalog = readPortfolio(root);
  } catch { return { ...saved, hold: 'The project records are unavailable. Check the roadmap before filing.' }; }
  if (!catalog) return { ...saved, hold: 'Filing needs a workspace with a writable roadmap portfolio.' };
  try {
    const delta = filingDelta(workspace, catalog.config, catalog.plans, selected);
    const projects = filingOwners(workspace, delta);
    return { ...saved, projects, pending: projects.map(row => row.project) };
  } catch (error) {
    const known = /^(No new work|Projects need|Protect |Review the conflicting link|Open |This code already exists)/;
    return { ...saved, hold: known.test(error.message) ? error.message : 'Review the current target and dependencies before filing.' };
  }
}
