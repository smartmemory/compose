import React from 'react';
import { it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { catalog, match } from '../../src/components/roadmap/reader/model.js';
import { EvidenceMatches } from '../../src/components/roadmap/reader/EvidenceMatches.jsx';

afterEach(cleanup);
const feature = {
  id: 'core:AUTH-1',
  parent: 'login',
  title: 'Access',
  aliases: ['AUTH-1a'],
  status: 'PLANNED',
  depends_on: [],
};
const other = { ...feature, id: 'api:AUTH-1', parent: 'services' };
const archive = {
  ...feature,
  id: 'api:OLD-1',
  title: 'Archived receipt',
  status: 'COMPLETE',
  archived: true,
  aliases: [],
};
const data = {
  features: [feature, other],
  references: [archive],
  blocks: [{ id: 'login', title: 'Login evidence' }],
  tasks: [
    {
      id: 'T-1',
      parent: feature.id,
      units: ['UNIT-7'],
      title: 'Record receipt',
      status: 'COMPLETE',
      decision: 'candidate',
    },
    { id: 'T-2', parent: 'absent', title: 'Missing receipt' },
  ],
  skipped: [{ line: 32, id: 'BAD-1', reason: 'Duplicate', text: 'Entry receipt' }],
};

it('keeps ambiguous aliases searchable but never silently chooses a project', () => {
  const index = catalog(data.features);
  expect(index.resolve('AUTH-1a')).toBeUndefined();
  expect(index.resolve(other.id)).toBe(other);
  expect(data.features.filter((row) => match(row, 'AUTH-1a'))).toHaveLength(2);
  expect(catalog([{ ...feature, aliases: ['AUTH-1a', 'AUTH-1a'] }]).resolve('AUTH-1a').id).toBe(feature.id);
});

it('distinguishes supporting evidence and leaves excluded and unbound rows inspectable', () => {
  let route;
  render(
    <EvidenceMatches
      data={data}
      route={{ q: 'receipt' }}
      index={catalog([...data.features, archive])}
      go={(r) => {
        route = r;
      }}
    />,
  );
  expect(screen.getByText(/Task evidence · 2/)).toBeTruthy();
  expect(screen.getByText(/Archived prerequisites · 1/)).toBeTruthy();
  expect(screen.getByText(/Excluded entries · 1/)).toBeTruthy();
  expect(screen.getByText(/Missing receipt/)).toBeTruthy();
  expect(screen.getByText(/Duplicate/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /T-1.*Record receipt/ }));
  expect(route.item).toBe(feature.id);
  fireEvent.click(screen.getByRole('button', { name: /OLD-1.*Archived receipt/ }));
  expect(route.item).toBe(archive.id);
});

it('searches linked unit IDs, honors group and status constraints and keeps evidence read-only', () => {
  const props = { data, index: catalog([...data.features, archive]) };
  const view = render(<EvidenceMatches {...props} route={{ q: 'unit-7', group: 'login', status: 'PLANNED' }} />);
  expect(screen.getByText(/Possible match only/)).toBeTruthy();
  view.rerender(<EvidenceMatches {...props} route={{ q: 'receipt', group: 'services' }} />);
  expect(screen.queryByText(/Task evidence|Excluded entries|Archived prerequisites/)).toBeNull();
  view.rerender(<EvidenceMatches {...props} route={{ q: 'receipt', status: 'BLOCKED' }} />);
  expect(screen.queryByText(/Task evidence|Excluded entries|Archived prerequisites/)).toBeNull();
});

it('reopens a hidden evidence result beyond the first page on Back', () => {
  const original = history.state;
  const tasks = Array.from({ length: 8 }, (_, i) => ({ ...data.tasks[0], id: 'T-' + i }));
  try {
    history.replaceState({ reader: { key: 'found-task-T-7' } }, '');
    render(
      <EvidenceMatches data={{ ...data, tasks }} index={catalog(data.features)} route={{ q: 'receipt' }} hasFeatures />,
    );
    expect(screen.getByRole('button', { name: /T-7.*Record receipt/ })).toBeTruthy();
  } finally {
    history.replaceState(original, '');
  }
});

import RoadmapFindResults from '../../src/components/roadmap/RoadmapFindResults.jsx';

it('shows evidence-only Find hits outside the keyboard selection list', () => {
  const evidence = {
    archived: { total: 1, matches: [archive] },
    excluded: { total: 1, matches: data.skipped },
    unmatched: { total: 1, matches: [{ id: 'T-2', reason: 'Missing current feature' }] },
  };
  render(<RoadmapFindResults find={{ status: 'ok', q: 'receipt', body: { total: 0, matches: [], evidence } }} />);
  expect(screen.queryByText(/Nothing on the roadmap/)).toBeNull();
  expect(screen.getByText(/Archived receipt/)).toBeTruthy();
  expect(screen.getByText(/Duplicate/)).toBeTruthy();
  expect(screen.getByText(/Missing current feature/)).toBeTruthy();
  expect(screen.queryByRole('option')).toBeNull();
});
