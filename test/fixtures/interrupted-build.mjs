// node interrupted-build.mjs <project> <unseen|seen>: a build that gets Ctrl-C after another build took its place in the record.
import { join } from 'node:path';
import { runBuild, writeActiveBuild } from '../../lib/build.js';
import { fakeBuildStratum } from '../helpers/build-stratum-fixture.js';

const [, , cwd, end] = process.argv;
const stratum = fakeBuildStratum({
  plan: () => ({ status: 'ready', runId: 'flow-1', ready: [{ id: 'work', agent: 'claude', do: 'stub', attempt: 1, dispatchToken: 't' }] }),
  agentRun: () => {
    writeActiveBuild(join(cwd, '.compose/data'), { featureCode: 'TWO-2', flowId: 'two', mode: 'bug', status: 'running' });
    process.kill(process.pid, 'SIGINT');
    return new Promise(() => { setInterval(() => {}, 1000); });
  },
});
stratum.flowCancel = () => (end === 'seen' ? Promise.resolve({ status: 'cancelled', flowSettled: true }) : new Promise(() => {}));
await runBuild('ONE-1', { cwd, mode: 'bug', template: 'bug-fix', stratum, skipTriage: true, description: 'x' });
