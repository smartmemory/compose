/**
 * gateChange.js: the words and addresses for what an approval is about (server/gate-change.js;
 * contract docs/features/COMP-ROOM-REVIEW/gate-change-contract.json).
 */

// ---------------------------------------------------------------------------
// 1. Addresses: the page that shows one version, or one difference, again later
// ---------------------------------------------------------------------------

const PAGE = 'gate://';
const PARTS = { before: 'version before', after: 'version after', difference: 'what changed' };
const baseName = (file) => String(file ?? '').split(/[\\/]/).at(-1);

/** The window path of one part of a gate. The file name is there for a readable list of windows. */
export const gatePagePath = (change, part, version) =>
  `${PAGE}${[change.gateId, part, version, baseName(change.file)].map(encodeURIComponent).join('/')}`;

/** `{ gateId, part, version, name }`, or null for a path that is no gate page. */
export function readGatePage(path) {
  if (!path?.startsWith(PAGE)) return null;
  try {
    const [gateId, part, version, name] = path.slice(PAGE.length).split('/').map(decodeURIComponent);
    return gateId && PARTS[part] && /^[0-9a-f]{64}$/.test(version ?? '') ? { gateId, part, version, name: name || 'File' } : null;
  } catch { return null; } // a broken escape names nothing
}

export const gatePageName = (page) => `${page.name}, ${PARTS[page.part]}`;

const api = (gateId) => `/api/vision/gates/${encodeURIComponent(gateId)}`;
export const changeUrl = (gateId, to) => `${api(gateId)}/change${to ? `?to=${to}` : ''}`;
export const versionUrl = (gateId, version) => `${api(gateId)}/versions/${version}`;

// ---------------------------------------------------------------------------
// 2. Words
// ---------------------------------------------------------------------------

const time = (at) => new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const SENTENCES = {
  first: 'This is the first version. There is no earlier one to compare it with.',
  unknown: 'The version before was not recorded, so what changed is unknown.',
  gone: 'The version before was recorded, but its text is no longer there.',
  same: 'Nothing changed. The version before and the version after have the same text.',
};

/** One sentence for everything that is not a difference. Null when there is a difference, or no file at all. */
export const changeSentence = (change) => SENTENCES[change?.state] ?? change?.reason ?? null;

export const fileTitle = (change) => (change?.file ? baseName(change.file) : null);

/** Where the version before is from. */
export function beforeWords(before) {
  const earlier = before.outcome === 'revise' ? 'the version that was sent back'
    : before.outcome === 'kill' ? 'the version that was stopped'
      : before.outcome === 'approve' ? 'the approval before this one' : 'the previous version';
  const from = before.source === 'commit' ? `commit ${before.commit.slice(0, 7)}` : earlier;
  return before.at ? `${from}, ${time(before.at)}` : from;
}

/** Which version the difference leads to. A `fixed` page is read again later, so it never says "now". */
export function afterWords(after, fixed = false) {
  if (after.role === 'answered') return 'as it was answered';
  if (after.now && !fixed) return 'as the file is now';
  return after.role === 'opened' ? 'as it was when the approval was asked for' : 'as it was for a time while the approval waited';
}

// ---------------------------------------------------------------------------
// 3. The lines of a difference
// ---------------------------------------------------------------------------

/** The lines of a unified difference: `{ kind: 'place' | 'added' | 'removed' | 'same', text }`. */
export function patchLines(patch) {
  const lines = (patch ?? '').split('\n');
  const start = lines.findIndex((line) => line.startsWith('@@'));
  if (start < 0) return [];
  return lines.slice(start).filter((line, i, all) => line !== '' || i < all.length - 1).map((line) => {
    const place = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(line);
    if (place) return { kind: 'place', text: `From line ${place[1]}` };
    if (line.startsWith('\\')) return { kind: 'place', text: 'No line break at the end' };
    const kind = { '+': 'added', '-': 'removed' }[line[0]] ?? 'same';
    return { kind, text: line.slice(1) };
  });
}
