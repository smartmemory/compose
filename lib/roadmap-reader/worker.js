// Keep parsing, git and filesystem walks off the cockpit event loop.
import { parentPort, workerData } from 'node:worker_threads';
import { capture } from './snapshot.js';
import { readRevisions } from './history.js';

const { root, path, head, activity } = workerData;
if (workerData.ideaReview) {
  const { compareIdeaClaims } = await import('../fluid/idea-claims.js');
  parentPort.postMessage(compareIdeaClaims(root, workerData.ideaReview));
} else if (workerData.composition) {
  const { composedRoadmaps } = await import('./composition.js');
  parentPort.postMessage(composedRoadmaps(workerData.composition, workerData.held));
} else if (activity) {
  const { readActivity } = await import('../roadmap-activity.js');
  const { readPrograms } = await import('../job-life.js');
  parentPort.postMessage(readActivity(root, activity, undefined, undefined, readPrograms()));
} else parentPort.postMessage(root ? capture(root) : readRevisions(path, head));
