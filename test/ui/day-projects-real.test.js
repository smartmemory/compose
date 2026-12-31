/**
 * day-projects-real.test.js — COMP-DAY-PROJECTS-LIST-1 note 3 (COUNT = LIST) against the REAL stamp index and the REAL
 * project model on this machine, read-only (the same builders the server runs: lib/unit-index.js, server/project-model.js).
 * For today and for the week, every row's count equals the blocks left after focusing that row, project rows plus
 * Unassigned sum to All, and no block is dropped. Skipped where the stamp files or the host config are absent (CI).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { buildUnitIndex } from '../../lib/unit-index.js';
import { resolveProcessSources } from '../../server/process-routes.js';
import { readProjects } from '../../server/project-model.js';
import { besideCheckoutFile, checkoutRepoFile } from '../helpers/smart-memory-checkout.js';
import { buildLookData, projectsFrom, projectRows, projectView, itemsFor, quietFor } from '../../src/components/cockpit/ops/lookData.js';

const folderOf = (file, up) => (file ? join(file, up) : '');
const queues = process.env.COMPOSE_PROCESS_QUEUES_DIR || folderOf(checkoutRepoFile('queues', 'main-units.json'), '..');
const HOST = process.env.COMPOSE_PROJECTS_HOST || folderOf(besideCheckoutFile('compose', '.compose', 'compose.json'), '../..');
const real = queues && HOST && existsSync(queues) && existsSync(join(HOST, '.compose/compose.json'));
const src = resolveProcessSources({ ...process.env, ...(real && { COMPOSE_PROCESS_QUEUES_DIR: queues }) });

describe.skipIf(!real)('projects list on the real stamp index (COMP-DAY-PROJECTS-LIST-1 note 3)', () => {
  it('each row count equals the blocks shown after focusing it, today and this week', async () => {
    const index = await buildUnitIndex({ queuesDir: src.queuesDir, extra: src.extra, warn: () => {} });
    const model = readProjects(HOST, [...new Set(index.units.map((u) => u.lane))]);
    const projects = projectsFrom({ model, error: null });
    expect(projects.status).toBe('ok');
    const data = buildLookData(index, { projects });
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
      out.push(`${day}: All ${list.all} | ${list.rows.map((r) => `${r.label} ${r.count}${r.modules.length ? ` (${r.modules.map((m) => `${m.label} ${m.count}`).join(', ')})` : ''}`).join(' | ')} | Unassigned ${list.unassigned.count}`);
    }
    console.log(`[projects-real] ${out.join('\n[projects-real] ')}`);
  }, 60_000);
});
