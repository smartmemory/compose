import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PathView } from '../../src/overview/Paths.jsx';

afterEach(cleanup);

it('opens the same effort step from a row and a diagram and exposes links in cycles', () => {
  const pieces = ['design', 'build', 'review', 'fix', 'other'].map(id => ({ id, name: id, state: 'wait' }));
  const effort = { id: 'project', name: 'Project', pieces };
  const data = {
    efforts: [effort],
    edges: [['design', 'build'], ['fix', 'review'], ['review', 'fix']]
      .map(([from, to]) => ({ from, to, kind: 'depends_on' })),
  };
  const visits = [];
  const { container } = render(<PathView data={data} open={(step, parent) => visits.push([step.id, parent.id])} />);
  const button = name => screen.getByRole('button', { name });
  const arrow = container.querySelector('.canvas [marker-start]');
  expect(arrow.querySelector('title').textContent).toBe('build depends on design');
  expect(container.querySelector('[marker-end]')).toBeNull();
  expect(container.querySelectorAll('.canvas .node')).toHaveLength(2);
  fireEvent.click(container.querySelector('.canvas [data-step="build"]'));
  fireEvent.click(button('List'));
  expect(button(/build After design/).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(button(/build After design/));
  expect(screen.getByText(/Cannot order 2/)).toBeTruthy();
  fireEvent.click(button(/review After fix/));
  expect(visits).toEqual([['build', 'project'], ['build', 'project'], ['review', 'project']]);
  expect(container.querySelectorAll('.pathRows [data-step]')).toHaveLength(5);
});
