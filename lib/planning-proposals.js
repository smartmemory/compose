// Append-only local proposals are a separate subject from single-idea drafts.
// The placement path cannot turn a proposal into roadmap work.
import { z } from 'zod';
import { DiscussionError } from './discussion.js';
import { proposalSeed } from './planning-draft.js';
import { compareProposals, proposalScope } from './proposal-scope.js';
import { appendRow, CHANGED, entriesOf, latest, openRow, parseWith, rowsOf, shape } from './research-record.js';
import { hash } from './roadmap-journal.js';

const KIND = 'proposal';
const { mark, text } = shape;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().regex(/^discussion:[a-f0-9-]{36}$/i);
const work = z.object({ workspace: text(128), project: text(160), work: text(200) }).strict();
const addition = work.extend({ work: z.string().trim().regex(/^[A-Z][A-Z0-9-]{0,158}[A-Z0-9]$/) });
const capacity = z.number().int().min(1).max(32);
const content = z.object({
  name: text(200), brief: text(4000), alternatives: z.array(text(2000)).max(8).default([]),
  target: work, workers: capacity, machine: capacity.nullable(),
  items: z.array(z.object({ id: addition, title: text(200), needs: z.array(work).max(50),
    remainingMinutes: z.number().int().min(0).max(5256000).nullish() }).strict()).max(50),
  outputs: z.array(z.object({ producer: work, consumer: work, name: text(200), check: text(2000) }).strict()).max(50),
}).strict();
const base = { request: mark, source: digest, content };
const review = z.object({ key: digest, disposition: z.enum(['accepted', 'rejected']), strength: z.enum(['hard', 'soft']), reason: text(1000) }).strict();
const command = z.union([
  z.object({ request: mark, id, of: digest, action: z.enum(['set-aside', 'reopen']) }).strict(),
  z.object({ ...base, fromDraft: z.object({ id, mark }).strict().optional() }).strict(),
  z.object({ ...base, id, of: digest, restoredFrom: digest.optional() }).strict(),
  z.object({ ...base, id, of: digest, review }).strict(),
]);
const selection = z.object({ revision: digest.optional(), against: digest.optional() }).strict().or(z.object({ request: mark }).strict());
const fail = (message = CHANGED, status = 409) => { throw new DiscussionError(status, message); };
const summary = ({ revision, content, at, by, source }) => ({ revision, name: content.name, target: content.target, at, by, source });

// Verify the stored facts before they become a new input. The records store
// stamps the time separately. Older proposals use the same revision digest.
function verified(id, entry) {
  if (!entry) return entry;
  const { at: _at, revision, ...facts } = entry;
  if ('id' in facts || hash({ id, ...facts }) !== revision) fail('Could not verify this saved proposal revision.');
  return entry;
}

export function proposalList(root, query) {
  const { draft } = parseWith(z.object({ draft: id.optional() }).strict(), {}, query);
  if (draft) return { seed: proposalSeed(root, draft) };
  // A bad revision is not an empty list. Never expose unverified content,
  // and never treat an unreadable store as one damaged proposal.
  const proposals = [], damaged = [];
  for (const row of rowsOf(root, KIND)) {
    try {
      const head = verified(row.id, latest(row, KIND));
      if (!head?.content || !head.at) fail('Could not verify this saved proposal.');
      proposals.push({ id: row.id, ...summary(head), saves: entriesOf(row).length, aside: row.state === 'done' });
    } catch (error) {
      if (!(error instanceof DiscussionError)) throw error;
      damaged.push(row.id);
    }
  }
  return { proposals: proposals.sort((a, b) => b.at.localeCompare(a.at)), ...(damaged.length && { damaged }) };
}

const find = (root, id) => rowsOf(root, KIND).find(row => row.id === id);
// Keep the original revision numbers. Never return unreadable text, silently
// replace an explicit selection or base a comparison on an unverified record.
function readableHistory(id, entries) {
  const history = [], damagedRevisions = [];
  entries.forEach((entry, index) => {
    try {
      if (!entry?.content) fail('Could not verify this saved proposal revision.');
      history.push({ number: index + 1, ...summary(verified(id, entry)) });
    } catch (error) {
      if (!(error instanceof DiscussionError)) throw error;
      damagedRevisions.push(index + 1);
    }
  });
  return { history, ...(damagedRevisions.length && { damagedRevisions }) };
}

export function readProposal(root, id, query) {
  const { revision, request, against } = parseWith(selection, {}, query);
  const row = find(root, id);
  const entries = entriesOf(row);
  const selected = request ? entries.find(row => row?.mark === request) : revision ? entries.find(row => row?.revision === revision) : entries.at(-1);
  const prior = against && entries.find(row => row?.revision === against);
  if (!selected || (against && !prior)) fail('This proposal revision is unavailable in this workspace.', 404);
  return { id, aside: row.state === 'done', current: verified(id, entries.at(-1)).revision, selected: verified(id, selected),
    ...readableHistory(id, entries),
    ...(prior && { comparison: { ...compareProposals(verified(id, prior), selected), content: prior.content } }) };
}

export async function saveProposal(root, body, by, readFamily) {
  const sent = parseWith(command, {}, body);
  const { request, source, content, of, restoredFrom } = sent;
  const id = sent.id ?? 'discussion:' + request;
  const requestDigest = hash(sent);
  const receipt = revision => ({ id, request, revision });
  // A lost response must stay recoverable even after an owner goes offline,
  // the source changes or a later revision has already been saved.
  const row = find(root, id);
  const replay = entriesOf(row).find(entry => entry.mark === request);
  if (replay) {
    if (verified(id, replay).requestDigest !== requestDigest) fail('That request already saved a different revision.');
    return receipt(replay.revision);
  }
  const head = verified(id, latest(row, KIND));
  if (sent.id && head?.revision !== of) fail();
  if (sent.action) {
    // A disposition preserves the last verified content and its historical
    // forecast. It cannot change any fields or accept a suggested link.
    const closing = sent.action === 'set-aside';
    const { at, by: author, revision: previous, ...snapshot } = head;
    const fields = { ...snapshot, action: sent.action, previous, mark: request, requestDigest, restoredFrom: null };
    const revision = hash({ id, by, ...fields });
    appendRow(root, KIND, id, { ...fields, revision }, { by, to: closing ? 'done' : 'open', why: closing ? 'Set aside from planning' : 'Reopened for planning', check(record) {
      if (record.state !== (closing ? 'open' : 'done') || verified(id, latest(record, KIND))?.revision !== of) fail();
    } });
    return receipt(revision);
  }
  if (row?.state === 'done') fail('This proposal was set aside. Reopen it before editing.');
  if (restoredFrom) {
    const saved = entriesOf(row).find(entry => entry.revision === restoredFrom);
    if (!verified(id, saved) || hash(saved.content) !== hash(content)) fail('Restore the exact words of a saved revision.');
  }
  const snapshot = proposalScope(await readFamily(), sent, head, by);
  if (sent.fromDraft && proposalSeed(root, sent.fromDraft.id).mark !== sent.fromDraft.mark) fail();
  const fields = { type: KIND, mark: request, previous: of ?? null, restoredFrom: restoredFrom ?? null,
    fromDraft: sent.fromDraft ?? head?.fromDraft ?? null, requestDigest, source, content, ...snapshot };
  const revision = hash({ id, by, ...fields });
  const entry = { ...fields, revision };
  if (!sent.id) openRow(root, KIND, { subject: request, keys: {}, title: content.name, entry, by });
  else appendRow(root, KIND, id, entry, { by, check(record) {
    if (record.state !== 'open' || verified(id, latest(record, KIND))?.revision !== of) fail();
  } });
  return receipt(revision);
}
