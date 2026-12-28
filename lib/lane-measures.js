/**
 * lane-measures.js — quality, rework and gate time of one work item, and of a lane over one period
 * (COMP-ROOM-LEARNING, LEARNING-21). Pure: reads the lane stamp rows `unit_stamps.py` writes, no file access.
 *
 * What nobody recorded is `{value: null, missing}`, never 0: `none` = nothing recorded, `unreadable` = recorded, but the
 * text or the times cannot be read. A share or a typical value needs MIN_KNOWN known items; below it only counts are given.
 *
 * 1. One work item: rowMeasures
 * 2. A lane: sumMeasures, countKinds
 */
import { WORK_KINDS } from './launch-scope.js';
import { toLocal, union } from './process-metrics.js';

/** As for lessons (`minKnown`): fewer known results than this carry no share and no typical value. */
export const MIN_KNOWN = 5;
const MINUTE = 60_000;
const MODEL = /^[A-Za-z0-9][\w.:-]{0,39}$/;
const NOT_CLEAN = /^(NOT[ _]CLEAN|CHANGES[ _]REQUIRED|NEEDS[ _]FIX)\b/i;
const CLEAN = /^CLEAN\b/i;

const known = (value) => ({ value, missing: null });
const unknown = (missing) => ({ value: null, missing });
const objects = (list) => (Array.isArray(list) ? list.filter((r) => r !== null && typeof r === 'object') : []);

// ---- 1. One work item --------------------------------------------------------------------------------------------------
/** The verdict of the first review, as the status builder reads it: the first round 1 entry that carries one. */
function firstReview(row) {
  const entry = objects(row.reviews).find((r) => r.round === 1 && typeof r.verdict === 'string' && r.verdict.trim());
  if (!entry) return unknown('none');
  const verdict = entry.verdict.trim();
  if (NOT_CLEAN.test(verdict)) return known('not_clean');
  return CLEAN.test(verdict) ? known('clean') : unknown('unreadable');
}

/** Rounds of fixing. A round started twice counts once. No entry means 0 only when the first review was clean. */
function fixRounds(row, first) {
  const runs = objects(row.fix_runs);
  if (runs.length) {
    const rounds = runs.filter((r) => Number.isInteger(r.round)).map((r) => r.round);
    return known(new Set(rounds).size + runs.length - rounds.length);
  }
  if (Array.isArray(row.fixes) && row.fixes.length) return known(row.fixes.length);
  return first.value === 'clean' ? known(0) : unknown('none');
}

/** Minutes the gate ran before landing, overlapping runs once. */
function gateTime(row) {
  const landed = toLocal(row.landed_at) ?? Infinity;
  const runs = objects(row.gates).map((g) => [toLocal(g.started_at), toLocal(g.done_at)]).filter(([start]) => !(start >= landed));
  if (!runs.length) return unknown('none');
  if (runs.some(([start, end]) => start === null || end === null || end < start)) return unknown('unreadable');
  const covered = union(runs.map(([start, end]) => [start, Math.min(end, landed)]));
  return known(covered.reduce((sum, [start, end]) => sum + end - start, 0) / MINUTE);
}

export function rowMeasures(row) {
  const first = firstReview(row);
  return {
    firstReview: first,
    fixRounds: fixRounds(row, first),
    gate: gateTime(row),
    model: typeof row.author_model === 'string' && MODEL.test(row.author_model) ? row.author_model : null,
    // As the launcher was told (`unit_stamps.py`, `work_kind`). Never read from a title, an id or the rest of the row.
    kind: WORK_KINDS.includes(row.work_kind) ? row.work_kind : null,
  };
}

// ---- 2. A lane ---------------------------------------------------------------------------------------------------------
export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function counts(readings) {
  const missing = (why) => readings.filter((r) => r.missing === why).length;
  return { known: readings.filter((r) => r.missing === null).length, none: missing('none'), unreadable: missing('unreadable') };
}

/** Counts of `{value, missing}` readings, with their range, and the typical value from MIN_KNOWN on. */
export function amounts(readings) {
  const values = readings.filter((r) => r.missing === null).map((r) => r.value);
  const some = values.length > 0;
  return {
    ...counts(readings),
    total: some ? values.reduce((a, b) => a + b, 0) : null,
    typical: values.length >= MIN_KNOWN ? median(values) : null,
    least: some ? Math.min(...values) : null,
    most: some ? Math.max(...values) : null,
  };
}

/** `details`: rows carrying `measures`. Every row counts, whether its time split could be read or not. */
export function sumMeasures(details) {
  const all = details.map((row) => row.measures);
  const reviews = all.map((m) => m.firstReview);
  const review = counts(reviews);
  const clean = reviews.filter((r) => r.value === 'clean').length;
  const models = {};
  for (const { model } of all) if (model) models[model] = (models[model] ?? 0) + 1;
  return {
    minKnown: MIN_KNOWN,
    firstReview: { ...review, clean: review.known ? clean : null, share: review.known >= MIN_KNOWN ? clean / review.known : null },
    fixRounds: amounts(all.map((m) => m.fixRounds)),
    gate: amounts(all.map((m) => m.gate)),
    models,
    modelMissing: all.filter((m) => !m.model).length,
  };
}

/** How many items of each recorded kind of work there are, and how many without one. */
export function countKinds(details) {
  const kinds = {};
  for (const { measures: { kind } } of details) if (kind) kinds[kind] = (kinds[kind] ?? 0) + 1;
  return { kinds, kindMissing: details.filter((row) => !row.measures.kind).length };
}
