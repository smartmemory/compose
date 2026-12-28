/** The record of a build says when nothing kept an agent out of the original project (Devin, allowed by the person). */
import { join } from 'node:path';
import { scopedBuildWork } from '../build-identity.js';
import { changeBuildRecord } from '../build-record.js';
import { checkpoint } from './record.js';

/** Where an answer or an error of Stratum says it: at its top, or in the record of the runner. */
export function protectionOf(answer) {
  return answer?.writeProtection ?? answer?.telemetry?.runner?.writeProtection;
}

/** `writeProtection` as Stratum gives it. Kept for good: the work of that agent stays in the copy, whatever runs after it. */
export function noteUnprotected(writeProtection) {
  const work = scopedBuildWork();
  if (!work || work.writeProtection || writeProtection?.status !== 'off') return;
  const { status, reason } = writeProtection;
  checkpoint(work, work.phase, { writeProtection: { status, reason } });
  // The driver's mark on the record takes it from the copy (lib/build-stop.js).
  changeBuildRecord(join(work.project, '.compose', 'data'), { featureCode: work.code, flowId: work.flowId }, record => ({ ...record }));
  console.warn('[build] WARNING: ' + work.code + ' uses Devin without the protection of the original project. You allowed that in Settings. ' +
    'A command run by Devin can write outside the private copy.');
}
