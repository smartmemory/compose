/**
 * day-projects-real.test.js: COMP-DAY-PROJECTS-LIST-1 note 3 (COUNT = LIST) through the REAL stamp index and the REAL
 * project model (the same builders the server runs: lib/unit-index.js, server/project-model.js), on made-up stamp files and
 * projects in a folder this test makes. It reads no records of this computer and does not look for any.
 * For today and for the week, every row's count equals the blocks left after focusing that row, project rows plus
 * Unassigned sum to All, and no block is dropped.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { buildUnitIndex } from '../../lib/unit-index.js';
import { resolveProcessSources } from '../../server/process-routes.js';
import { readProjects } from '../../server/project-model.js';
import { makeRecordSandbox, requireSandboxPaths } from '../helpers/record-sandbox.js';
import { buildLookData, projectsFrom, projectRows, projectView, itemsFor, quietFor } from '../../src/components/cockpit/ops/lookData.js';

const NOW = Date.parse('2026-11-04T12:00:00Z');
const TODAY = '2026-11-04T09:00:00Z';
const EARLIER = '2026-11-02T09:00:00Z';
const landed = (id, at) => ({ id, state: 'landed', landed_at: at });
const open = (id, at) => ({ id, state: 'review', author_done_at: at });

// lane -> units. Today: open units and today's landings. The week adds the blocks of earlier days.
const LANES = {
  app: [open('APP-1', TODAY), open('APP-2', EARLIER), landed('APP-3', TODAY), landed('APP-4', EARLIER)],
  api: [open('API-1', TODAY), landed('API-2', EARLIER)],
  docs: [landed('DOCS-1', TODAY)],
  stray: [open('STRAY-1', TODAY), landed('STRAY-2', EARLIER)],
};
const PROJECTS = {
  alpha: { name: 'alpha', label: 'Alpha', modules: [{ name: 'server', path: 'server' }], lanes: [{ id: 'app' }, { id: 'api', module: 'server' }] },
  beta: { name: 'beta', label: 'Beta', lanes: [{ id: 'docs' }] },
};

const json = (file, value) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(value)); };

/** The two folders the readers are given. A missing one is an error, never a search for this computer's own. */
function sources(env, root) {
  requireSandboxPaths(env, root, ['HOME', 'COMPOSE_PROCESS_QUEUES_DIR', 'COMPOSE_PROJECTS_HOST']);
  return { ...resolveProcessSources(env, env.COMPOSE_PROJECTS_HOST), host: env.COMPOSE_PROJECTS_HOST };
}

describe('projects list on the real stamp index (COMP-DAY-PROJECTS-LIST-1 note 3)', () => {
  const box = makeRecordSandbox('day-projects-');
  const env = {
    HOME: join(box.root, 'home'),
    COMPOSE_PROCESS_QUEUES_DIR: join(box.root, 'ops', 'queues'),
    COMPOSE_PROJECTS_HOST: join(box.root, 'host'),
    COMPOSE_PROCESS_EXTRA: '',
  };
  beforeAll(() => {
    for (const [lane, units] of Object.entries(LANES)) json(join(env.COMPOSE_PROCESS_QUEUES_DIR, `${lane}-units.json`), { units });
    const roots = Object.keys(PROJECTS).map((name) => join(box.root, name));
    json(join(env.COMPOSE_PROJECTS_HOST, '.compose', 'compose.json'), { projects: { roots } });
    for (const [name, project] of Object.entries(PROJECTS)) {
      json(join(box.root, name, '.compose', 'compose.json'), { project });
      for (const m of project.modules ?? []) mkdirSync(join(box.root, name, m.path), { recursive: true });
    }
  });
  afterAll(() => box.remove());

  it('stops with the name of a folder variable that is missing or outside the made folder', () => {
    for (const name of ['HOME', 'COMPOSE_PROCESS_QUEUES_DIR', 'COMPOSE_PROJECTS_HOST']) {
      expect(() => sources({ ...env, [name]: '' }, box.root)).toThrow(`${name} is not set`);
      expect(() => sources({ ...env, [name]: dirname(box.root) }, box.root)).toThrow(`${name} is not inside`);
    }
  });

  it('each row count equals the blocks shown after focusing it, today and this week', async () => {
    const src = sources(env, box.root);
    const warnings = [];
    const index = await buildUnitIndex({ queuesDir: src.queuesDir, extra: src.extra, now: NOW, warn: (w) => warnings.push(w) });
    expect(warnings).toEqual([]);
    const model = readProjects(src.host, [...new Set(index.units.map((u) => u.lane))]);
    const projects = projectsFrom({ model, error: null });
    expect(projects.status).toBe('ok');
    const data = buildLookData(index, { projects, now: NOW, offsetMin: 0 });
    const today = data.days.at(-1).date;
    const out = [];
    for (const day of [today, 'week']) {
      const items = itemsFor(data, day);
      const quiet = quietFor(data, day);
      const list = projectRows(items, quiet, data.projectOrder);
      const shown = (key) => { const v = projectView(data, key); return itemsFor(v, day).length + quietFor(v, day).length; };
      expect(list.unknown).toBe(0);
      expect(list.rows.reduce((n, r) => n + r.count, 0) + list.unassigned.count).toBe(list.all);
      for (const r of [...list.rows, list.unassigned]) {
        expect(shown(r.key), r.key).toBe(r.count);
        for (const m of r.modules) expect(shown(m.key), m.key).toBe(m.count);
      }
      out.push(`All ${list.all} | ${list.rows.map((r) => `${r.label} ${r.count}${r.modules.length ? ` (${r.modules.map((m) => `${m.label} ${m.count}`).join(', ')})` : ''}`).join(' | ')} | Unassigned ${list.unassigned.count}`);
    }
    // Today: the four open units and the two landed today. The week adds APP-4, API-2 and STRAY-2, and APP-2's block of 2 November.
    expect(out).toEqual([
      'All 6 | Alpha 4 (server 1) | Beta 1 | Unassigned 1',
      'All 10 | Alpha 7 (server 2) | Beta 1 | Unassigned 2',
    ]);
  });
});
