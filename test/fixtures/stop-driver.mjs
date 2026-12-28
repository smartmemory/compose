// A small program that stands in for a build's own process: it owns the record and writes its own end.
// node stop-driver.mjs <data folder> <feature> <slow|ignore|silent|hung-after-end>
import { writeActiveBuild } from '../../lib/build.js';

const [, , dataDir, featureCode, mode] = process.argv;
const base = { featureCode, mode: 'feature', status: 'running', startedAt: new Date().toISOString(), currentStepId: 'implement' };
const end = () => writeActiveBuild(dataDir, { ...base, status: 'aborted', completedAt: new Date().toISOString() });
let asked = 0;
process.on('SIGTERM', () => {
  asked += 1;
  if (mode === 'ignore') return;
  if (mode === 'silent') process.exit(1);
  if (mode === 'hung-after-end' && asked > 1) process.exit(0);
  end();
  if (mode === 'slow') setTimeout(() => process.exit(0), 6000);
});
setInterval(() => {}, 1000);
writeActiveBuild(dataDir, { ...base });
console.log('ready');
