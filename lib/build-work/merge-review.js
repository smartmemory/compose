/** Evidence and approvals for the revision about to enter a project. A retry never calls an agent. */
import { join } from 'node:path';
import { readProjectConfig, settingOrStrict } from '../project-rules.js';
import { isTestFile } from '../test-bootstrap.js';
import { askApproval, versionWords } from './authority.js';
import { paths } from './git.js';
import { WorkHeld } from './held.js';
import { prepareModules } from './modules.js';
import { owedNames, owedWords, settled } from './owed.js';
import { checkpoint } from './record.js';
import { mergeCheck } from './test-command.js';
import { requireNoFailure, testRevision } from './test-proof.js';

/** A project may opt out only for itself, with no sign of tests on either side of the merge. */
function projectException(work, proof) {
  if (proof.testsAttested !== 'no-signal') return {};
  if (!settingOrStrict(join(work.project, '.compose', 'data'), saved => saved.delivery?.tests === 'no-tests', false)) return {};
  if (work.project !== join(work.target, work.subdir)) return { reason: 'this build targets another project folder' };
  if (proof.condition !== 'no-command') return { reason: proof.command
    ? 'this version has a test command' : 'the test settings of this version could not be read' };
  const existing = mergeCheck(work.project);
  if (existing.command) return { reason: 'the receiving project already has a test command' };
  if (existing.unreadable) return { reason: 'the receiving project’s test settings could not be read' };
  for (const cwd of [work.project, work.cwd]) {
    if (readProjectConfig(cwd)?.guard?.testCommand?.length) return { reason: 'the project requires a completion check' };
    const file = paths(cwd, 'ls-files', '-z', '--', '.').find(isTestFile);
    if (file) return { file };
  }
  return { allowed: true };
}

/** The rule may have changed during a confirmation. Re-read it under the delivery lock. */
export function requireTestDecision(work, candidate) {
  const proof = work.testProof;
  if (proof?.commit === candidate.commit && proof.tree === candidate.tree) {
    if (candidate.testDecision === 'passed' && verifiedPass(proof)) return;
    if (proof.testsAttested === 'no-signal') {
      if (candidate.testDecision === 'person') return;
      if (candidate.testDecision === 'project' && projectException(work, proof).allowed) return;
    }
  }
  throw new WorkHeld('The test result or the project rule changed. Nothing was merged. Retry integration to check this version again.',
    { hold: { kind: 'checks' } });
}

const verifiedPass = proof => proof?.testsAttested === 'passed' && Boolean(proof.command) && proof.testSummary?.parsed === true &&
  Number.isSafeInteger(proof.testSummary.test_count) && proof.testSummary.test_count > 0 && proof.testSummary.pass_rate === 100;

/** A saved pass is reusable only on this commit and tree. A retry can repair an absent runner or a failed check. */
async function ensureProof(work, candidate, { recheck, signal }) {
  const { commit, tree } = candidate;
  let proof = work.testProof;
  const same = proof?.commit === commit && proof.tree === tree;
  if (!same || work.ready.recheck || work.hookChanged ||
      (!verifiedPass(proof) && (recheck || proof.testsAttested !== 'no-signal' || !proof.condition))) {
    checkpoint(work, 'checking', { ...(commit !== work.seal.commit && { candidate }) });
    await prepareModules(work, signal);
    signal?.throwIfAborted();
    proof = await testRevision(work, candidate, work.ready.preMergeGate, { signal });
  }
  requireNoFailure(proof, work.cwd);
  const { recheck: done, ...ready } = work.ready;
  const { testsAttested, testRunProblem } = proof;
  checkpoint(work, 'checked', {
    ready: { ...ready, testsAttested, testRunProblem }, hookChanged: null,
    ...(commit !== work.seal.commit && { candidate, checkedTree: tree, checkedTests: testsAttested }),
  });
  return proof;
}

/** One question covers the exact combination, any outstanding approvals and any exception for this version. */
export async function reviewBuild(work, candidate, authority, { approve, confirm, recheck, signal }) {
  const proof = await ensureProof(work, candidate, { recheck, signal });
  const { commit, tree } = candidate;
  const { approve: changed, owed, authorityApproved, authorityReview } = work.ready;
  const combined = tree !== work.seal.tree;
  const missing = owedNames(owed);
  const needsReview = work.reviewed && combined && work.approvedTree !== tree;
  const needsAuthority = authority && (authorityApproved !== commit || authorityReview !== authority.key);
  const exception = projectException(work, proof);
  let decision = proof.testsAttested === 'passed' ? 'passed' : exception.allowed ? 'project' : null;
  if (!decision || needsReview || needsAuthority || changed || missing.length) {
    signal?.throwIfAborted();
    const moved = work.reviewed ? 'Your branch moved since this build was reviewed. ' : 'Your branch moved. ';
    const words = owedWords(owed) + (changed && work.reviewed ? 'The saved work changed since this build was reviewed. ' : '') +
      (combined ? moved : '') + versionWords(combined ? 'The combination' : 'The version', commit, proof.testsAttested) +
      (decision === 'project' ? ' This project allows delivery without tests.' : '');
    await askApproval(work, candidate, { approve, confirm, authority, words, missing, withoutTests: decision ? null : proof.condition,
      problem: proof.testRunProblem, exception });
    decision ??= 'person';
  }
  const { approve: given, ...ready } = work.ready;
  if (changed || owed || combined) checkpoint(work, work.phase, {
    ready: settled(ready, commit), ...(missing.length && { reviewed: true }), ...(combined && { approvedTree: tree }),
  });
  return decision;
}
