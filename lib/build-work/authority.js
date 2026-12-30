/** A build can propose who may answer owner questions. Only a person can accept that change for the version shown. */
import { maskSecrets } from '../mask-secrets.js';
import { compareSettings, settingsDifferences, unknown } from './authority-files.js';
import { WorkHeld } from './held.js';
import { digest } from './inputs.js';
import { checkpoint } from './record.js';

export function authorityChanges(work, before, after) {
  const { files, differences } = settingsDifferences(work, before, after);
  return { files, authority: describeChanges(differences, before, after) };
}

/** A concurrent edit to the receiving settings or checkout policy invalidates the earlier comparison. */
export function requireSameReview(work, { previous, commit }, files, authority) {
  const current = compareSettings(work, previous, commit, files);
  if (reviewKey(current, previous, commit) === authority?.key) return;
  const updated = describeChanges(current, previous, commit);
  const reason = 'Project settings changed during review. Nothing was merged. ' + (updated?.text ?? '') +
    'Review the version ' + commit.slice(0, 10) + ' again.';
  throw new WorkHeld(reason, { hold: approvalHold(commit, updated) });
}

function reviewKey(rows, before, after) {
  if (!rows.length) return undefined;
  const content = JSON.stringify([before, after, rows], (_, item) =>
    item === unknown ? { unverified: true } : item === undefined ? { projectDefault: true } : item);
  return digest(content);
}

function label(file) {
  const safe = file.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, '?');
  return JSON.stringify(safe.length > 120 ? safe.slice(0, 48) + '…' + safe.slice(-64) : safe);
}

function describeChanges(rows, before, after) {
  if (!rows.length) return null;
  const messages = rows.map(([file, from, to]) => from === unknown && to === unknown ?
    label(file) + ' has unverified ownerGateSessions. Check the settings as delivered.' :
    label(file) + ' changes ownerGateSessions from ' + describe(from) + ' to ' + describe(to) + '.');
  return { key: reviewKey(rows, before, after), text: maskSecrets(messages.join(' ') + ' Review who may answer owner questions. ') };
}

function describe(value) {
  if (value === undefined) return 'the project default';
  if (value === unknown) return 'an unreadable setting';
  if (!value.length) return 'no sessions';
  return JSON.stringify(value);
}

function approvalHold(commit, authority, missing = []) {
  return { kind: 'approval', commit, ...(authority && { authority: true, authorityReview: authority.key }),
    ...(missing.length && { owed: missing }) };
}

/** A saved confirmation must cover both this commit and the exact settings comparison. */
export async function askApproval(work, candidate, { approve, confirm, authority, words, missing = [], withoutTests, problem, exception = {} }) {
  const { commit } = candidate;
  const testPath = exception.file && maskSecrets(label(exception.file));
  const refusal = testPath ? 'Compose recognizes ' + testPath + ' as a possible test' : exception.reason;
  const question = (authority?.text ?? '') + words + (refusal ? ' The no-tests rule does not apply because ' + refusal + '.' : '') + (withoutTests
    ? ' Because ' + problem + ', treat this as if no tests ran. Merge this version without tests?' : '');
  const shown = work.hold?.kind === 'approval' && work.hold.authority && work.hold.commit === commit &&
    work.hold.authorityReview === authority?.key;
  const shownTestRisk = work.hold?.kind === 'approval' && work.hold.commit === commit && work.hold.withoutTests === withoutTests;
  const accepted = approve === commit && (!authority || shown) && (!withoutTests || shownTestRisk);
  if (!accepted && await confirm?.({ ...candidate, words: question }) !== true) {
    const hold = { ...approvalHold(commit, authority, missing), ...(withoutTests && { withoutTests }), ...(testPath && { testPath }) };
    const next = withoutTests ? ' Fix the test setup and retry, or inspect this version and approve it without tests.'
      : ' Look at it in ' + work.cwd + ' and approve it.';
    throw new WorkHeld(question + next, { hold });
  }
  if (authority) checkpoint(work, work.phase, { reviewed: true,
    ready: { ...work.ready, authorityApproved: commit, authorityReview: authority.key } });
}

/** What a person who is asked for a yes has to know: did a test look at this version? */
export const versionWords = (what, commit, tests) => what + ' ' + commit.slice(0, 10) + (tests === 'passed'
  ? ' passed its checks and is not merged yet.' : ' is not merged yet, and no test confirms it.');
