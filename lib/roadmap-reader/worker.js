// Keep parsing, git and filesystem walks off the cockpit event loop.
import { parentPort, workerData } from 'node:worker_threads';
import { capture } from './snapshot.js';
import { readRevisions } from './history.js';

const { root, path, head } = workerData;
parentPort.postMessage(root ? capture(root) : readRevisions(path, head));
