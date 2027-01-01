// T03. Browser-safe projection of the receipt verified by release-record.js.
export const RELEASE_ITEMS = 'compose/release-items/1';

const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const commit = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const named = value => typeof value === 'string' && value.length > 0 && value === value.trim();
const valid = row => named(row?.feature) && named(row.repository) && named(row.work) &&
  Number.isSafeInteger(row.workVersion) && row.workVersion > 0 &&
  commit(row.reviewed) && commit(row.landed) && digest(row.revision) && (row.parts === undefined || counted(row.parts));
const counted = parts => Number.isSafeInteger(parts?.verified) && Number.isSafeInteger(parts?.total) &&
  parts.verified > 0 && parts.verified <= parts.total;

/** One repository of a work is a part of it. A list saved before parts were counted says so instead of reading as whole. */
export const partsWords = parts => parts
  ? `${parts.verified} of ${parts.total} ${parts.total === 1 ? 'part' : 'parts'} verified`
  : 'parts of the whole work unknown';

const APPROVALS = { withdrawn: 'Approval withdrawn since this package was recorded', unknown: 'Approval cannot be checked now' };
/** What to say beside a proved change whose approval no longer stands. Nothing for a standing one. */
export const approvalWords = state => APPROVALS[state] ?? null;

/** The approvals of a reading: absent in an older one, otherwise each entry complete. */
export const wellFormedApprovals = value => value === undefined || (Array.isArray(value) && value.every(row =>
  named(row?.work) && Number.isSafeInteger(row.workVersion) && ['standing', 'withdrawn', 'unknown'].includes(row.state)));

// The flag belongs to the current reading, never to the saved item.
function flagged(item, approvals) {
  const state = approvals?.find(row => row.work === item.work && row.workVersion === item.workVersion)?.state;
  return approvalWords(state) ? { ...item, approval: state } : item;
}

/** The saved lists that belong to this workspace and this exact archive, oldest first, each with its receipt. */
function listsOf(version, workspace) {
  if (!named(workspace) || version?.uncommitted !== false || !named(version.version) ||
      !commit(version.commit) || !digest(version.fingerprint) || !Array.isArray(version.steps)) return [];
  const entries = version.steps.find(step => step?.step === 'packed')?.entries;
  if (!Array.isArray(entries)) return [];
  return entries.filter(entry => {
    const receipt = entry?.receipt, proof = receipt?.itemization;
    return !(entry?.basis !== 'evidence' || entry.result !== 'passed' || entry.about !== 'package' ||
      proof?.schema !== RELEASE_ITEMS || proof.workspace !== workspace || !named(proof.project) ||
      !digest(receipt.checksum) || proof.checksum !== receipt.checksum ||
      !['fingerprint', 'commit', 'version'].every(key => receipt[key] === version[key] && proof[key] === version[key]) ||
      !Array.isArray(proof.items) || !proof.items.every(valid));
  }).map(entry => entry.receipt);
}

const wellFormedOthers = value => Number.isSafeInteger(value?.total) && Array.isArray(value.names) &&
  value.names.every(named) && value.names.length <= value.total;

/** The packed files that no change proved in this package covers: { total, names }. Null when that was never looked at. */
export function otherReleaseFiles(version, workspace) {
  const others = listsOf(version, workspace).at(-1)?.itemization.others;
  return wellFormedOthers(others) ? others : null;
}
export const otherFilesWords = ({ total }) => total
  ? `${total} other ${total === 1 ? 'file' : 'files'} in this package, not covered by a review listed here`
  : 'Every file in this package is covered by a review listed here';

/** Return only positive evidence from this workspace and this exact archive, never a version-label inference. */
export function verifiedReleaseItems(version, workspace) {
  const result = new Map();
  for (const receipt of listsOf(version, workspace)) {
    const proof = receipt.itemization;
    for (const { feature, revision, work, workVersion, repository, reviewed, landed, parts } of proof.items) {
      const item = { workspace, project: proof.project, feature, revision, work, workVersion, repository, reviewed, landed,
        checksum: receipt.checksum, fingerprint: version.fingerprint, commit: version.commit, version: version.version };
      // The same change saved with and without its count is one change, and the count is kept.
      const identity = JSON.stringify(item);
      result.set(identity, parts ? { ...item, parts } : result.get(identity) ?? item);
    }
  }
  return [...result.values()].map(item => flagged(item, version.approvals));
}
