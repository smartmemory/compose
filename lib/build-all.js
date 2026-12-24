/**
 * build-all.js — Orchestrate building all features from ROADMAP.md in dependency order.
 *
 * Parses the roadmap, builds a DAG, walks it topologically, and calls
 * runBuild for each feature. Serial execution; gates auto-approve.
 */

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { parseRoadmap, filterBuildable } from './roadmap-parser.js';
import { buildDag, topoSort } from './build-dag.js';
import { runBuild, deleteActiveBuild } from './build.js';
import { BuildStartRefused, SWEEP, withBuildClaim } from './build-start-claim.js';
import { resolveRoadmapPath } from './project-paths.js';

/**
 * @typedef {{ built: string[], failed: string[], skipped: string[], skippedComplete: string[] }} BuildAllResult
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
 * @param {string}   [opts.roadmapPath]     - Override ROADMAP.md path (for tests)
 * @returns {Promise<BuildAllResult>}
 */
export async function runBuildAll(opts = {}) {
  const cwd = opts.cwd ?? process.cwd();
  const roadmapPath = opts.roadmapPath ?? resolveRoadmapPath(cwd);

  if (!existsSync(roadmapPath)) {
    throw new Error(`ROADMAP.md not found at ${roadmapPath}`);
  }

  const text = readFileSync(roadmapPath, 'utf-8');
  const allEntries = parseRoadmap(text);
  const buildable = filterBuildable(allEntries);
  const buildableSet = new Set(buildable.map(e => e.code));
  const descriptionMap = new Map(allEntries.map(e => [e.code, e.description]));

  // Build DAG from all entries (COMPLETE ones serve as dependency anchors)
  const dag = buildDag(allEntries);
  const order = topoSort(dag);

  // Apply filters
  if (opts.features && opts.features.length > 0) {
    // Explicit feature list — keep only those codes
    const explicit = new Set(opts.features.map(f => f.toUpperCase()));
    for (const code of [...buildableSet]) {
      if (!explicit.has(code.toUpperCase())) {
        buildableSet.delete(code);
      }
    }
  } else if (opts.filter) {
    // Prefix filter
    const prefix = opts.filter.toUpperCase();
    for (const code of [...buildableSet]) {
      if (!code.toUpperCase().startsWith(prefix)) {
        buildableSet.delete(code);
      }
    }
  }

  // Filter to only buildable codes, preserving topo order
  const buildOrder = order.filter(code => buildableSet.has(code));

  if (buildOrder.length === 0) {
    console.log('No buildable features found in ROADMAP.md.');
    console.log('All features are COMPLETE, SUPERSEDED, or PARKED.');
    return { built: [], failed: [], skipped: [], skippedComplete: [] };
  }

  console.log(`Build order (${buildOrder.length} features):`);
  for (let i = 0; i < buildOrder.length; i++) {
    const code = buildOrder[i];
    const desc = descriptionMap.get(code) ?? '';
    const short = desc.length > 60 ? desc.slice(0, 57) + '...' : desc;
    console.log(`  ${i + 1}. ${code}${short ? ` — ${short}` : ''}`);
  }
  console.log('');

  if (opts.dryRun) {
    return { built: [], failed: [], skipped: [], skippedComplete: [] };
  }

  // Build deps lookup for skip-on-failure
  const depsMap = new Map(dag.map(n => [n.code, new Set(n.deps)]));
  const dataDir = join(cwd, '.compose', 'data');

  return withBuildClaim(cwd, SWEEP, 'all', () => sweep({ opts, cwd, dataDir, buildOrder, depsMap, descriptionMap, allEntries }));
}

/** The feature the current build record names. */
function recordedBuild(dataDir) {
  return JSON.parse(readFileSync(join(dataDir, 'active-build.json'), 'utf8'))?.featureCode;
}

/** Build the list one after another. Only `runBuildAll` calls it, holding the claim of the sweep. */
async function sweep({ opts, cwd, dataDir, buildOrder, depsMap, descriptionMap, allEntries }) {
  const built = [];
  const busy = [];
  const failed = new Set();
  const blocked = new Set(); // features whose dep failed/was blocked (for transitive propagation)
  const skipped = [];
  const skippedComplete = allEntries
    .filter(e => !e.code.startsWith('_anon_') && e.status === 'COMPLETE')
    .map(e => e.code);

  for (const code of buildOrder) {
    // Check if any dependency failed or was blocked (transitive)
    const deps = depsMap.get(code) ?? new Set();
    const failedDep = [...deps].find(d => failed.has(d) || blocked.has(d));
    if (failedDep) {
      const reason = failed.has(failedDep) ? 'failed' : 'blocked';
      console.log(`\nSkipping ${code} — dependency ${failedDep} ${reason}`);
      skipped.push(code);
      blocked.add(code);
      continue;
    }

    console.log(`\n${'='.repeat(60)}`);
    console.log(`Building ${code} (${built.length + 1}/${buildOrder.length})`);
    console.log(`${'='.repeat(60)}\n`);

    try {
      const buildOpts = {
        cwd,
        description: descriptionMap.get(code) ?? code,
        gateOpts: { nonInteractive: true },
      };
      if (opts.workingDirectory) {
        buildOpts.workingDirectory = opts.workingDirectory;
      }
      // COMP-COST-OWNER 0d-2: a resolved result is not a successful build. runBuild
      // resolves an explicit terminal result; only `ok` means the feature shipped. A
      // terminal failure used to land in `built` and be reported as a success here.
      // No deleteActiveBuild on this path — writeFailedBuildTerminalState already
      // wrote terminal state; the catch branch's delete is for the crash case.
      const result = await runBuild(code, buildOpts);
      if (result?.ok === false) {
        console.error(`\n  ✗ ${code} failed: ${result.failureReason ?? result.status ?? 'build failed'}`);
        failed.add(code);
      } else {
        built.push(code);
        console.log(`\n  ✓ ${code} complete`);
      }
    } catch (err) {
      // Somebody else is building it. That run keeps its record, and what needs this feature waits for the next time.
      if (err instanceof BuildStartRefused) {
        console.log(`\nSkipping ${code}: ${err.message}`);
        busy.push(code);
        skipped.push(code);
        blocked.add(code);
        continue;
      }
      console.error(`\n  ✗ ${code} failed: ${err.message}`);
      failed.add(code);
      // Clear the record of the build that threw. The record of a build of another feature is not ours to delete.
      try { if (recordedBuild(dataDir) === code) deleteActiveBuild(dataDir); } catch { /* no readable record, nothing to clear */ }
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
    for (const code of skipped) console.log(`    ⊘ ${code}${busy.includes(code) ? ' (already being built)' : ''}`);
  }
  console.log('');

  return { built, failed: [...failed], skipped, skippedComplete, ...(busy.length > 0 ? { busy } : {}) };
}
