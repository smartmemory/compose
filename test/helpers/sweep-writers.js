// Disposable projects only. The same three selected rows can appear as a
// table, sections or both. The fourth record was already complete at review.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { put, read } from './build-work.js';
import { planBuildAll } from '../../lib/build-all-plan.js';
import { capture } from '../../lib/roadmap-reader/snapshot.js';
import { entryEnd } from '../../lib/roadmap-entry-read.js';
import { buildAllPayload } from '../../src/components/cockpit/buildAllGsdControlState.js';
import { reviewedRecord } from '../../lib/build-all-source.js';

const selected = ['TEST-1', 'TEST-2', 'TEST-3'];
export const layouts = ['table', 'sections', 'in phase', 'table plus sections', 'named phases'];
export const folder = code => 'docs/features/' + code;
export const load = (cwd, code) => JSON.parse(read(cwd, folder(code) + '/feature.json'));
export const save = (cwd, code, data) => put(cwd, folder(code) + '/feature.json', JSON.stringify(data) + '\n');
const words = code => 'Work on ' + code;
const phaseName = code => code + ' — ' + words(code) + ' (' + code + ')';

function document({ layout, started, offList }) {
  const codes = offList ? selected : [...selected, 'OLD-1'];
  const status = code => code === 'OLD-1' ? 'COMPLETE' : started ? 'IN_PROGRESS' : 'PLANNED';
  const table = ['| # | Feature | Item | Status |', '|---|---|---|---|', ...codes.map((code, i) =>
    '| ' + (i + 1) + ' | ' + code + ' | ' + words(code) + ' | ' + status(code) + ' |')].join('\n');
  const sections = codes.map(code => {
    const heading = layout === 'named phases' ? '## ' + phaseName(code) + ' — ' + status(code)
      : '### ' + code + ' — ' + words(code);
    return [heading, '**Status:** ' + status(code), 'Notes for ' + code, ''].join('\n');
  }).join('\n');
  return ['# Roadmap', ...(['sections', 'named phases'].includes(layout) ? [] : ['## Now']),
    ...(['table', 'table plus sections'].includes(layout) ? [table] : []), ...(layout === 'table' ? [] : [sections])].join('\n\n') + '\n';
}

export function writerProject(t, shape) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_writers_')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  put(cwd, '.compose/compose.json', JSON.stringify({ workspaceId: 'sample', paths: { roadmap: 'ROADMAP.md',
    features: 'docs/features' }, capabilities: { guard: false } }));
  put(cwd, 'ROADMAP.md', document(shape));
  for (const code of [...selected, 'OLD-1']) {
    save(cwd, code, { code, status: code === 'OLD-1' ? 'COMPLETE' : 'PLANNED',
      description: (shape.reworded ? 'Revised **scope** for ' : 'Work on ') + code,
      phase: shape.moved ? 'Elsewhere' : shape.layout === 'named phases' ? phaseName(code) : 'Now',
      ...(shape.filed && { source: 'roadmap-narrative' }),
      ...(code === 'TEST-2' && { depends_on: ['OLD-1'] }) });
  }
  const confirmation = buildAllPayload(planBuildAll({ cwd }));
  const plan = planBuildAll({ cwd, ...confirmation });
  return { cwd, confirmation, plan };
}

// Keep the inputs with their names, so a failing case shows what moved
// even after the temporary files have been removed.
export function observations(cwd, plan = planBuildAll({ cwd })) {
  const { data, lines } = capture(cwd);
  const features = new Map(data.features.map(f => [f.id, f]));
  const rows = new Map(plan.entries.map(r => [r.code, r]));
  const inputs = code => {
    const row = rows.get(code), f = features.get(code), start = f?.source?.line - 1;
    const { 'feature.json': raw, ...documents } = f?.files ?? {};
    const section = start >= 0 && !f.source.table ? lines.slice(start, entryEnd(lines, start)).join('\n') : null;
    return {
      projectRoot: cwd, workspace: data.workspace, roadmap: realpathSync(join(cwd, 'ROADMAP.md')),
      folder: realpathSync(join(cwd, 'docs/features')), sourceId: row?.sourceId, project: row?.project, code: row?.code,
      record: reviewedRecord(load(cwd, code)), recordRevision: row?.recordRevision, needs: row?.needs,
      order: plan.sweep?.order.get(code), description: row?.description, status: row?.status, sourceStatus: row?.sourceStatus,
      documents, section, prerequisites: row?.needs.map(id => inputs(id)),
    };
  };
  return new Map(selected.map(code => [code, inputs(code)]));
}
