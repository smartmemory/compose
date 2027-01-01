// Production reader, filing and plan routes over the two-project fixture, under Node's normal SDK resolution.
import { once } from 'node:events';
import express from 'express';
import { attachReader } from '../../server/roadmap-reader.js';
import { attachResearch } from '../../server/research.js';
import { attachRoadmapChanges } from '../../server/roadmap-changes.js';
import { replanProject } from './replan-project.js';
import { filing, weekly, workspace } from './filing-project.js';

const cleanups = [];
const p = replanProject({ after: fn => cleanups.push(fn) });
let proposal;
const approvers = (process.env.APPROVERS ?? 'app,data').split(',');
for (const [name, project] of Object.entries(p.policy.projects)) project.replan = { approve: approvers.includes(name) };
p.authorize(p.policy);
if (process.argv[2] === 'filed') {
  proposal = await p.save(weekly);
  for (const project of ['data', 'app']) {
    const command = filing(proposal, project);
    p.apply({ ...command, digest: p.preview(command).digest });
  }
}
const app = express();
app.use(express.json(), (req, res, next) => {
  req.workspace = { id: workspace, root: p.root };
  next();
});
attachReader(app);
attachRoadmapChanges(app);
const router = express.Router();
attachResearch(router);
app.use(router);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
process.stdin.on('end', () => {
  server.closeAllConnections();
  server.close();
  for (const fn of cleanups.reverse()) fn();
}).resume();
console.log(JSON.stringify({ origin: 'http://127.0.0.1:' + server.address().port, root: p.root, policy: p.policy,
  proposal: proposal && { id: proposal.id, revision: proposal.revision } }));
