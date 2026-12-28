/**
 * experiment-comparison.js — the finished model comparisons of a project, for the Process room (COMP-ROOM-LEARNING,
 * LEARNING-21). Reads what `compose experiment` stored; runs, writes and decides nothing.
 *
 * The run records are the source. A `results.json` holds only the sides of the last start, and not how many runs stand
 * behind a value unless it carries `n`, so it is used only where no run record is left. A value nobody recorded is
 * unknown, never 0. No path, id of a run or error text leaves this file.
 *
 * 1. One side: sideOf
 * 2. One comparison: compareRuns, compareSummary
 * 3. The files: readComparisons
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { bestSide, extractValue } from './experiment-report.js';
import { isAdmitted } from './experiment-registry.js';
import { amounts, MIN_KNOWN } from './lane-measures.js';

/** What is compared: `path` in the run record, `key` as in the report. `always` is shown also when no side recorded it. */
const MEASURES = [
  { id: 'accuracy', key: 'stage.accuracy', path: 'metrics.stage.accuracy', always: true },
  { id: 'testsPass', key: 'outcome.testsPass', path: 'metrics.outcome.testsPass' },
  { id: 'correctness', key: 'judge.correctness', path: 'judge.correctness' },
  { id: 'cost', key: 'cost.usd', path: 'metrics.cost.usd', always: true },
  { id: 'time', key: 'cost.wallMs', path: 'metrics.cost.wallMs', always: true },
  { id: 'tokensIn', key: 'cost.tokensIn', path: 'metrics.cost.tokensIn' },
  { id: 'tokensOut', key: 'cost.tokensOut', path: 'metrics.cost.tokensOut' },
];
const MAX_BYTES = 4_000_000;
const MAX_EXPERIMENTS = 200;
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

// ---- 1. One side -------------------------------------------------------------------------------------------------------
const finished = (run) => run.metrics?.outcome?.completed === true && run._error === undefined && run.skipped === undefined;

function observation(run, measure) {
  if (!finished(run)) return { value: null, missing: 'none' };
  // The check of the answer counts only when its own controls held.
  if (measure.id === 'accuracy' && !isAdmitted(run)) return { value: null, missing: run.metrics.stage ? 'unreadable' : 'none' };
  const value = extractValue(run, measure.path);
  return value === null ? { value, missing: 'none' } : { value, missing: null };
}

function modelsOf(runs) {
  const seen = new Map();
  for (const { candidateResolved: c } of runs) {
    if (!text(c?.modelID)) continue;
    const effort = text(c.effort);
    const id = JSON.stringify([c.modelID, effort]);
    seen.set(id, { model: c.modelID, effort, runs: (seen.get(id)?.runs ?? 0) + 1 });
  }
  const models = [...seen.values()];
  return { models, modelMissing: runs.length - models.reduce((sum, m) => sum + m.runs, 0) };
}

function sideOf(label, runs) {
  return {
    label,
    ...modelsOf(runs),
    runs: {
      total: runs.length,
      finished: runs.filter(finished).length,
      notStarted: runs.filter((r) => r.skipped !== undefined).length,
      timedOut: runs.filter((r) => r.budget?.stoppedBy === 'timeout').length,
    },
    measures: Object.fromEntries(MEASURES.map((m) => [m.id, amounts(runs.map((run) => observation(run, m)))])),
  };
}

// ---- 2. One comparison -------------------------------------------------------------------------------------------------
/** Which side stands out per measure, or why none does. `overlap`: another side's runs reach into its range. */
function readingsOf(sides) {
  const configs = sides.map(({ label, runs, measures }) => ({
    label, nCompleted: runs.finished, nTotal: runs.total,
    metrics: Object.fromEntries(MEASURES.map(({ id, key }) => {
      const m = measures[id];
      return [key, m.known ? { median: m.typical ?? m.least, n: m.known } : null];
    })),
  }));
  return MEASURES.filter((m) => m.always || sides.some((s) => s.measures[m.id].known)).map(({ id, key }) => {
    const { winner = null, none = null } = id.startsWith('tokens') ? { none: 'providers do not count tokens the same way' }
      : bestSide(configs, key, { floor: MIN_KNOWN });
    const best = winner && sides.find((s) => s.label === winner).measures[id];
    const overlap = Boolean(best) && sides.some((s) => s.label !== winner &&
      s.measures[id].least <= best.most && s.measures[id].most >= best.least);
    return { id, first: winner, none, overlap };
  });
}

const comparison = (head, sides) => ({ ...head, sides, readings: readingsOf(sides) });

/** One comparison per version of the problem: runs of two versions did not do the same work. */
export function compareRuns(name, runs) {
  const problems = new Map();
  for (const run of runs) {
    const problem = {
      kind: text(run.archetype?.id), goal: text(run.manifest?.fixtureGoal),
      version: text(run.archetype?.version) ?? text(run.manifest?.seedRef),
    };
    const id = JSON.stringify(problem);
    if (!problems.has(id)) problems.set(id, { problem, runs: [] });
    problems.get(id).runs.push(run);
  }
  return [...problems.values()].map(({ problem, runs: own }) => {
    const starts = own.map((r) => Date.parse(r.manifest?.startedAt)).filter(Number.isFinite);
    const at = (pick) => (starts.length ? new Date(pick(...starts)).toISOString() : null);
    const labels = [...new Set(own.map((r) => text(r.configLabel)))];
    return comparison({ name, problem, from: at(Math.min), through: at(Math.max), summaryOnly: false },
      labels.map((label) => sideOf(label ?? 'not named', own.filter((r) => text(r.configLabel) === label))));
  });
}

/** Only the summary is left. The runs behind a value are known where it carries `n`, else the value stays out. */
export function compareSummary(name, results) {
  const sides = results.configs.map((c) => {
    const total = Number.isInteger(c.nTotal) ? c.nTotal : 0;
    const measures = Object.fromEntries(MEASURES.map(({ id, key }) => {
      const m = c.metrics?.[key];
      const known = Number.isInteger(m?.n) && m.n > 0 && [m.median, m.min, m.max].every(Number.isFinite) ? m.n : 0;
      const missing = Math.max(0, total - known);
      return [id, { known, none: m && !known ? 0 : missing, unreadable: m && !known ? missing : 0, total: null,
        typical: known >= MIN_KNOWN ? m.median : null, least: known ? m.min : null, most: known ? m.max : null }];
    }));
    return { label: text(c.label) ?? 'not named', models: [], modelMissing: total,
      runs: { total, finished: Number.isInteger(c.nCompleted) ? c.nCompleted : 0, notStarted: null, timedOut: null }, measures };
  });
  return comparison({ name, problem: { kind: null, goal: null, version: null }, from: null,
    through: Number.isFinite(Date.parse(results.generatedAt)) ? results.generatedAt : null, summaryOnly: true }, sides);
}

// ---- 3. The files ------------------------------------------------------------------------------------------------------
/** Real folders only: a link could lead out of the project. */
function folders(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return [];
    throw error;
  }
}

/** The parsed object, undefined when there is no such file, null when it cannot be read. */
function record(dir, name) {
  try {
    const entry = readdirSync(dir, { withFileTypes: true }).find((e) => e.name === name);
    if (!entry) return undefined;
    const file = join(dir, name);
    if (!entry.isFile() || statSync(file).size > MAX_BYTES) return null;
    const value = JSON.parse(readFileSync(file, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

function readExperiment(dir, name) {
  const found = folders(join(dir, 'runs')).map((id) => record(join(dir, 'runs', id), `${id}.json`));
  const runs = found.filter(Boolean);
  // A folder without its record is a run that never came to one: started and lost, or still going.
  const lost = found.length - runs.length;
  if (runs.length) return { comparisons: compareRuns(name, runs), lost };
  const results = record(dir, 'results.json');
  if (Array.isArray(results?.configs) && results.configs.length) return { comparisons: [compareSummary(name, results)], lost };
  return { comparisons: [], lost, unreadable: results !== undefined || lost > 0 };
}

/**
 * Every comparison kept in the project: beside a feature (`<feature>/experiments` or the feature folder) and in
 * `experiments/` at the top. Newest first. `unreadable` counts folders that hold one nobody can read.
 */
export function readComparisons(root, featuresDir) {
  const places = [
    ...folders(featuresDir).flatMap((f) => [[f, join(featuresDir, f, 'experiments')], [`${f}/direct`, join(featuresDir, f)]]),
    [null, join(root, 'experiments')],
  ];
  const all = places.flatMap(([place, dir]) => folders(dir).filter((n) => n.endsWith('-exp'))
    .map((n) => ({ place, dir: join(dir, n), name: n.slice(0, -4) })));
  const read = all.slice(0, MAX_EXPERIMENTS).map(({ place, dir, name }) => {
    const { comparisons, lost, unreadable = false } = readExperiment(dir, name);
    return { unreadable, comparisons: comparisons.map((c, i) => ({ key: [place, name, i || null].filter(Boolean).join('/'), lost, ...c })) };
  });
  return {
    minKnown: MIN_KNOWN,
    comparisons: read.flatMap((r) => r.comparisons).sort((a, b) => (Date.parse(b.through) || 0) - (Date.parse(a.through) || 0)),
    unreadable: read.filter((r) => r.unreadable).length,
    notRead: Math.max(0, all.length - MAX_EXPERIMENTS),
  };
}
