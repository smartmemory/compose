// Only an explicitly scoped document from the named, completed approval
// describes applicability. The latest file and ranked recall never substitute.
import { createHash } from 'node:crypto';
import YAML from 'yaml';
import { instant } from '../lib/decision-context.js';
import { gateVersion } from './gate-change.js';

const name = s => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(s);
const names = list => Array.isArray(list) && list.length <= 100 && list.every(name) && new Set(list).size === list.length;
const fields = new Set(['id', 'workspace', 'title', 'project', 'repositories', 'except', 'topic', 'work', 'effective', 'until', 'replaces']);
const uncertain = (problem, affected) => ({ problem, affected });

function readReviewedHeader(text) {
  const match = /^---\r?\n([\s\S]{1,16384}?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return null;
  const item = YAML.parse(match[1], { schema: 'core', maxAliasCount: 0 })?.compose_decision;
  return { item, reason: text.slice(match[0].length).trim() };
}

function reviewedScope({ item, reason }, record, workspace) {
  if (!item || Object.keys(item).some(k => !fields.has(k))) return null;
  if (item.id !== record.id || item.workspace !== workspace || item.title !== record.title ||
      !name(item.topic) || !name(item.project) || !names(item.repositories) || !item.repositories.length ||
      !names(item.except ?? []) || !names(item.work ?? [])) return null;
  const except = item.except ?? [];
  if (except.length >= item.repositories.length || except.some(repo => !item.repositories.includes(repo))) return null;
  if (item.replaces !== undefined && (!name(item.replaces) || item.id === item.replaces)) return null;
  return reason ? { ...item, work: item.work ?? [], except, reason } : null;
}

function endOfScope(item, record, start) {
  const ends = [];
  if (item.until !== undefined) ends.push(instant(item.until));
  if (record.data?.expires != null) ends.push(instant(record.data.expires));
  const steps = record.transitions;
  if (!Array.isArray(steps) || steps[0]?.to !== 'open' || steps.at(-1)?.to !== record.state || steps.length > 2) return undefined;
  if (ends.some(end => end == null || end <= start)) return undefined;
  if (record.state !== 'open') {
    const end = instant(steps.at(-1)?.at);
    if (end == null || (end <= start && record.state !== 'void')) return undefined;
    ends.push(end);
  }
  return ends.length ? Math.min(...ends) : null;
}

export function decisionProof(record, { workspace, store, root }) {
  const gateId = record.keys?.review_gate;
  if (!gateId) return { unverified: true };
  const gate = store.getGateById(gateId);
  if (!gate) return uncertain('The referenced approval is unavailable.');
  if (gate.status === 'pending') return { draft: true };
  if (gate.status !== 'resolved') return { unverified: true };
  const matching = gate.stepId === 'decision_scope' && !!gate.reviewedVersion &&
    gate.reviewedVersion === record.keys.review_version;
  // A refusal never established a rule. Only the exact version may carry
  // that outcome on the decision row. The gate retains its own history.
  if (gate.outcome === 'kill' || gate.outcome === 'revise') {
    return matching ? { unverified: true, outcome: gate.outcome }
      : { unverified: true, notice: 'The review belongs to another version or step.' };
  }
  if (gate.outcome !== 'approve' || gate.stepId !== 'decision_scope') {
    return uncertain('A decision approval could not be verified.');
  }
  const hash = gate.artifactVersions?.answered;
  const saved = hash && gateVersion(store, gate, root, hash, true);
  if (!saved || createHash('sha256').update(saved.text).digest('hex') !== hash) {
    return uncertain('The approved document version is unavailable.');
  }
  let header;
  try { header = readReviewedHeader(saved.text); } catch { /* unreadable front matter */ }
  // Only a bound, approved copy can narrow an evidence warning. A partial
  // header can never supply a decision, a reason or a replacement.
  const raw = header?.item;
  const affected = raw?.workspace === workspace && name(raw.project) && name(raw.topic)
    ? { project: raw.project, topic: raw.topic } : undefined;
  if (!matching) return uncertain('The approval does not match the saved decision version.', affected);
  const item = header && reviewedScope(header, record, workspace);
  if (!item) return uncertain('The reviewed project, scope or decision identity could not be verified.', affected);
  const approved = instant(gate.resolvedAt);
  const start = item.effective === 'approval' ? approved : instant(item.effective);
  const end = endOfScope(item, record, start);
  if (approved == null || start == null || start < approved || end === undefined) {
    return uncertain('The dates or transitions conflict with the approval.', affected);
  }
  return { entry: { ...item, start, end, neverEffective: end != null && end <= start, gateId, version: gate.reviewedVersion, approvedAt: gate.resolvedAt,
    file: saved.file, document: hash } };
}
