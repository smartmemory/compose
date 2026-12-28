// The request identity travels with the original record. Matching mutable
// titles, cluster membership or the current description would lose retries
// after an edit. Both providers run this check inside their existing writer.
import { KIND, FluidAmbiguousMatch } from './provider.js';
import { hash } from '../roadmap-journal.js';

export function captureIntent(workspace, key, input, cluster) {
  const { title, body, source, tags, provenance: { author, uncertainty } } = input;
  return { workspace, key, digest: hash({ workspace, title, body, source, tags, cluster, author, uncertainty }) };
}

export async function captureLocked(provider, input, cluster) {
  const request = input.provenance.capture;
  const rows = await provider.listRecords();
  const matches = rows.filter(row => row.kind === KIND.IDEA &&
    row.provenance?.capture?.workspace === request.workspace && row.provenance.capture.key === request.key);
  if (matches.length) {
    if (matches.length !== 1 || matches[0].provenance.capture.digest !== request.digest)
      return { conflict: true };
    return { record: matches[0], replayed: true, createdCluster: null };
  }
  // Defer group creation until after the retry check. A changed retry must
  // not leave an empty group. Reuse the same handle-first resolution as edits.
  const { group, createdCluster } = await resolveGroupLocked(provider, cluster, rows);
  const record = await provider._createRecordLocked({ ...input, kind: KIND.IDEA, cluster: group?.handle ?? null });
  return { record, replayed: false, createdCluster };
}

export async function resolveGroupLocked(provider, cluster, rows) {
  let group = null;
  let createdCluster = null;
  if (cluster) {
    const groups = rows ? rows.filter(r => r.kind === KIND.CLUSTER) : await provider.listRecords({ kind: KIND.CLUSTER });
    group = groups.find(r => r.handle.toLowerCase() === cluster.toLowerCase());
    if (!group) {
      const named = groups.filter(r => r.title.toLowerCase() === cluster.toLowerCase());
      if (named.length > 1) throw new FluidAmbiguousMatch(KIND.CLUSTER, cluster, named.map(r => r.handle));
      group = named[0];
    }
    if (!group) {
      createdCluster = await provider._createRecordLocked({ kind: KIND.CLUSTER, title: cluster });
      group = createdCluster;
    }
  }
  return { group, createdCluster };
}
