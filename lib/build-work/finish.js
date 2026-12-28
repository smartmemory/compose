/** Seal before the final gate and prove the delivered revision. Failed delivery never implies completion. */
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { deriveTestsAttested, detectTestFramework, parseTestSummary } from '../test-bootstrap.js';
import { beforeChecks, dropCheckOutput } from './check-output.js';
import { runCheckedCommand } from './commands.js';
import { deliverWork } from './deliver.js';
import { filesBetween, head } from './git.js';
import { renewPolicy } from './git-settings.js';
import { holdSave, WorkHeld } from './held.js';
import { owedNames, owedWords, requireHealth, settled } from './owed.js';
import { checkpoint } from './record.js';
import { pendingFiles, requireClean, sealWork, stageAgain } from './seal.js';
import { privateChanges } from './runtime.js';
import { prepareModules } from './modules.js';
import { checkShip } from './ship-guards.js';

export { keepAttempt } from './held.js';

// 1. Save the work in the copy

export async function sealBuild(work, description, run = work.ready?.guard) {
  const summary = String(description ?? work.code).split('\n')[0].slice(0, 72);
  const message = (work.mode === 'bug' ? 'fix' : 'feat') + '(' + work.code + '): ' + summary;
  const reserved = [work.roadmap, join(work.featureDir, 'feature.json'), join(work.featureDir, 'audit.json')].filter(Boolean)
    .map(path => relative(work.root, path));
  const refuseRecords = files => {
    const blocked = files.filter(file => reserved.includes(file) || /(^|\/)\.compose\/(?:data|routing)\//.test(file));
    if (blocked.length) throw new Error('Compose maintains these project records. Review the private changes to ' + blocked.join(', ') +
      ' in ' + work.root + ' and take them back there, then merge again.');
  };
  stageAgain(work);
  const files = privateChanges(work);
  refuseRecords(files);
  await checkShip({ project: work.project, copy: work.cwd, files, run });
  return sealWork(work, { message, validate: ({ root, tree }) => refuseRecords(filesBetween(root, work.start ?? work.base, tree)) });
}

export async function privateShip(work, context, description, test) {
  // The run is paid for. If only the save is refused now, everything a later merge needs is in the receipt already, and what it owes too.
  const facts = context.mergeFacts?.({ notes: description, builtVia: test.builtVia });
  const ready = facts && { ...facts, owed: await context.owedFacts() };
  if (ready) checkpoint(work, work.phase, { ready: { at: new Date().toISOString(), ...ready } });
  const run = ready?.guard ?? { code: context.featureCode, buildId: context.build_id, since: context.buildStartedAt, featuresDir: context.featuresDir };
  let seal;
  try { seal = await sealBuild(work, description, run); } catch (error) {
    if (ready) holdSave(work, error);
    throw error;
  }
  if (ready) checkpoint(work, work.phase, { ready: null }); // the steps that follow may still say no
  const commit = seal.files.length ? seal.commit : null;
  const { testsAttested, testSummary, builtVia } = test;
  const filesChanged = seal.files;
  const result = {
    phase: 'ship', artifact: commit ?? 'no-changes', outcome: 'complete', commit, filesChanged, testsAttested,
    summary: commit ? 'Saved ' + commit.slice(0, 10) + ' in the private build. Delivery pending.' : 'No changes to deliver.',
    ...(testSummary.parsed ? { test_count: testSummary.test_count, pass_rate: testSummary['pass_rate'] } : {}),
  };
  const evidence = { commitSha: commit, filesChanged, notes: description, builtVia, testsAttested, testSummary };
  context.recordCompletionEvidence?.(evidence);
  return { result, evidence };
}

// 2. Checks of a combination

/** The command that runs the project's tests, or null when the project has none. */
function projectTests(cwd) {
  const framework = detectTestFramework(cwd);
  if (framework?.command) return framework;
  const file = join(cwd, 'package.json');
  const script = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).scripts?.test : null;
  return script && !/no test specified/.test(script) ? { command: 'npm test', framework: framework?.framework } : null;
}

function missingModules(cwd) {
  const file = join(cwd, 'package.json');
  if (!existsSync(file) || existsSync(join(cwd, 'node_modules'))) return '';
  const { dependencies, devDependencies } = JSON.parse(readFileSync(file, 'utf8'));
  return Object.keys({ ...dependencies, ...devDependencies }).length ? ' The packages are not installed there: install them in ' + cwd + ' first.' : '';
}

/** Runs one check. `absent` = the program is not on this machine, which proves neither a pass nor a failure. */
function runCheck(command, options) {
  try { return { output: runCheckedCommand(command + ' 2>&1', options) }; } catch (error) {
    if (error.code === 'BUILD_COMMAND_UNAVAILABLE') throw error;
    if ([126, 127].includes(error.status)) return { absent: true };
    const how = typeof error.status === 'number' ? 'ended with exit code ' + error.status
      : error.code === 'ETIMEDOUT' || error.signal ? 'did not end within ' + options.timeout / 1000 + ' seconds' : 'could not be run (' + error.message.split('\n')[0] + ')';
    const last = String(error.stdout ?? '').trim().split('\n').at(-1).slice(0, 300);
    throw new WorkHeld('The check “' + command + '” ' + how + ' on the combined project.' + (last && ' It said: ' + last + '.') +
      missingModules(options.cwd) + ' Nothing was merged. Correct the cause and merge again, or start the build again.', { hold: { kind: 'checks' }, cause: error });
  }
}

/**
 * A changed combination requires new tests. Existing model outputs are never replayed to perform a Git retry.
 * An exit code other than zero holds the merge whatever the text says. An unreadable pass is no attestation: it does not hold the
 * merge, and the completion stays open, as in a build without a combination.
 */
export function checkCombination({ cwd }, commands = []) {
  const options = { cwd, encoding: 'utf8', timeout: 120000, stdio: 'pipe', maxBuffer: 16 * 1024 * 1024 };
  const tests = projectTests(cwd);
  let proof = { testsAttested: 'no-signal', testRunProblem: 'the project has no test command' };
  if (tests) {
    const { output, absent } = runCheck(tests.command, options);
    const testsAttested = absent ? 'no-signal' : deriveTestsAttested(parseTestSummary(tests.framework, output));
    if (testsAttested === 'failed') {
      throw new WorkHeld('The tests failed on the combined project (' + tests.command + '). Nothing was merged. Correct the cause and merge again, or start the build again.',
        { hold: { kind: 'checks' } });
    }
    proof = { testsAttested, testRunProblem: testsAttested === 'passed' ? null
      : absent ? `\`${tests.command}\` is not installed on this machine` : `the output of \`${tests.command}\` could not be read` };
  }
  for (const command of commands ?? []) {
    if (command !== tests?.command && runCheck(command, options).absent) {
      throw new WorkHeld('The check “' + command + '” is not installed on this machine. Nothing was merged. Install it, then merge again.', { hold: { kind: 'checks' } });
    }
  }
  return proof;
}

async function checkCopy(work, candidate, signal) {
  await prepareModules(work, signal);
  const before = beforeChecks(work);
  try { return checkCombination(candidate, work.ready.preMergeGate); } finally { dropCheckOutput(work, before); }
}

// 3. Merge what is saved

/** A person may correct the copy before the next try. That is new work: saved, tested and, if there was a review, approved like the rest. */
function reopenSeal(work) {
  const { root, seal, candidate } = work;
  if (!seal || work.incoming || work.conflict) return;
  const { staged, unstaged } = pendingFiles(root);
  if (!staged.length && !unstaged.length && (candidate || head(root) === seal.commit)) return;
  console.log('[build] The copy changed since it was saved' + ([...staged, ...unstaged].length ? ': ' + [...new Set([...staged, ...unstaged])].slice(0, 12).join(', ') : '') + '. The change is saved and tested as a part of this build.');
  checkpoint(work, work.phase, { seal: null, candidate: null, checkedTree: null, checkedTests: null, approvedTree: null, ...(candidate && { start: candidate.previous }),
    ready: { ...work.ready, recheck: true, ...(work.reviewed && { approve: true }), ...(seal.hookFiles && { hookFiles: seal.hookFiles }) } });
}

async function saveAgain(work, recheck) {
  if (recheck) checkpoint(work, work.phase, { ready: { ...work.ready, recheck: true } });
  try { await sealBuild(work, work.ready.description); } catch (error) { holdSave(work, error); throw error; }
  const { hookFiles, ...ready } = work.ready;
  if (hookFiles) checkpoint(work, work.phase, { ready, seal: { ...work.seal, hookFiles: [...new Set([...hookFiles, ...work.seal.hookFiles ?? []])] } });
}

async function checkSaved(work, recheck, signal) {
  if (work.ready.testsAttested !== 'failed' && !work.hookChanged && !work.ready.recheck) return;
  if (work.ready.testsAttested === 'failed' && !recheck) {
    throw new WorkHeld('Tests failed. The work is saved privately. Correct the cause and merge again, or start the build again.', { hold: { kind: 'checks' } });
  }
  checkpoint(work, 'checking');
  const proof = await checkCopy(work, { cwd: work.cwd }, signal);
  requireClean(work, work.seal.commit);
  const { recheck: done, ...ready } = work.ready;
  checkpoint(work, 'checked', { ready: { ...ready, ...proof }, hookChanged: null });
}

/** What a person who is asked for a yes has to know: did a test look at this version? */
const versionWords = (what, commit, tests) => what + ' ' + commit.slice(0, 10) + (tests === 'passed'
  ? ' passed its checks and is not merged yet.' : ' is not merged yet, and no test confirms it.');

// The yes of the review was for another version, or the run ended before its last approval. The next request names this one.
async function approveVersion(work, { approve, confirm }) {
  const { approve: changed, owed } = work.ready;
  const { commit } = work.seal;
  const missing = owedNames(owed);
  if (changed || missing.length) {
    const words = owedWords(owed) + (changed && work.reviewed ? 'The saved work changed since this build was reviewed. ' : '') + versionWords('The version', commit, work.ready.testsAttested);
    if (approve !== commit && !await confirm?.({ commit, words })) {
      throw new WorkHeld(words + ' Look at it in ' + work.cwd + ' and approve it.', { hold: { kind: 'approval', commit, ...(missing.length && { owed: missing }) } });
    }
  }
  if (!changed && !owed) return;
  const { approve: given, ...ready } = work.ready;
  checkpoint(work, work.phase, { ready: settled(ready, commit), ...(missing.length && { reviewed: true }) });
}

function approval(work, { approve, confirm }) {
  if (!work.reviewed) return undefined;
  return async candidate => {
    const words = 'Your branch moved since this build was reviewed. ' + versionWords('The combination', candidate.commit, work.checkedTests);
    if (approve === candidate.commit || await confirm?.({ ...candidate, words })) return;
    throw new WorkHeld(words + ' Look at it in ' + work.cwd + ' and approve it.', { hold: { kind: 'approval', commit: candidate.commit } });
  };
}

/** Merge a finished build. Used by the build itself and by every later retry. No agent runs and no model is called. */
export async function mergeSaved(work, { signal, recheck = false, approve, confirm } = {}) {
  if (!work.ready) throw new Error('The run did not end well, so there is no checked result to merge. Start the build again.');
  requireHealth(work);
  if (recheck) { // a person asks
    renewPolicy(work);
    reopenSeal(work);
  } else if (work.seal && !work.candidate && !work.incoming && !work.conflict) requireClean(work, work.seal.commit);
  if (!work.seal) await saveAgain(work, recheck);
  if (!work.seal.files.length) return null;
  await checkSaved(work, recheck, signal);
  await approveVersion(work, { approve, confirm });
  return deliverWork(work, { signal, approve: approval(work, { approve, confirm }), verify: candidate => checkCopy(work, candidate, signal) });
}

/** Everything a later retry needs is saved first: the program may end at any moment of the merge. */
export async function integrateBuild(work, { ready, commandHold, confirm, signal }) {
  checkpoint(work, work.phase, { status: 'complete', ready: { at: new Date().toISOString(), ...ready } });
  if (commandHold) {
    throw new WorkHeld('The item remains open because Compose could not confirm that every command ended. Check that they are gone, then merge again.',
      { hold: { kind: 'commands' } });
  }
  return mergeSaved(work, { confirm, signal });
}
