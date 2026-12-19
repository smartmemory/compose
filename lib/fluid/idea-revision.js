// Shared by both provider writers. Read the actual record under the writer
// before changing links, creating a group or appending a comment.
import { KIND } from './provider.js';
import { hash } from '../roadmap-journal.js';
import { resolveGroupLocked } from './idea-capture.js';

export const ideaRevision = record => hash(record);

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
    const fields = killed ? { status: 'new', status_label: null, killed: null } : {
      status: 'killed', killed: { at: new Date().toISOString(), reason: change.reason || '(no reason given)' },
    };
    return { record: await provider._updateRecordLocked(handle, fields), alreadyKilled: false };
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
