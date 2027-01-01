// A baseline is one step, in one workflow, during one Stratum text revision.
// Sources are re-derived from Stratum. A browser cannot supply a result or a denominator.
import { z } from 'zod';
import { creditOf } from './learning-credit.js';
import { fingerprint } from './work-contracts.js';

const key = z.string().min(1).max(512);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const instant = z.string().refine(s => Number.isFinite(Date.parse(s)));
const observed = z.object({
  runId:key, at:instant, outcome:z.enum(['held','not-holding','unknown']), offered:z.boolean(),
  reportedUse:z.object({ attempt:z.number().int().positive(), at:instant }).strict().nullable(),
}).strict();
export const sampleSchema = z.object({
  revisionId:hash, clusterId:hash, flow:key, stepId:key, from:instant, to:instant.nullable(),
  rows:z.array(observed).min(1), minKnown:z.number().int().positive(),
}).strict();
const reason = z.string().trim().min(1).max(500);
export const freezeSchema = z.object({
  action:z.literal('freeze'), mark:z.string().uuid(), source:hash, revisionId:hash, stepId:key,
  exclusions:z.array(z.object({runId:key,reason}).strict()).max(1000)
    .refine(rows => new Set(rows.map(r => r.runId)).size === rows.length),
}).strict();

/** Preserve all group rows, including unknowns, and check the counts on both sides before slicing by step. */
export function learningSamples(history, workspace) {
  const groups = new Map();
  const offers = new Map();
  const credit = creditOf(history);
  for (const row of history.offers) {
    if (!offers.has(row.revisionId)) offers.set(row.revisionId, []);
    offers.get(row.revisionId).push(row);
  }
  const revisions = new Map(history.revisions.map(r => [r.revisionId,r]));
  // Run and step, and whether it was offered a text there. A retry under a newer text stands in both texts.
  const seen = new Map();
  for (const group of history.groups ?? []) {
    const {revisionId,clusterId,flow,steps,from,to,minKnown} = group;
    const text = revisions.get(revisionId);
    if (groups.has(revisionId) || !text || text.clusterId !== clusterId || text.flow !== flow ||
        !steps.length || new Set(steps).size !== steps.length) throw Error('Conflicting lesson group');
    const rows = new Map(steps.map(s => [s,[]]));
    const here = new Set();
    const inside = at => Date.parse(at) >= Date.parse(from) && (to === null || Date.parse(at) < Date.parse(to));
    const offered = (offers.get(revisionId) ?? []).filter(r => inside(r.offeredAt));
    if (!offered.length) throw Error('Undated offers');
    collect(offered,group.offered,true);
    collect(group.others,group.without,false);
    // Stratum names every step the text was ever offered to, also one with nothing inside this period.
    groups.set(revisionId,steps.filter(stepId => rows.get(stepId).length).map(stepId => {
      const sorted = rows.get(stepId).sort(byTime);
      const sample = sampleSchema.parse({revisionId,clusterId,flow,stepId,from,to,minKnown,rows:sorted});
      return {...sample, source:fingerprint({workspace,sample})};
    }));

    function collect(side, tally, offered) {
      const counts = {runs:0,held:0,cameBack:0,unknown:0};
      for (const row of side) {
        const {runId, stepId, outcome} = row;
        const at = offered ? row.offeredAt : row.at;
        const id = JSON.stringify([clusterId,runId,stepId]);
        const retried = offered && seen.get(id);
        if (here.has(id) || (seen.has(id) && !retried) || !rows.has(stepId) || !inside(at)) throw Error('Unverifiable lesson group');
        here.add(id);
        seen.set(id,offered);
        counts.runs++;
        counts[outcome === 'not-holding' ? 'cameBack' : outcome]++;
        const proven = offered ? credit(row) : outcome;
        rows.get(stepId).push({runId,at,outcome:proven,offered,reportedUse:row.reportedUse ?? null});
      }
      if (Object.keys(counts).some(k => counts[k] !== tally[k])) throw Error('Mismatched outcome totals');
    }
  }
  // The newest text first, as on the page. Stratum's own order follows random run names.
  return [...groups.values()].flat().sort(byNewestText);
}

function byNewestText(a,b) {
  return Date.parse(b.from) - Date.parse(a.from) || (a.revisionId < b.revisionId ? -1 : a.revisionId > b.revisionId ? 1 : 0) ||
    (a.stepId < b.stepId ? -1 : 1);
}
function byTime(a,b) {
  return Date.parse(a.at) - Date.parse(b.at) || (a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0);
}
