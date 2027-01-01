// Keep parsing, git and filesystem walks off the cockpit event loop.
import { parentPort, workerData } from 'node:worker_threads';
import { capture } from './snapshot.js';
import { readPlans, readRecordRevisions, readRevisions } from './history.js';

const { root, path, head, activity, records, expected, plans } = workerData;
if (workerData.replay) {
  const { observedActivity } = await import('../activity-sources.js');
  parentPort.postMessage(observedActivity(root, workerData.replay));
} else if (workerData.interruptedFiling) {
  const { interruptedFiling } = await import('../filing-recovery.js');
  parentPort.postMessage(interruptedFiling(root, workerData.workspace));
} else if (workerData.filing) {
  const { proposalReceipts } = await import('../proposal-receipts.js');
  parentPort.postMessage(proposalReceipts(root, workerData.workspace, workerData.filing));
} else if (workerData.ideaReview) {
  const { compareIdeaClaims } = await import('../fluid/idea-claims.js');
  parentPort.postMessage(compareIdeaClaims(root, workerData.ideaReview));
} else if (workerData.composition) {
  const { composedRoadmaps } = await import('./composition.js');
  parentPort.postMessage(composedRoadmaps(workerData.composition, workerData.held));
} else if (activity) {
  const { readActivity } = await import('../roadmap-activity.js');
  const { readPrograms } = await import('../job-life.js');
  parentPort.postMessage(readActivity(root, activity, undefined, undefined, readPrograms()));
} else if (plans) parentPort.postMessage(readPlans({ path, records, mixedTables: workerData.mixedTables }, plans.old, plans.recent));
else if (records) parentPort.postMessage(readRecordRevisions(records, head, expected));
else parentPort.postMessage(root ? capture(root, { showAbsent: true }) : readRevisions(path, head, undefined, workerData.mixedTables));
