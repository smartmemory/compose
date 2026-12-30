// Two projects, one portfolio and one code repeated in both. All writes stay in the fixture.
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { composedRoadmaps } from '../../lib/roadmap-reader/composition.js';
import { saveProposal } from '../../lib/planning-proposals.js';
import { roadmapService } from '../../lib/roadmap-service.js';
import { journal } from '../../lib/roadmap-journal.js';

export const workspace = 'test-filing';
export const feature = (project, work) => ({ workspace, project, work });
const target = feature('app', 'SHOW-1');
const producer = feature('data', 'READ-1');
const consumer = feature('app', 'CARD-1');

export function filingProject(t, sandbox) {
  const root = realpathSync(sandbox?.ws ?? mkdtempSync(join(tmpdir(), 'test_compose_filing_')));
  const saved = process.env.COMPOSE_ROADMAP_POLICY;
  t.after(() => {
    if (saved === undefined) delete process.env.COMPOSE_ROADMAP_POLICY;
    else process.env.COMPOSE_ROADMAP_POLICY = saved;
    if (!sandbox) rmSync(root, { force: true, recursive: true });
  });
  const owners = ['app', 'data'];
  const policy = { root, workspace, actor: 'reviewer', projects: {} };
  const file = (project, code) => join(root, project, 'docs/features', code, 'feature.json');
  const write = (project, code, updates = {}) => {
    mkdirSync(join(file(project, code), '..'), { recursive: true });
    writeFileSync(file(project, code), JSON.stringify({ code, level: 'feature', description: project + ' ' + code,
      status: 'PLANNED', links: [], commitment: 'backlog', ...updates }));
  };
  mkdirSync(join(root, '.compose'), { recursive: true });
  const config = join(root, '.compose/compose.json');
  writeFileSync(config, JSON.stringify({ ...(sandbox && JSON.parse(readFileSync(config))), workspaceId: workspace }));
  const products = owners.map(id => ({ id, root: id }));
  writeFileSync(join(root, '.compose/roadmap-portfolio.json'), JSON.stringify({ version: 1, products }));
  for (const id of owners) {
    policy.projects[id] = { records: id + '/docs/features' };
    write(id, 'BASE-1');
  }
  write('app', 'SHOW-1', { priority: 'P1', links: [{ kind: 'depends_on', to_code: 'BASE-1', note: 'Keep me' }] });
  process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify(policy);
  const graph = () => composedRoadmaps([{ id: workspace, root }]);
  return { root, policy, graph, file, write,
    read: (project, code) => JSON.parse(readFileSync(file(project, code), 'utf8')),
    events: () => journal(root).events,
    save: content => saveProposal(root, { content, source: graph().revision, request: randomUUID() }, 'planner', graph),
    preview: cmd => roadmapService(root, 'preview', cmd),
    apply: (cmd, digest) => roadmapService(root, 'apply', { ...cmd, digest }),
  };
}

export const weekly = {
  name: 'Weekly summary', brief: 'Use the same reviewed weekly totals.', target, workers: 2, machine: 1,
  items: [
    { id: consumer, title: 'Show the totals', needs: [producer] },
    { id: producer, title: 'Make the totals', remainingMinutes: 35, needs: [feature('data', 'BASE-1')] },
  ],
  outputs: [
    { producer, consumer, name: 'Weekly totals', check: 'Count a repeated event only once.' },
    { producer: consumer, consumer: target, name: 'Card', check: 'Show all seven days.' },
  ],
};

export const filing = ({ id, revision }, project) => ({ workspace, project, code: target.work, revision,
  operation: 'file-proposal', values: { proposal: id }, reason: 'Reviewed weekly summary', request: randomUUID() });
