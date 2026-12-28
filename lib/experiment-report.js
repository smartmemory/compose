/**
 * experiment-report.js — Aggregation and Markdown rendering for COMP-MODEL-AB.
 *
 * Pure functions over run records — no LLM calls, no I/O, except the opt-in registry write below.
 *
 * aggregate(runs, experimentId, {registry}) → results (matches the contract's results.json shape); with
 *   `registry` ({registryPath, champion, ...}, G4) it then calls writeRegistry, which appends or replaces the
 *   per-stage rows in registry.json. Without it nothing is written and the output is unchanged.
 * render(results) → Markdown string (configs×metrics table, winner-per-metric, caveats)
 */

import { writeRegistry } from './experiment-registry.js';

// ---------------------------------------------------------------------------
// Numeric utilities
// ---------------------------------------------------------------------------

/**
 * Compute median of a sorted (ascending) numeric array.
 * @param {number[]} sorted
 * @returns {number}
 */
function medianSorted(sorted) {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Compute spread stats (median, min, max) for a set of values.
 * Non-finite (null/undefined/NaN) values are dropped.
 *
 * @param {(number|null|undefined)[]} values
 * @returns {{ median: number, min: number, max: number, n: number } | null}
 *   null when there are no valid values.
 */
export function computeSpread(values) {
  const nums = values.filter(v => typeof v === 'number' && isFinite(v));
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  return {
    median: medianSorted(sorted),
    min:    sorted[0],
    max:    sorted[sorted.length - 1],
    n:      nums.length,
  };
}

// ---------------------------------------------------------------------------
// Metric path extraction (dotted paths into a run's metrics)
// ---------------------------------------------------------------------------

const METRIC_PATHS = [
  'cost.tokensIn',
  'cost.tokensOut',
  'cost.calls',
  'cost.wallMs',
  'cost.usd',
  'outcome.health',
  'outcome.testsPass',
  'outcome.testsTotal',
  'outcome.filesChanged',
  'outcome.linesChanged',
  'process.reviewIters',
  'process.gateFailures',
  'process.retries',
  'process.escalations',
];

const NEVER_ZERO = new Set(['tokensIn', 'tokensOut', 'calls', 'wallMs'].map(k => `metrics.cost.${k}`));

const JUDGE_PATHS = [
  'judge.correctness',
  'judge.clarity',
  'judge.idiomaticity',
];

/**
 * What a run recorded for a dotted path, or null. A run always spends tokens, a call and time: a 0 there is the
 * placeholder of a run without a history record, never a measured 0. A cost with unpriced calls in it is not known.
 * @param {object} run
 * @param {string} path  e.g. 'metrics.cost.tokensIn', 'judge.correctness'
 * @returns {number|null}
 */
export function extractValue(run, path) {
  const value = path.split('.').reduce((obj, part) => (obj == null || typeof obj !== 'object' ? null : obj[part]), run);
  if (typeof value !== 'number' || !isFinite(value)) return null;
  if (value === 0 && NEVER_ZERO.has(path)) return null;
  return path === 'metrics.cost.usd' && run.metrics.cost.usdIsLowerBound ? null : value;
}

// ---------------------------------------------------------------------------
// Aggregate
// ---------------------------------------------------------------------------

/**
 * Aggregate runs into a results object (the contract's results.json shape).
 *
 * Only completed runs contribute to metric aggregations (so a crash never
 * silently drags down the median with zeros). nCompleted/nTotal are always
 * reported.  Judge metrics include all runs where judge is non-null (judge
 * can succeed even when the build failed).
 *
 * @param {object[]} runs   Array of per-run records
 * @param {string}   experimentId
 * @returns {object}  The results object
 */
export function aggregate(runs, experimentId = 'experiment', opts = {}) {
  // Group by configLabel
  const byConfig = new Map();
  for (const run of runs) {
    const label = run.configLabel ?? 'unknown';
    if (!byConfig.has(label)) byConfig.set(label, []);
    byConfig.get(label).push(run);
  }

  const configResults = [];
  for (const [label, configRuns] of byConfig) {
    const nTotal     = configRuns.length;
    const completed  = configRuns.filter(r => r.metrics?.outcome?.completed);
    const nCompleted = completed.length;

    const metrics = {};

    // Build metrics from completed runs
    for (const path of METRIC_PATHS) {
      const vals = completed.map(r => extractValue(r, `metrics.${path}`));
      const spread = computeSpread(vals);
      if (spread) metrics[path] = spread;
    }

    // Judge metrics from all runs where judge is non-null
    const judged = configRuns.filter(r => r.judge != null);
    for (const path of JUDGE_PATHS) {
      const vals = judged.map(r => extractValue(r, path));
      const spread = computeSpread(vals);
      if (spread) metrics[path] = spread;
    }

    configResults.push({ label, nCompleted, nTotal, metrics });
  }

  const results = {
    experimentId,
    configs:     configResults,
    generatedAt: new Date().toISOString(),
  };
  // COMP-STAGE-GRADING-4: stage run records also feed the registry (opt-in; legacy runs carry no stage identity)
  if (opts.registry) writeRegistry(results, runs, opts.registry);
  return results;
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

// Columns to include in the comparison table (ordered)
const TABLE_COLUMNS = [
  { key: 'nCompleted',           label: 'Completed',    fmt: (v) => String(v) },
  { key: 'cost.usd',             label: 'Cost $',       fmt: (v) => v != null ? `$${v.toFixed(3)}` : '-' },
  { key: 'cost.tokensIn',        label: 'Tokens In',    fmt: (v) => v != null ? String(Math.round(v)) : '-' },
  { key: 'cost.tokensOut',       label: 'Tokens Out',   fmt: (v) => v != null ? String(Math.round(v)) : '-' },
  { key: 'cost.wallMs',          label: 'Wall ms',      fmt: (v) => v != null ? String(Math.round(v)) : '-' },
  { key: 'outcome.health',       label: 'Health',       fmt: (v) => v != null ? v.toFixed(1) : '-' },
  { key: 'outcome.testsPass',    label: 'Tests Pass',   fmt: (v) => v != null ? String(Math.round(v)) : '-' },
  { key: 'outcome.filesChanged', label: 'Files',        fmt: (v) => v != null ? String(Math.round(v)) : '-' },
  { key: 'outcome.linesChanged', label: 'Lines',        fmt: (v) => v != null ? String(Math.round(v)) : '-' },
  { key: 'process.reviewIters',  label: 'Review Iters', fmt: (v) => v != null ? String(Math.round(v)) : '-' },
  { key: 'process.gateFailures', label: 'Gate Fails',   fmt: (v) => v != null ? String(Math.round(v)) : '-' },
  { key: 'judge.correctness',    label: 'Correctness',  fmt: (v) => v != null ? v.toFixed(1) : '-' },
  { key: 'judge.clarity',        label: 'Clarity',      fmt: (v) => v != null ? v.toFixed(1) : '-' },
  { key: 'judge.idiomaticity',   label: 'Idiom.',       fmt: (v) => v != null ? v.toFixed(1) : '-' },
];

// Higher is better for these metrics; lower is better for the rest
const HIGHER_IS_BETTER = new Set([
  'stage.accuracy',
  'nCompleted',
  'outcome.health',
  'outcome.testsPass',
  'judge.correctness',
  'judge.clarity',
  'judge.idiomaticity',
]);

/**
 * What one metric says about the sides: the label of the one that is better, or why none is named. A winner needs at
 * least two sides, every run of every side finished, a value for every side, and one value better than all others.
 * With `floor`, each value also needs that many runs behind it; a value whose number of runs is not recorded has too few.
 * @returns {{winner?: string, none?: string}}
 */
export function bestSide(configResults, key, { floor = 0 } = {}) {
  if (configResults.length < 2) return { none: 'nothing to compare with' };
  const unfinished = configResults.filter(c => !(c.nTotal > 0 && c.nCompleted === c.nTotal))
    .map(c => `${c.label} finished ${c.nCompleted} of ${c.nTotal} runs`);
  if (unfinished.length) return { none: unfinished.join(', ') };
  const values = configResults.map(c => (key === 'nCompleted' ? c.nCompleted / c.nTotal : c.metrics[key]?.median ?? null));
  const unknown = configResults.filter((_, i) => values[i] === null).map(c => c.label);
  if (unknown.length) return { none: `unknown for ${unknown.join(', ')}` };
  const few = configResults.filter(c => (c.metrics[key]?.n ?? 0) < floor).map(c => c.label);
  if (few.length) return { none: `too few runs of ${few.join(', ')}, ${floor} needed` };
  const best = HIGHER_IS_BETTER.has(key) ? Math.max(...values) : Math.min(...values);
  const first = configResults.filter((_, i) => values[i] === best);
  return first.length > 1 ? { none: `tie between ${first.map(c => c.label).join(', ')}` } : { winner: first[0].label };
}

/** @returns {Map<string, {winner?: string, none?: string}>} by column key */
const computeWinners = (configResults) => new Map(TABLE_COLUMNS.map(({ key }) => [key, bestSide(configResults, key)]));

/**
 * Render a Markdown comparison report.
 *
 * @param {object} results  The aggregate results object
 * @returns {string}  Markdown
 */
export function render(results) {
  const { experimentId, configs, generatedAt } = results;
  const lines = [];

  lines.push(`# Experiment Report: ${experimentId}`);
  lines.push('');
  lines.push(`Generated: ${generatedAt}`);
  lines.push('');

  if (!configs || configs.length === 0) {
    lines.push('_No runs found._');
    return lines.join('\n');
  }

  // ---------- comparison table ----------

  lines.push('## Results');
  lines.push('');

  const winners = computeWinners(configs);

  // Table header
  const headers = ['Config', ...TABLE_COLUMNS.map(c => c.label)];
  lines.push(`| ${headers.join(' | ')} |`);
  lines.push(`| ${headers.map(() => '---').join(' | ')} |`);

  // Table rows
  for (const cfg of configs) {
    const cells = [cfg.label];
    for (const col of TABLE_COLUMNS) {
      let val;
      if (col.key === 'nCompleted') {
        val = `${cfg.nCompleted}/${cfg.nTotal}`;
      } else {
        const med = cfg.metrics[col.key]?.median;
        val = col.fmt(med ?? null);
      }
      const isWinner = winners.get(col.key).winner === cfg.label;
      cells.push(isWinner ? `**${val}**` : val);
    }
    lines.push(`| ${cells.join(' | ')} |`);
  }
  lines.push('');

  // ---------- winner summary ----------

  lines.push('## Winner per Metric');
  lines.push('');
  for (const col of TABLE_COLUMNS) {
    const { winner, none } = winners.get(col.key);
    lines.push(`- **${col.label}**: ${winner ?? `no winner (${none})`}`);
  }
  lines.push('');

  // ---------- caveats ----------

  const totalRuns  = configs.reduce((s, c) => s + c.nTotal, 0);
  const completedRuns = configs.reduce((s, c) => s + c.nCompleted, 0);
  const hasJudge   = configs.some(c => c.metrics['judge.correctness'] != null);
  const maxVariance = (() => {
    let maxRel = 0;
    for (const cfg of configs) {
      for (const path of [...METRIC_PATHS, ...JUDGE_PATHS]) {
        const s = cfg.metrics[path];
        if (!s || s.median === 0) continue;
        const rel = (s.max - s.min) / s.median;
        if (rel > maxRel) maxRel = rel;
      }
    }
    return maxRel;
  })();
  const highVariance = maxVariance > 0.5;

  lines.push('## Caveats');
  lines.push('');
  lines.push(`- N = ${totalRuns} total runs (${completedRuns} completed). ` +
    (totalRuns < 5 ? 'Sample size is small; treat results as directional only.' : 'Medians are reported.'));
  if (highVariance) {
    lines.push(`- High variance observed (max relative spread ${(maxVariance * 100).toFixed(0)}%). ` +
      'Consider increasing reps for more stable estimates.');
  }
  if (hasJudge) {
    lines.push('- Judge scores may reflect judge-model bias. The same held-constant judge model rated all configs.');
  }
  lines.push('');

  return lines.join('\n');
}
