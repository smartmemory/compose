import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { promisify } from 'node:util';
import { z } from 'zod';
import { changeTrial } from './learning-trials.js';
import { freezeSample, learningHistory } from './learning-record.js';
import { resolveStratumBin } from './stratum-engine.js';

const execute = promisify(execFile);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const when = z.string().refine(s => Number.isFinite(Date.parse(s)));
const text = z.string().min(1);
const origin = z.object({ runId:text, stepId:text.nullable(), at:when });
const revision = z.object({
  revisionId:hash, clusterId:hash, flow:text, claim:text, guidance:z.string().nullable(),
  activeReceipt:z.object({ applyId:text, at:when }).nullable(), origins:z.array(origin),
  number:z.number().int().positive().optional(), steps:z.array(text).optional(), otherSteps:z.boolean().optional(),
  applied:z.array(z.object({ at:when, reverted:z.boolean() })).optional(),
  recurrence:z.object({ records:z.number().int(), distinctRuns:z.number().int() }).optional(),
});
const decision = z.object({
  clusterId:hash, kind:z.enum(['ack','retire','dismiss','reactivate']), at:when, reason:text,
  fixRef:text.optional(), withdrawn:z.literal(true).optional(),
  ackKinds:z.array(z.enum(['retire-candidate','not-holding','contract-changed','recurred-after-retirement'])).optional(),
  by:text.optional(),
});
const offer = z.object({
  revisionId:hash, clusterId:hash, runId:text, stepId:text,
  outcome:z.enum(['held','not-holding','unknown']), at:when.or(z.literal('')),
  offeredAt:when.or(z.literal('')).optional(),
  reportedUse:z.object({ at:when, attempt:z.number().int() }).nullable().optional(),
});
// Everything below came with the Stratum that records proposals. An older one leaves these lists out, and so does the
// reading: absent means "this Stratum cannot say", an empty list means "none".
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const stamped = { at:when, reason:text, by:text.nullable() };
const proposal = z.object({
  proposalId:text, clusterId:hash, revisionId:hash, text, measure:text, reviewOn:day, lane:text.nullable(),
  flow:text, steps:z.array(text), otherSteps:z.boolean(), ...stamped,
  decision:z.object({ outcome:z.enum(['approved','declined']), ...stamped }).nullable(),
  review:z.union([
    z.object({ state:z.enum(['undecided','declined','closed','replaced','planned','due','overdue']) }),
    z.object({ state:z.literal('done'), result:z.enum(['kept','retired','withdrawn','dismissed']), ...stamped }),
  ]),
});
const tally = z.object({ runs:z.number().int(), held:z.number().int(), cameBack:z.number().int(), unknown:z.number().int() });
const group = z.object({
  revisionId:hash, clusterId:hash, flow:text, steps:z.array(text), from:when, to:when.nullable(), offered:tally, without:tally,
  others:z.array(z.object({ runId:text, stepId:text, at:when, outcome:z.enum(['held','not-holding','unknown']) })),
  minKnown:z.number().int(), tooFew:z.boolean(),
});
const evidence = z.object({
  schema:z.literal('stratum.lesson-evidence.v1'), root:text, inline:z.boolean(), deliver:z.boolean(),
  revisions:z.array(revision), decisions:z.array(decision), offers:z.array(offer),
  lessons:z.array(z.object({ clusterId:hash, version:z.number().int().nonnegative() })).optional(),
  proposals:z.array(proposal).optional(), groups:z.array(group).optional(),
  issues:z.array(z.string().regex(/^[a-z][a-z0-9-]*$/)),
});

// Return only the declared fields. A parent, child or linked checkout must
// never silently substitute its own lesson history for the requested root.
export function projectLessonEvidence(data, expectedRoot) {
  const { root, ...result } = evidence.parse(data);
  if (root !== expectedRoot) throw Error('Workspace mismatch');
  const ids = new Map(result.revisions.map(r => [r.revisionId,r.clusterId]));
  if (ids.size !== result.revisions.length || [...result.offers, ...result.groups ?? []].some(o => ids.get(o.revisionId) !== o.clusterId))
    throw Error('Unverifiable lesson revision');
  const pairs = new Set();
  for (const {revisionId, runId, stepId} of result.offers) {
    const key = JSON.stringify([revisionId, runId, stepId]);
    if (pairs.has(key)) throw Error('Duplicate outcome for a lesson run and step');
    pairs.add(key);
  }
  return result;
}

export async function readLessonEvidence(workspace, args = {}, signal) {
  if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length)
    throw Error('Lesson history uses the selected workspace only');
  try {
    const root = await realpath(workspace);
    const bin = resolveStratumBin('cli');
    const { stdout } = await execute(process.execPath, [bin,'learn','evidence','--json','--root',root],
      { signal, timeout:20_000, maxBuffer:8*1024*1024 });
    const history = projectLessonEvidence(JSON.parse(stdout), root);
    const learning = learningHistory(root,history);
    return learning ? { ...history,learning } : history;
  } catch {
    // Child errors can contain paths, local configuration and guidance.
    throw Error('Lesson history unavailable. Check the Stratum installation and open the main workspace.');
  }
}

// ---- Writing a proposal, its decision, its review or a withdrawal ----------------------------------------------------------
const said = z.string().trim().min(1).max(2000);
const seen = z.number().int().nonnegative();
const change = z.discriminatedUnion('action', [
  z.object({ action:z.literal('propose'), seen, revisionId:hash, reason:said, measure:said, reviewOn:day, lane:said.optional() }).strict(),
  z.object({ action:z.literal('decide'), seen, proposalId:text.max(100), decision:z.enum(['approved','declined']), reason:said }).strict(),
  z.object({ action:z.literal('keep'), seen, clusterId:hash, proposalId:text.max(100), reason:said }).strict(),
  z.object({ action:z.literal('withdraw'), seen, clusterId:hash, reason:said }).strict(),
  z.object({ action:z.literal('resume'), seen, clusterId:hash, reason:said }).strict(),
]);
const TOO_OLD = 'The installed Stratum is too old to record this. Update Stratum, then try again.';
const NAMES = { reason:'the reason', measure:'how it will be judged', reviewOn:'the review date', lane:'the lane' };

export class LessonChangeError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function argsOf(c) {
  switch (c.action) {
    case 'propose': return ['propose', c.revisionId, '--measure', c.measure, '--review-on', c.reviewOn, ...(c.lane ? ['--lane', c.lane] : [])];
    case 'decide': return ['decide', c.proposalId, c.decision === 'approved' ? '--approve' : '--decline'];
    case 'keep': return ['ack', c.clusterId, '--proposal', c.proposalId];
    case 'withdraw': return ['retire', c.clusterId, '--withdrawn'];
    default: return ['reactivate', c.clusterId];
  }
}

/**
 * One row in Stratum's lesson record, written by Stratum's own command. `seen` is the lesson's version in the reading the
 * person decided on; Stratum refuses it once the lesson has moved on. Nothing here applies or offers a text.
 */
export async function changeLesson(workspace, body) {
  if (['propose-trial','review-trial'].includes(body?.action)) return changeTrial(workspace,body,readLessonEvidence);
  if (body?.action === 'freeze') return freezeSample(workspace,body,readLessonEvidence);
  const parsed = change.safeParse(body);
  if (!parsed.success) {
    const field = NAMES[parsed.error.issues[0]?.path[0]];
    throw new LessonChangeError(400, field ? `Fill in ${field}.` : 'This is not a change a lesson can take.');
  }
  const c = parsed.data;
  // Stratum writes to the main checkout of the folder it is given. Reading first refuses a child folder or a linked
  // checkout, so nobody decides on one project and writes into another.
  let reading;
  try { reading = await readLessonEvidence(workspace); }
  catch (error) { throw new LessonChangeError(503, `Nothing was saved. ${error.message}`); }
  if (!reading.proposals) throw new LessonChangeError(501, TOO_OLD);
  try {
    const root = await realpath(workspace);
    await execute(process.execPath, [resolveStratumBin('cli'),'learn',...argsOf(c),'--reason',c.reason,'--by','human',
      '--seen',String(c.seen),'--root',root], { timeout:20_000, maxBuffer:1024*1024 });
  } catch (error) {
    const stderr = String(error?.stderr ?? '');
    if (error?.code === 3) throw new LessonChangeError(409, 'This lesson has changed since you opened it. Read it again, then decide.');
    const why = error?.code === 2 && /^stratum learn \w+: (.+)/.exec(stderr)?.[1];
    if (why) throw new LessonChangeError(400, `${why[0].toUpperCase()}${why.slice(1)}.`);
    // Child errors can contain paths and local configuration.
    throw new LessonChangeError(503, 'Nothing is known to be saved. Check the Stratum installation, then read the history again.');
  }
}
