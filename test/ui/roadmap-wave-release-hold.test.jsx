/** A04 F4: an item on release hold stood in a proposed wave with a small label. It is left out and the page says why. */
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';

const live = { reading: { entries: [], complete: true }, planned: 3, free: null, slots: { free: null, gap: 'Slot reading unavailable' }, busy: [], seats: [], refresh() {} };
vi.mock('../../src/components/roadmap/reader/useExecution.js', () => ({ useExecution: () => live }));
vi.mock('../../src/components/roadmap/reader/WaveSeats.jsx', () => ({ WaveSeats: () => null }));
vi.mock('../../src/components/roadmap/reader/QuotaDetail.jsx', () => ({ QuotaDetail: () => null }));
const { Execution } = await import('../../src/components/roadmap/reader/Execution.jsx');
const { catalog } = await import('../../src/components/roadmap/reader/model.js');

const row = (id, extra = {}) => ({ id, title: 'Item ' + id, status: 'PLANNED', commitment: 'active', depends_on: [], ...extra });
afterEach(cleanup);

it('keeps a held item and what waits for it out of the waves and names the reason', () => {
  const features = [
    row('PL-5', { planningFactors: { version: 1, release: 'hold' } }),
    row('PL-6', { depends_on: ['PL-5'] }),
    row('PL-7'),
    row('PL-8', { status: 'BLOCKED' }),
  ];
  render(
    <Execution
      data={{ workspace: 'desk', project: 'desk', features }} index={catalog(features)} route={{ selection: 'active' }} go={() => {}}
      observations={{ rows: [], last: { coverage: 'complete' }, refresh() {} }} handoffs={{ refresh() {} }}
    />,
  );
  const waves = screen.getByLabelText('Proposed execution waves');
  expect(waves.textContent).toContain('Item PL-7');
  expect(waves.textContent).not.toMatch(/PL-5|PL-6/);
  const out = within(screen.getByText(/left out of the waves/).closest('details'));
  expect(out.getByText(/^3 left out/).textContent).toContain('2 on or behind a release hold, 1 blocked and 0 need review');
  expect(out.getByText('On release hold').closest('button').textContent).toContain('PL-5 · Item PL-5');
  expect(out.getByText('Waits for PL-5, which is on release hold').closest('button').textContent).toContain('PL-6');
  expect(screen.getByText(/4 in scope/).textContent).toContain('3 held');
});
