// A proposed guidance change is a bounded study, not a permission to offer a text or spend money.
import { z } from 'zod';
import { fingerprint } from './work-contracts.js';

const id = z.string().uuid();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const reason = z.string().trim().min(1).max(1000);
const date = z.string().regex(/^\d{4}-\d\d-\d\d$/).refine(d => new Date(d+'T00:00:00Z').toJSON()?.slice(0,10) === d);
const settings = z.object({
  reason, correction:reason, reviewer:reason.max(120), verifier:reason.max(120),
  sampleSize:z.number().int().min(1).max(10000), maxRecurrence:z.number().int().min(0).max(100),
  maxCostUsd:z.number().min(0).max(1_000_000).refine(n => Number(n.toFixed(2)) === n),
  reviewOn:date, stopWhen:reason.max(500),
}).strict();
const common = {mark:id,seen:hash};
const results = { approve:'approved',decline:'declined',keep:'kept',retire:'retired',dismiss:'dismissed',
  reopen:'reopened',rollback:'rollback-requested' };
export const trialCommand = z.discriminatedUnion('action',[
  z.object({...common, action:z.literal('propose-trial'),baseline:id,previous:id.nullable(),revisionId:hash.nullable(),settings}).strict(),
  z.object({...common, action:z.literal('review-trial'),trial:id,decision:z.enum(Object.keys(results)),reason}).strict(),
]);
const proof = z.object({ work:z.array(hash),signature:hash.nullable(),known:z.number().int().nonnegative(),
  missing:z.number().int().nonnegative(),recurred:z.number().int().nonnegative(),damaged:z.number().int().nonnegative(),digest:hash }).strict();
export const eventSchema = z.object({
  mark:id, previous:hash, at:z.string().datetime(), command:trialCommand, target:hash.nullable(),
  proof:proof.nullable(), digest:hash,
}).strict();

export function trialState(decision) { return results[decision]; }

/** Never match by similar wording. A saved text is identified by its revision and content. */
export function trialTexts(history,sample) {
  const texts = history.revisions.filter(r => r.clusterId === sample.clusterId && r.flow === sample.flow);
  const original = texts.find(t => t.revisionId === sample.revisionId);
  const targets = texts.filter(t => t.number > original?.number && t.guidance && t.steps?.includes(sample.stepId))
    .map(({revisionId,number,guidance}) => ({revisionId,number,guidance}));
  return {version:original?.number ?? null,guidance:original?.guidance ?? null,targets};
}

/** Ignore a stale action even if a control was kept open. The evidence, not a browser flag, determines eligibility. */
export function nextTrialActions(trial,sample,now) {
  const {state,target,settings,measurement} = trial;
  const closed = {allowed:['reopen','revise'],hold:null};
  if (state === 'replaced') return {allowed:[],hold:null};
  if (state === 'proposed' || state === 'reopened') {
    let hold = null;
    if (!target || !sample.guidance) hold = 'Choose a later verified guidance revision before approval.';
    else if (target.guidance.trim() === sample.guidance.trim()) hold = 'The wording is unchanged. A new revision with different guidance is needed.';
    else if (settings.reviewOn <= new Date(now).toISOString().slice(0,10)) hold = 'Revise the check date before approving.';
    else if (sample.incomplete) hold = 'Refresh the incomplete lesson history before approving.';
    return {hold,allowed:[...(hold ? [] : ['approve']),'decline','revise']};
  }
  if (state === 'approved') {
    const hold = !measurement?.enough || measurement?.costUnknown || measurement?.spentUsd > settings.maxCostUsd ||
      measurement?.recurred*100 > measurement?.known*settings.maxRecurrence || sample.incomplete || !target;
    return { allowed:[...(hold ? [] : ['keep']),'retire','dismiss','rollback','revise'],
      hold:sample.incomplete ? 'The lesson history is incomplete, so there are no results to decide on. Refresh it first.' :
        !target ? 'The approved text can no longer be verified, so there are no results to decide on.' :
        hold ? 'Keeping the correction requires enough verified results within the agreed limits.' : null };
  }
  return closed;
}

/** Build the digest for a human decision, including the evidence shown at that point. */
export function presentTrial(trial,base,now) {
  const view = {...trial,...nextTrialActions(trial,base,now)};
  const digest = fingerprint({baseline:base.digest,trial:view});
  return {...view,digest};
}
