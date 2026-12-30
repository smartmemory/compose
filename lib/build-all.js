/**
 * build-all.js — Orchestrate building all features from ROADMAP.md in dependency order.
 *
 * Takes the list from build-all-plan.js (the same one the page shows before it
 * asks) and calls runBuild for each feature. Serial execution; gates auto-approve.
 */

import { join } from 'node:path';

import { ON_HOLD, ReleaseHoldRefused, releaseHolds } from './release-hold.js';
import { unreadableFor } from './unreadable-start.js';
import { NO_FEATURES, openPrerequisites, planBuildAll } from './build-all-plan.js';
import { fileHoldNotes } from './build-all-notices.js';
import { runBuild, deleteActiveBuild } from './build.js';
import { LIMIT_REACHED, StartAtLimitRefused } from './build-limit.js';
import { EarlierAgentsLeft } from './unfinished-runs.js';
import { BuildStartRefused, SWEEP, withBuildClaim } from './build-start-claim.js';
import { requireReadableRules } from './project-rules.js';

/**
 * @typedef {{ built: string[], failed: string[], skipped: string[], skippedComplete: string[], skippedReasons?: Record<string, string>, fileHolds?: Record<string, string> }} BuildAllResult
 */

/**
 * Run all buildable features from ROADMAP.md in dependency order.
 *
 * @param {object} opts
 * @param {string}   opts.cwd               - Project root (with .compose/)
 * @param {string}   [opts.workingDirectory] - Agent working directory (default: opts.cwd)
 * @param {boolean}  [opts.dryRun]          - Print order without executing
 * @param {string}   [opts.filter]          - Prefix to filter feature codes (e.g. "STRAT-COMP")
 * @param {string[]} [opts.features]        - Explicit list of feature codes to build
 * @param {string[]} [opts.revisions]       - Preview revisions in features order
 * @param {string}   [opts.startRequest]    - The receipt of this start, kept on its claims and on the rows of past builds
 * @param {Function} [opts.resolveWorkspace] - Finds the other projects open on this server, whose own word counts for copied items
 * @param {string}   [opts.roadmapPath]     - Override ROADMAP.md path (for tests)
 * @returns {Promise<BuildAllResult>}
 */
export async function runBuildAll(opts = {}) {
  const cwd = opts.cwd ?? process.cwd();
  if (!opts.dryRun) requireReadableRules(cwd);
  const { order, leftOut, entries: allEntries, dag, held, sweep: accepted } = planBuildAll({ ...opts, cwd });
  const buildOrder = new Map(order.map(row => [row.code, row.sourceRevision]));
  // A confirmed list is a commitment to account for each selected item,
  // including rows that changed or disappeared since the preview.
  const reasons = new Map(held);
  if (opts.features?.length) {
    const present = new Set([...order, ...leftOut].map(row => row.code.toUpperCase()));
    for (const row of leftOut) reasons.set(row.code, row);
    for (const code of opts.features) if (!present.has(code.toUpperCase())) {
      const missing = { code, why: 'no longer on the roadmap' };
      reasons.set(code, missing);
      leftOut.push(missing);
    }
  }
  const skippedReasons = Object.fromEntries([...reasons].map(([code, row]) => [code, row.why]));
  const descriptionMap = new Map(allEntries.map(e => [e.code, e.description]));

  if (buildOrder.size === 0) {
    console.log(reasons.size > 0 ? ([...reasons.values()].every(row => row.waitsFor)
      ? 'Nothing to build now: every open feature waits for another one.' : 'Nothing to build now. See the reasons below.')
      : leftOut.length > 0 || opts.filter || opts.features?.length ? 'Nothing to build: the roadmap has no open feature for this.'
        : `Nothing to build. ${NO_FEATURES}`);
    printLeftOut(leftOut);
    return { built: [], failed: [], skipped: [...reasons.keys()], skippedComplete: [], ...(reasons.size && { skippedReasons }),
      ...fileHoldNotes(cwd, opts.roadmapPath, accepted.selection) };
  }

  console.log(`Build order (${buildOrder.size} ${buildOrder.size === 1 ? 'feature' : 'features'}):`);
  order.forEach(({ code, title, status }, i) => {
    console.log(`  ${i + 1}. ${code}${title ? ` — ${shorten(title)}` : ''} (${status})`);
  });
  printLeftOut(leftOut);
  console.log('');

  if (opts.dryRun) {
    return { built: [], failed: [], skipped: [], skippedComplete: [] };
  }

  // Build deps lookup for skip-on-failure
  const depsMap = new Map(dag.map(n => [n.code, new Set(n.deps)]));
  const dataDir = join(cwd, '.compose', 'data');

  const waiting = new Set(leftOut.filter(row => row.waitsFor?.length).map(row => row.code));
  return withBuildClaim(cwd, SWEEP, 'all', () => sweep({ opts, cwd, dataDir, buildOrder, skippedReasons, waiting, depsMap, descriptionMap, allEntries, accepted }), opts.startRequest, accepted.selection);
}

const shorten = (text) => (text.length > 60 ? text.slice(0, 57) + '...' : text);

/** The features the sweep does not build, each with its reason. */
function printLeftOut(leftOut) {
  if (leftOut.length === 0) return;
  console.log(`\nLeft out (${leftOut.length}):`);
  for (const { code, why } of leftOut) console.log(`  ${code}: ${why}`);
}

/** What holds `code` back right now, or null: a release hold set meanwhile, or what it waits for. A roadmap nobody can read answers nothing, so nothing is started on it. */
function waitsNow(opts, cwd, code, built, sourceRevision, accepted, attempted) {
  try {
    const unreadable = unreadableFor(cwd, code);
    if (unreadable) return unreadable;
    if (releaseHolds(cwd)(code)) return ON_HOLD;
    return openPrerequisites({ cwd, roadmapPath: opts.roadmapPath, code, built, sourceRevision, sweep: accepted, attempted, resolveWorkspace: opts.resolveWorkspace, requireOpen: true });
  } catch (err) {
    console.warn(`[build-all] WARNING: what ${code} waits for could not be read: ${err.message}`);
    return 'nobody can tell what it waits for, because the roadmap could not be read';
  }
}

/** Build the list one after another. Only `runBuildAll` calls it, holding the claim of the sweep. */
async function sweep({ opts, cwd, dataDir, buildOrder, skippedReasons, waiting, depsMap, descriptionMap, allEntries, accepted }) {
  const built = [];
  const before = new Map(allEntries.map((row) => [row.code, row.status]));
  const busy = [];
  const atLimit = []; // held by the limit of the feature: not a failure, and its open build is kept
  const failed = new Set();
  let attempted = false;
  const skipped = Object.keys(skippedReasons);
  // The planner already propagated preflight holds. A skipped selection can itself be complete,
  // including a copy confirmed by its owner. Propagate only failures and holds during this sweep.
  const blocked = new Set();
  const skippedComplete = allEntries
    .filter(e => !e.code.startsWith('_anon_') && e.status === 'COMPLETE')
    .map(e => e.code);

  const hold = (code, why, list, summary = why) => {
    console.log(`\nHeld ${code}: ${why}`);
    list?.push(code);
    skippedReasons[code] = summary;
    skipped.push(code);
    blocked.add(code);
  };

  for (const [code, sourceRevision] of buildOrder) {
    // Check if any dependency failed or was blocked (transitive)
    const deps = depsMap.get(code) ?? new Set();
    const failedDep = [...deps].find(d => failed.has(d) || blocked.has(d));
    if (failedDep) {
      const reason = failed.has(failedDep) ? 'failed' : 'blocked';
      console.log(`\nSkipping ${code} — dependency ${failedDep} ${reason}`);
      skippedReasons[code] = `dependency ${failedDep} ${reason}`;
      skipped.push(code);
      blocked.add(code);
      continue;
    }
    // Asked again before each start: a long sweep outlives the list it began with.
    const waits = waitsNow(opts, cwd, code, new Map(built.map((one) => [one, before.get(one)])), sourceRevision, accepted, attempted);
    if (waits) {
      hold(code, waits);
      continue;
    }

    console.log(`\n${'='.repeat(60)}`);
    console.log(`Building ${code} (${built.length + 1}/${buildOrder.size})`);
    console.log(`${'='.repeat(60)}\n`);

    try {
      const buildOpts = {
        cwd,
        description: descriptionMap.get(code) ?? code,
        gateOpts: { nonInteractive: true },
        ...(opts.startRequest && { startRequest: opts.startRequest }),
      };
      if (opts.workingDirectory) {
        buildOpts.workingDirectory = opts.workingDirectory;
      }
      // COMP-COST-OWNER 0d-2: a resolved result is not a successful build. runBuild
      // resolves an explicit terminal result; only `ok` means the feature shipped. A
      // terminal failure used to land in `built` and be reported as a success here.
      // No deleteActiveBuild on this path — writeFailedBuildTerminalState already
      // wrote terminal state; the catch branch's delete is for the crash case.
      attempted = true;
      const result = await runBuild(code, buildOpts);
      if (result?.status === LIMIT_REACHED) {
        hold(code, result.reason, atLimit, 'limit reached');
      } else if (result?.completionHeld) {
        hold(code, 'completion needs review');
      } else if (result?.ok === false) {
        console.error(`\n  ✗ ${code} failed: ${result.failureReason ?? result.status ?? 'build failed'}`);
        failed.add(code);
      } else {
        built.push(code);
        console.log(`\n  ✓ ${code} complete`);
      }
    } catch (err) {
      // Somebody else is building it. That run keeps its record, and what needs this feature waits for the next time.
      if (err instanceof BuildStartRefused) {
        hold(code, 'already being built', busy);
        continue;
      }
      if (err instanceof StartAtLimitRefused) {
        hold(code, err.message, atLimit, 'limit reached');
        continue;
      }
      if (err instanceof ReleaseHoldRefused) {
        hold(code, ON_HOLD);
        continue;
      }
      if (err instanceof EarlierAgentsLeft) {
        hold(code, err.message, null, 'an earlier run may still be working');
        continue;
      }
      console.error(`\n  ✗ ${code} failed: ${err.message}`);
      failed.add(code);
      // Clear the record of the build that threw. The record of a build of another feature is not ours to delete.
      try { deleteActiveBuild(dataDir, { featureCode: code }); } catch (error) {
        console.warn(`[build-all] WARNING: the record of the failed build of ${code} stays: ${error.message}`);
      }
    }
  }

  // Summary
  console.log(`\n${'='.repeat(60)}`);
  console.log('Build All Summary');
  console.log(`${'='.repeat(60)}`);
  if (built.length > 0) {
    console.log(`\n  Built (${built.length}):`);
    for (const code of built) console.log(`    ✓ ${code}`);
  }
  if (failed.size > 0) {
    console.log(`\n  Failed (${failed.size}):`);
    for (const code of failed) console.log(`    ✗ ${code}`);
  }
  if (skipped.length > 0) {
    console.log(`\n  Skipped (${skipped.length}):`);
    for (const code of skipped) {
      const why = waiting.has(code) ? 'a prerequisite is not finished' : skippedReasons[code];
      console.log(`    ⊘ ${code}${why ? ' (' + why + ')' : ''}`);
    }
  }
  console.log('');

  return { built, failed: [...failed], skipped, skippedComplete, ...(skipped.length && { skippedReasons }),
    ...fileHoldNotes(cwd, opts.roadmapPath, accepted.selection),
    ...(busy.length > 0 ? { busy } : {}), ...(atLimit.length > 0 ? { atLimit } : {}) };
}
