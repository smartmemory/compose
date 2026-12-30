// A read-through view of this workspace's approvals and decision history.
// No ledger inference, job start or record mutation takes place on a read.
import { join } from 'node:path';
import { readRecordsStore } from '../lib/records.js';
import { contextAt, instant } from '../lib/decision-context.js';
import { gateVersion } from './gate-change.js';
import { decisionProof } from './decision-scope.js';
import { isLoopbackRequest } from './loopback-guard.js';
import { fromPhone } from './auth-middleware.js';

const text = v => typeof v === 'string' ? v : '';
const asTime = row => instant(row.at) ?? 0;
const issue = 'Project decisions could not be read. Check the records and retry.';

function historicalRow(r, proof) {
  const last = r.transitions?.at(-1);
  const { entry, draft, problem } = proof;
  const order = r.data?.id === r.id && r.data?.source === r.keys?.source && r.data?.text === r.text ? r.data : null;
  const recorded = order && instant(order.at) != null ? order.at : null;
  return {
    id: r.id, kind: 'decision', state: proof.outcome || r.state, title: text(r.title), reason: entry?.reason || text(r.text),
    at: entry?.approvedAt || recorded || r.created_at, filed: r.created_at, by: text(r.created_by), source: text(r.keys?.source),
    changed: r.transitions.length > 1 ? last?.at : null,
    change: text(last?.why), successor: text(last?.successor),
    verified: !!entry, draft, problem: problem || proof.notice, affected: proof.affected, scope: entry,
  };
}

function approvalRow(g, store, root, forPhone) {
  const hash = g.artifactVersions?.answered;
  // A history link follows the same device policy as the saved version it opens.
  const saved = hash && gateVersion(store, g, root, hash, forPhone);
  return { id: g.id, kind: 'approval', state: g.outcome || g.status, at: g.resolvedAt || g.createdAt,
    title: text(g.summary) || text(g.stepId) || g.id, reason: text(g.comment), by: text(g.resolvedBy),
    version: g.reviewedVersion, gateId: g.id, file: saved?.file, document: saved?.version };
}

// Do not drop one file's history if the other source fails. Never report a
// single winner if its possible replacement cannot be checked.
export function readDecisionContext({ store, workspace, root, forPhone = true }, query, now) {
  if (query.approval !== undefined || query.version !== undefined) {
    if (!text(query.approval).trim() || !text(query.version).trim() || query.record !== undefined) {
      return { error: 'Open one approval with its exact reviewed version.' };
    }
  }
  const at = query.at ? instant(query.at) : now;
  if (at == null || at > now) return { error: 'Choose a date and time no later than now.' };
  const sourceErrors = {};
  const entries = [], all = [], ids = new Set(), seenGates = new Set();
  const stale = store?.staleReason() ?? (!store ? 'Approvals could not be read.' : null);
  if (stale) sourceErrors.approvals = stale;
  try {
    const records = readRecordsStore(join(root, '.compose', 'data')).records;
    for (const r of records) {
      if (!r || typeof r.kind !== 'string') throw new Error(issue);
      if (r.kind !== 'decision') continue;
      if (!text(r.id) || ids.has(r.id) || !text(r.title) || !text(r.state) || !Array.isArray(r.transitions)) throw new Error(issue);
      ids.add(r.id);
      const proof = stale ? {} : decisionProof(r, { workspace, root, store });
      if (proof.entry) { entries.push(proof.entry); seenGates.add(proof.entry.gateId); }
      if (proof.problem && !proof.affected) sourceErrors.evidence = 'Some approval evidence is incomplete. Check the flagged records in History.';
      all.push(historicalRow(r, proof));
    }
  } catch { sourceErrors.records = issue; }
  if (store) for (const gate of store.getAllGates()) {
    if (gate.status !== 'pending' && !seenGates.has(gate.id)) all.push(approvalRow(gate, store, root, forPhone));
  }
  linkHistory(all, now);
  const { project, repo } = query;
  const scopes = new Map();
  for (const entry of entries) for (const name of entry.repositories) {
    const key = JSON.stringify([entry.project, name]);
    scopes.set(key, { project: entry.project, repo: name });
  }
  const effective = Object.keys(sourceErrors).length ? [] : applicable(entries, all, at, project, repo, sourceErrors);
  const history = pageHistory(all, query);
  return { workspace, at: new Date(at).toISOString(), asOf: new Date(now).toISOString(), sourceErrors,
    scopes: [...scopes.values()], states: [...new Set(all.map(r => r.state))], effective,
    unverified: all.filter(unverified).length,
    unscopedOpen: all.filter(r => unverified(r) && r.state === 'open').length, ...history };
}

// A damaged header can bound a warning, never grant an instruction. Compute
// this before History filters or pagination so a search cannot hide a conflict.
function applicable(entries, all, at, project, repo, sourceErrors) {
  const key = row => row.project + ' / ' + row.topic;
  const problems = new Set(all.filter(r => r.affected && (!project || r.affected.project === project))
    .map(r => key(r.affected)));
  if (problems.size) {
    const names = [...problems].slice(0, 3).join(', ') + (problems.size > 3 ? ' and ' + (problems.size - 3) + ' more' : '');
    sourceErrors.evidence = 'Uncertain decisions for ' + names + '. Check the flagged records in History.';
  }
  return contextAt(entries.filter(r => !r.neverEffective && !problems.has(key(r))), at, { project, repo });
}

const unverified = r => r.kind === 'decision' && !r.verified;

// In a migrated record a successor can also be a free-form source citation.
// Never make a broken link out of it, or turn it into a scope instruction.
function linkHistory(all, now) {
  const replaced = new Map();
  const decisions = new Map(all.filter(r => r.kind === 'decision').map(r => [r.id, r]));
  for (const row of decisions.values()) {
    if (row.successor) {
      const next = decisions.get(row.successor);
      if (next && next !== row) (next.earlierIds ??= []).push(row.id);
      else { row.reference = row.successor; delete row.successor; }
    }
    if (!row.scope || row.scope.neverEffective) continue;
    if (row.scope.start > now) {
      if (row.state === 'open') row.state = 'scheduled';
      continue;
    }
    const before = decisions.get(row.scope.replaces);
    if (!before?.scope || before.scope.topic !== row.scope.topic || before.scope.project !== row.scope.project) continue;
    if (before.scope.neverEffective || before.scope.start >= row.scope.start) continue;
    const shared = row.scope.repositories.filter(repo => !row.scope.except.includes(repo)
      && before.scope.repositories.includes(repo) && !before.scope.except.includes(repo));
    if (!shared.length) continue;
    (before.replacedBy ??= []).push({ id: row.id, title: row.title });
    if (!replaced.has(before)) replaced.set(before, new Set());
    for (const repo of shared) replaced.get(before).add(repo);
  }
  for (const [row, repos] of replaced) {
    if (row.state !== 'open') continue;
    row.state = repos.size === row.scope.repositories.length - row.scope.except.length ? 'replaced' : 'partly_replaced';
  }
}

function pageHistory(all, query) {
  const search = text(query.q).toLowerCase().trim().slice(0, 200);
  const cursor = Math.max(0, Number.parseInt(query.cursor, 10) || 0);
  const rows = all.filter(r => {
    // Only one historical row represents an approved decision. Once linked,
    // keep the original receipt pointing to that row and its saved document.
    if (query.approval) {
      const proof = r.kind === 'decision' ? r.scope : r;
      if (proof?.gateId !== query.approval || proof.version !== query.version) return false;
    }
    if (query.scope === 'unverified' && !unverified(r)) return false;
    if (query.record && (r.kind !== 'decision' || r.id !== query.record)) return false;
    if (query.project && (r.scope || r.affected)?.project !== query.project) return false;
    if (query.repo && !r.affected && !r.scope?.repositories.includes(query.repo)) return false;
    if (query.kind && r.kind !== query.kind) return false;
    if (query.state && r.state !== query.state) return false;
    if (!search) return true;
    const fields = [r.id, r.title, r.reason, r.by, r.change, r.successor, r.reference, r.source, r.earlierIds, r.scope?.topic, r.scope?.project,
      r.scope?.work, r.scope?.repositories, r.scope?.replaces, r.at, r.state];
    return fields.join(' ').toLowerCase().includes(search);
  }).sort((a, b) => asTime(b) - asTime(a) || a.id.localeCompare(b.id));
  const page = rows.slice(cursor, cursor + 50);
  return { rows: page, total: rows.length, nextCursor: cursor + 50 < rows.length ? String(cursor + 50) : null };
}

export function attachDecisionContext(app, { storeFor, now }) {
  app.get('/api/decisions/context', (req, res) => {
    res.set('cache-control', 'no-store');
    if (!isLoopbackRequest(req)) return res.status(403).json({ message: 'Host not allowed.' });
    const { id, root } = req.workspace ?? {};
    if (!id || !root || res.get('X-Compose-Workspace-Fallback') || (req.query.workspace && req.query.workspace !== id)) {
      return res.status(409).json({ message: 'Reopen the original project to review its decisions.' });
    }
    try {
      const context = { store: storeFor?.(root), workspace: id, root, forPhone: fromPhone(req) };
      const body = readDecisionContext(context, req.query, now());
      return body.error ? res.status(400).json({ message: body.error }) : res.json(body);
    } catch { return res.status(503).json({ message: issue }); }
  });
}
