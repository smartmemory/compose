// Render the actual comparison against a saved reference and disposable source records.
// === 1. Imports ===
import React from 'react';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { waveProject } from '../helpers/wave-project.js';
import { catalog } from '../../src/components/roadmap/reader/model.js';
import { Moves } from '../../src/components/roadmap/reader/WaveSimulation.jsx';
import { waveScenario, waveReference, compareWaves } from '../../src/components/roadmap/reader/waveScenario.js';

// === 2. Real roadmap source ===
const load = createRequire(join(process.cwd(), 'package.json'));
const { checkedPlan } = load('./lib/roadmap-reader/plan-contract.js');
const { composedRoadmaps } = load('./lib/roadmap-reader/composition.js');
const { projectRoadmap } = load('./lib/roadmap-reader/relationships.js');
const { capture } = load('./lib/roadmap-reader/snapshot.js');

// Every rerender reads its own checked graph and projects records from the same revision.
function read(root, machine, observations = []) {
  const family = composedRoadmaps([{ id: 'test-waves', root }]);
  const graph = checkedPlan(family);
  const data = { ...projectRoadmap(capture(root, { readOnly: true }).data), sourceRevision: family.workspaces[0].sourceRevision };
  const ctx = { data, route: { selection: 'target', target: 'SHIP-1' },
    observations: { rows: observations }, index: catalog(data.features) };
  const view = waveScenario(ctx, { graph, family, workers: 2, machine });
  return { view, saved: waveReference(view, ctx) };
}

// === 3. Display acceptance ===
it('keeps held and downstream items visible without a removal or lost link, separately from the slot limit', t => {
  const files = waveProject();
  t.onTestFinished(files.close);
  const { saved } = read(files.root, 2);
  files.change('API-1', { release: 'hold' });
  const snapshot = files.state();
  const { view } = read(files.root, 1);
  const changes = compareWaves(saved, view);
  const out = render(<Moves changes={changes} />);
  expect(screen.getByText('Machine slots · 2 → 1')).toBeTruthy();
  const summary = screen.getByText(/2 retained/);
  expect(summary.textContent).toContain('0 removed');
  fireEvent.click(summary);
  expect(screen.getByText('API-1').closest('p').textContent).toContain('Wave 2 → On hold');
  expect(screen.getByText('SHIP-1').closest('p').textContent).toContain('Wave 3 → Blocked');
  expect(out.container.textContent).not.toMatch(/no longer needs|Only in the reference/);
  expect(out.container.querySelector('button')).toBeNull();
  expect(files.state()).toEqual(snapshot);
});

it('keeps completed inputs, running members and uncertain identities without retaining launch or worker data', t => {
  const files = waveProject();
  t.onTestFinished(files.close);
  const initial = read(files.root, 2);
  files.change('BASE-1', {}, { status: 'COMPLETE' });
  const running = read(files.root, 2, [{ current: true, feature: 'API-1', state: 'running', job: 'private-worker' }]);
  expect(JSON.stringify(running.saved)).not.toMatch(/private-worker|entries|receipt/);
  const out = render(<Moves changes={compareWaves(initial.saved, running.view)} />);
  expect(screen.getByText('BASE-1').closest('p').textContent).toContain('Complete');
  expect(screen.getByText('API-1').closest('p').textContent).toContain('Running');
  files.change('API-1', {}, { depends_on: ['UNKNOWN-1'] });
  const missing = read(files.root, 2);
  out.rerender(<Moves changes={compareWaves(running.saved, missing.view)} />);
  expect(screen.getByText(/Membership unconfirmed/).textContent).toContain('UNKNOWN-1');
  expect(out.container.textContent).toContain('0 removed');
});
