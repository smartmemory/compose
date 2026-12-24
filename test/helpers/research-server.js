// The real research and Ideabox routes in a node process of their own, for UI tests: vitest resolves the SDK to source files that are not installed.
// Prints one line of JSON and lives until its input closes. GET /test/change edits the interview file.
import { researchProject, serve } from './research-project.js';
import { INTERVIEW } from './observation-project.js';
import { attachIdeaboxRoutes } from '../../server/ideabox-routes.js';

const project = await researchProject();
const host = await serve(project, { extra(app) {
  attachIdeaboxRoutes(app, { getProjectRoot: () => project.root, broadcastMessage() {} });
  app.get('/test/change', (_req, res) => { project.put(INTERVIEW, 'Other words'); res.json({}); });
} });
process.stdin.on('end', () => { host.close(); project.remove(); process.exit(0); }).resume();
process.stdout.write(JSON.stringify({ origin: host.origin, id: project.id, ideas: project.ideas, observation: project.observation, interview: INTERVIEW }) + '\n');
