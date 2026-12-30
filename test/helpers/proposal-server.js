// Run the production routes under Node's normal SDK resolution, like research-server.js.
import { once } from 'node:events';
import express from 'express';
import { attachReader } from '../../server/roadmap-reader.js';
import { attachResearch } from '../../server/research.js';
import { attachRoadmapChanges } from '../../server/roadmap-changes.js';

const app = express();
app.use(express.json(), (req, res, next) => {
  req.workspace = { id: 'test-waves', root: process.argv[2] };
  next();
});
attachReader(app);
attachRoadmapChanges(app);
const workspace = express.Router();
attachResearch(workspace);
app.use(workspace);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
process.stdin.on('end', () => { server.closeAllConnections(); server.close(); }).resume();
console.log(JSON.stringify({ origin: 'http://127.0.0.1:' + server.address().port }));
