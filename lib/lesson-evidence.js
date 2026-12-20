import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { promisify } from 'node:util';
import { z } from 'zod';
import { resolveStratumBin } from './stratum-engine.js';

const execute = promisify(execFile);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const when = z.string().refine(s => Number.isFinite(Date.parse(s)));
const text = z.string().min(1);
const origin = z.object({ runId:text, stepId:text.nullable(), at:when });
const revision = z.object({
  revisionId:hash, clusterId:hash, flow:text, claim:text, guidance:z.string().nullable(),
  activeReceipt:z.object({ applyId:text, at:when }).nullable(), origins:z.array(origin),
});
const decision = z.object({
  clusterId:hash, kind:z.enum(['ack','retire','dismiss','reactivate']), at:when, reason:text,
  fixRef:text.optional(), withdrawn:z.literal(true).optional(),
  ackKinds:z.array(z.enum(['retire-candidate','not-holding','contract-changed','recurred-after-retirement'])).optional(),
});
const offer = z.object({
  revisionId:hash, clusterId:hash, runId:text, stepId:text,
  outcome:z.enum(['held','not-holding','unknown']), at:when.or(z.literal('')),
});
const evidence = z.object({
  schema:z.literal('stratum.lesson-evidence.v1'), root:text, inline:z.boolean(), deliver:z.boolean(),
  revisions:z.array(revision), decisions:z.array(decision), offers:z.array(offer),
  issues:z.array(z.string().regex(/^[a-z][a-z0-9-]*$/)),
});

// Return only the declared fields. A parent, child or linked checkout must
// never silently substitute its own lesson history for the requested root.
export function projectLessonEvidence(data, expectedRoot) {
  const { root, ...result } = evidence.parse(data);
  if (root !== expectedRoot) throw Error('Workspace mismatch');
  const ids = new Map(result.revisions.map(r => [r.revisionId,r.clusterId]));
  if (ids.size !== result.revisions.length || result.offers.some(o => ids.get(o.revisionId) !== o.clusterId))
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
    return projectLessonEvidence(JSON.parse(stdout), root);
  } catch {
    // Child errors can contain paths, local configuration and guidance.
    throw Error('Lesson history unavailable. Check the Stratum installation and open the main workspace.');
  }
}
