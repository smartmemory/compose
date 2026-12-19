// Keep parsing, git and filesystem walks off the cockpit event loop.
import { parentPort, workerData } from 'node:worker_threads';
import { capture } from './snapshot.js';
import { readRevisions } from './history.js';

const { root, path, head, activity } = workerData;
if (activity) {
  const { readActivity } = await import('../roadmap-activity.js');
  parentPort.postMessage(readActivity(root, activity));
} else parentPort.postMessage(root ? capture(root) : readRevisions(path, head));
