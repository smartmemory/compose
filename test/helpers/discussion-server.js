// The real discussion route in a node process of its own, for UI tests: vitest resolves the SDK to source files that are not installed.
// Prints one line of JSON and lives until its input closes. GET /test/edit edits the idea the ordinary way.
import { discussionProject, serve } from './discussion-project.js';
import { setPriority } from '../../lib/fluid/ideabox-ops.js';
import { openRecord } from '../../lib/records.js';

const project = await discussionProject();
const host = await serve(project, { extra(app) {
  app.get('/test/edit', async (_req, res) => { await setPriority(await project.context(), project.idea.id, 'P1'); res.json({}); });
  app.get('/test/old', (_req, res) => res.json(openRecord(project.dataDir, { kind: 'discussion', title: 'An old question', by: 'mira', keys: { subject: 'idea:' + project.idea.id } }).record));
  app.get('/test/gate', (_req, res) => res.json(host.store.gates.get('gate-1')));
} });
process.stdin.on('end', () => { host.close(); project.remove(); process.exit(0); }).resume();
process.stdout.write(JSON.stringify({ origin: host.origin, id: project.id, commit: project.commit, idea: project.idea, item: project.item, record: host.store.items.get(project.item.id) }) + '\n');
