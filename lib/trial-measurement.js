// Descriptive comparison of later, independently identified work. Never a routing or spending decision.
import { creditOf } from './learning-credit.js';
import { fingerprint } from './work-contracts.js';

/** Pin the identities, original errors, exclusions and source completeness before the trial. */
export function baselineProof(sample,index) {
  const excluded = new Set(sample.exclusions.map(e => e.runId));
  const work = new Set(), signatures = new Set(), known = new Set();
  let missing = 0, recurred = 0;
  for (const row of sample.rows) {
    const item = index.match(row,sample);
    if (item) work.add(item.work);
    if (excluded.has(row.runId)) continue;
    if (!item) { missing++; continue; }
    signatures.add(item.signature);
    if (item.retry || row.outcome === 'unknown' || known.has(item.work)) continue;
    known.add(item.work);
    if (row.outcome === 'not-holding') recurred++;
  }
  return {work:[...work].sort(), signature:signatures.size === 1 ? [...signatures][0] : null,
    missing,known:known.size,recurred,damaged:index.damaged, digest:fingerprint(sample.rows)};
}

/** Every offer of this text at the step. Stratum's own period ends at the first change, also when the text came back later. */
function offersOf(target,base,history) {
  const credit = creditOf(history);
  return history.offers.filter(o => o.revisionId === target.revisionId && o.stepId === base.stepId && o.clusterId === base.clusterId)
    .map(o => ({runId:o.runId,at:o.offeredAt,outcome:credit(o),reportedUse:o.reportedUse ?? null}))
    .sort((a,b) => Date.parse(a.at) - Date.parse(b.at) || (a.runId < b.runId ? -1 : 1));
}

/** Evaluate only later offers of the exact target. Without a complete history or the text itself there is no reading: null. */
export function compareTrial(trial,base,history,index,now) {
  const {settings,target,proof} = trial;
  const approved = trial.history.findLast(r => r.decision === 'approve');
  if (!approved || !target || history.issues.length) return null;
  const from = Date.parse(approved.at);
  const end = Date.parse(settings.reviewOn+'T23:59:59.999Z');
  const minKnown = history.groups?.find(g => g.revisionId === target.revisionId)?.minKnown ?? 0;
  const out = {offered:0,used:0,known:0,recurred:0,unknown:0,retries:0,unmatched:0,
    spentUsd:0,costUnknown:false,enough:false,rows:[]};
  const oldRuns = new Set(base.rows.map(r => r.runId));
  const work = new Set(proof.work);
  let total = 0;
  for (const row of offersOf(target,base,history)) {
    const at = Date.parse(row.at);
    if (at <= from || at > Math.min(end,now)) continue; // an offer without a time stays in, as unmatched
    out.offered++;
    if (row.reportedUse) out.used++;
    const item = index.match(row,base);
    if (item?.micro == null || !Number.isSafeInteger(total + item.micro)) out.costUnknown = true;
    else total += item.micro;
    const reason = eligibility({row,item,oldRuns,work,proof,from,until:Math.min(end,now),index});
    if (item) work.add(item.work);
    out.rows.push({runId:row.runId,stepId:base.stepId,outcome:row.outcome,reason:reason.message});
    if (reason.key !== 'known') { out[reason.key]++; continue; }
    out.known++;
    if (row.outcome === 'not-holding') out.recurred++;
  }
  out.spentUsd = total/1e6;
  return finish(out,{base,proof,index,settings,end,now,minKnown});
}

function eligibility({row,item,oldRuns,work,proof,from,until,index}) {
  if (oldRuns.has(row.runId) || item?.retry || (item && (work.has(item.work) || index.repeats(item,row.runId))))
    return {key:'retries',message:'Earlier work or retry'};
  if (!item || !proof.signature || item.signature !== proof.signature)
    return {key:'unmatched',message:'Missing or different build context'};
  if (!(from < Date.parse(item.start) && Date.parse(item.end) <= until))
    return {key:'unmatched',message:'Outside the review window'};
  if (!row.reportedUse) return {key:'unmatched',message:'Use not confirmed'};
  if (!(Date.parse(row.at) <= Date.parse(row.reportedUse.at) && Date.parse(row.reportedUse.at) <= Date.parse(item.end)))
    return {key:'unmatched',message:'Use time unverified'};
  if (row.outcome === 'unknown') return {key:'unknown',message:'No known outcome'};
  return {key:'known',message:'Comparable work'};
}

function finish(out,{base,proof,index,settings,end,now,minKnown}) {
  const minimum = Math.max(base.minKnown,minKnown);
  out.enough = !!proof.signature && !proof.damaged && !proof.missing && !index.damaged &&
    proof.known >= minimum && out.known >= Math.max(minimum,settings.sampleSize);
  if (index.damaged) out.costUnknown = true;
  if (out.spentUsd > settings.maxCostUsd) out.verdict = 'The reported cost is over the limit. Review the stop conditions.';
  else if (!out.enough) out.verdict = 'Insufficient comparable work. No improvement can be inferred.';
  else if (out.costUnknown) out.verdict = 'The full cost is unknown. Check the limit before deciding.';
  else if (out.recurred*100 > settings.maxRecurrence*out.known) out.verdict = 'Observed recurrence is above the agreed threshold.';
  else out.verdict = 'Observed recurrence is within the threshold. This does not establish a cause.';
  if (now > end) out.verdict += ' The review date has passed.';
  return out;
}
