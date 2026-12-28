// Shared by both provider writers. Read the actual record under the writer
// before changing links, creating a group or appending a comment.
import { KIND } from './provider.js';
import { hash } from '../roadmap-journal.js';
import { resolveGroupLocked } from './idea-capture.js';
import { isSetAside } from './record-shape.js';

export const ideaRevision = record => hash(record);

// Setting aside keeps the state to come back to. The end of the pause is added
// to the history by the shared record rules, in the same write.
function pauseFields(current, { action, reason }) {
  if (action === 'reopen') {
    if (!isSetAside(current)) return { refused: 'is not set aside, so there is nothing to reopen' };
    const from = current.set_aside?.from;
    const back = { status: from?.status ?? 'new', status_label: from?.status_label ?? null };
    return { fields: isSetAside(back) ? { status: back.status, status_label: null } : back };
  }
  if (current.status === 'deferred') return { record: current, alreadySetAside: true };
  if (current.status !== 'new' && current.status !== 'discussing')
    return { refused: `is ${current.status}, only an open idea can be set aside` };
  return { fields: {
    status: 'deferred', status_label: null,
    set_aside: {
      at: new Date().toISOString(), reason,
      from: { status: current.status, status_label: current.status_label },
    },
  } };
}

export const duplicateLink = record => record.links?.find(link => link.type === 'duplicate_of');

// One idea names one original, and an original is never itself a duplicate, so
// both sides can be shown without following a chain.
async function duplicateFields(provider, current, { action, of }) {
  const own = duplicateLink(current);
  const links = current.links.filter(link => link.type !== 'duplicate_of');
  if (action === 'not-duplicate')
    return own ? { fields: { links } } : { refused: 'is not recorded as a duplicate' };
  if (own?.target === of) return { record: current };
  if (own) return { refused: `is already recorded as a duplicate of ${own.target}. Undo that first` };
  if (of === current.handle) return { refused: 'cannot be a duplicate of itself' };
  const original = await provider.getRecord(of);
  if (original?.kind !== KIND.IDEA) return { refused: `cannot be a duplicate of ${of}, which is not a saved idea` };
  const further = duplicateLink(original);
  if (further) return { refused: `cannot be a duplicate of ${of}, which is itself a duplicate of ${further.target}` };
  const pointing = (await provider.listRecords({ kind: KIND.IDEA })).filter(i => duplicateLink(i)?.target === current.handle);
  if (pointing.length)
    return { refused: `already has duplicates (${pointing.map(i => i.handle).join(', ')}). Undo those first` };
  return { fields: { links: [...links, { type: 'duplicate_of', target: of }] } };
}

export async function reviseIdeaLocked(provider, handle, change) {
  const current = await provider.getRecord(handle);
  if (current?.kind !== KIND.IDEA) return { missing: true };
  const { comment, revision, patch, cluster, mapsTo } = change;
  if (comment) {
    const matches = current.discussion.filter(d => d.requestKey === comment.requestKey);
    if (!matches.length) {
      const record = await provider._appendDiscussionLocked(handle, comment);
      return { record, replayed: false };
    }
    if (matches.length !== 1 || matches[0].text !== comment.text || matches[0].author !== comment.author)
      return { conflict: true };
    return { record: current, replayed: true };
  }

  if (revision !== undefined && revision !== ideaRevision(current)) return { conflict: true };
  if (change.action === 'kill' || change.action === 'resurrect') {
    const killed = current.status === 'killed';
    if (change.action === 'resurrect' && !killed) return { inactive: true };
    if (change.action === 'kill' && killed) return { record: current, alreadyKilled: true };
    const fields = killed ? { status: change.promoted ? 'promoted' : 'new', status_label: null, killed: null } : {
      status: 'killed', killed: { at: new Date().toISOString(), reason: change.reason || '(no reason given)' },
    };
    return { record: await provider._updateRecordLocked(handle, fields), alreadyKilled: false };
  }
  if (change.action === 'set-aside' || change.action === 'reopen') {
    const result = pauseFields(current, change);
    if (!result.fields) return result;
    return { record: await provider._updateRecordLocked(handle, result.fields) };
  }
  if (change.action === 'duplicate' || change.action === 'not-duplicate') {
    const result = await duplicateFields(provider, current, change);
    if (!result.fields) return result;
    return { record: await provider._updateRecordLocked(handle, result.fields) };
  }
  const fields = { ...patch };
  let createdCluster = null;
  if (cluster !== undefined) {
    const result = await resolveGroupLocked(provider, cluster);
    fields.cluster = result.group?.handle ?? null;
    createdCluster = result.createdCluster;
  }
  if (mapsTo !== undefined) {
    fields.links = current.links.filter(link => link.type !== 'maps_to');
    if (mapsTo) fields.links.push({ type: 'maps_to', target: String(mapsTo) });
  }
  const record = Object.keys(fields).length ? await provider._updateRecordLocked(handle, fields) : current;
  return { record, createdCluster };
}
