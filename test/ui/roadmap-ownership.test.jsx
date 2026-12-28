import React from 'react';
import { it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { Scenario } from '../../src/components/roadmap/reader/ChangesForm.jsx';
import { BulkSelection } from '../../src/components/roadmap/reader/BulkEdit.jsx';
import { catalog } from '../../src/components/roadmap/reader/model.js';

afterEach(cleanup);
const parent = {
  id: 'app:ABC-1',
  project: 'app',
  code: 'ABC-1',
  title: 'Parent integration',
  status: 'PLANNED',
  depends_on: [],
};
const linked = {
  ...parent,
  id: 'app:ABC-2',
  code: 'ABC-2',
  title: 'Child milestone',
  ownershipHold: 'app:ABC-2 is owned by mobile. Open that workspace to make changes.',
};
const data = { features: [parent, linked], writableProjects: ['app'], workspace: 'suite' };

it('keeps local scenarios and drill-down available, reserving approval for owned work', () => {
  let route;
  const props = {
    data,
    index: catalog(data.features),
    go: (value) => {
      route = value;
    },
  };
  const view = render(<Scenario {...props} row={linked} />);
  expect(screen.getByText(/owned by mobile/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Preview change' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Trace current path' }));
  expect(route.item).toEqual(linked.id);
  view.rerender(<Scenario key={parent.id} {...props} row={parent} />);
  expect(screen.getByRole('button', { name: 'Preview change' })).toBeTruthy();
});

it('allows planning across owners and explains why a mixed selection cannot be edited', () => {
  const entries = data.features.map((row) => ({ row }));
  let route;
  render(
    <BulkSelection
      data={data}
      entries={entries}
      page={entries}
      route={{ picks: JSON.stringify(data.features.map((row) => row.id)) }}
      go={(value) => {
        route = value;
      }}
    >
      {(checkbox) => (
        <>
          {checkbox(parent)}
          {checkbox(linked)}
        </>
      )}
    </BulkSelection>,
  );
  expect(screen.getByText(/owned by mobile/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Bulk edit' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Plan selection' }));
  expect(JSON.parse(route.picks)).toEqual([parent.id, linked.id]);
});
