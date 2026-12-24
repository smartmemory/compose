import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const model = { configured: true, projects: [{ name: 'suite', label: 'Suite', modules: [{ name: 'billing' }], lanes: [] }] };
const openProjectGraph = vi.fn();
const graph = { project: 'suite', items: [{ id: 'a', module: 'billing' }, { id: 'b', module: 'reports' }], connections: [], focus: { modules: [] } };
vi.mock('../../src/lib/fleetProjects.js', async original => ({
  ...await original(), useProjectModel: () => ({ model, error: null }), openProjectGraph, fetchProjectGraph: async () => graph,
}));
vi.mock('../../src/components/vision/GraphView.jsx', () => ({ default: ({ items }) => <p>{items.map(i => i.id).join()}</p> }));

const { useIdeaboxStore } = await import('../../src/components/vision/useIdeaboxStore.js');
const { default: IdeaConnections } = await import('../../src/components/vision/IdeaConnections.jsx');
const { default: ProjectGraphView } = await import('../../src/components/vision/ProjectGraphView.jsx');

const one = { id: 'IDEA-1', title: 'One', status: 'NEW', revision: 'a'.repeat(64) };
const two = { id: 'IDEA-2', title: 'Two', status: 'NEW', revision: 'b'.repeat(64) };
afterEach(cleanup);

test('a duplicate is chosen from the known ideas and saved with the version on screen', async () => {
  const markDuplicate = vi.fn(async () => {});
  useIdeaboxStore.setState({ ideas: [one, two, { ...two, id: 'IDEA-3', duplicateOf: 'IDEA-2' }], killed: [], markDuplicate });
  const { container } = render(<IdeaConnections idea={one} workspace="w" />);
  fireEvent.click(screen.getByText('This is a duplicate'));
  expect([...container.querySelectorAll('option')].map(o => o.value)).toEqual(['IDEA-2 · Two']);
  const field = screen.getByLabelText('Which idea says the same');
  fireEvent.change(field, { target: { value: 'IDEA-3' } });
  expect(screen.getByText('Save as duplicate').disabled).toBe(true);
  fireEvent.change(field, { target: { value: 'IDEA-2 · Two' } });
  fireEvent.click(screen.getByText('Save as duplicate'));
  await waitFor(() => expect(markDuplicate).toHaveBeenCalledWith(one, 'IDEA-2'));
});

test('both sides link to each other, and the duplicate can be undone', async () => {
  const onSelect = vi.fn();
  const unmarkDuplicate = vi.fn(async () => { throw Error('The idea changed.'); });
  const marked = { ...one, duplicateOf: 'IDEA-2' };
  useIdeaboxStore.setState({ ideas: [marked], killed: [two], unmarkDuplicate });
  const { rerender } = render(<IdeaConnections idea={marked} workspace="w" onSelect={onSelect} />);
  const link = screen.getByText('IDEA-2 · Two');
  expect(link.getAttribute('href')).toBe('?view=ideabox&ideaWorkspace=w&idea=IDEA-2');
  fireEvent.click(link);
  expect(onSelect).toHaveBeenCalledWith('IDEA-2');
  fireEvent.click(screen.getByText('Not a duplicate'));
  expect((await screen.findByRole('alert')).textContent).toBe('The idea changed.');
  rerender(<IdeaConnections idea={{ ...two, duplicates: ['IDEA-1', 'IDEA-9'] }} workspace="w" onSelect={onSelect} />);
  expect(screen.getByText('IDEA-1 · One').tagName).toBe('A');
  expect(screen.getByText('IDEA-9 · not found in this project').tagName).toBe('P');
  expect(screen.queryByText('This is a duplicate')).toBeNull();
});

test('the module can be set and followed, and opens that module alone', async () => {
  const updateIdea = vi.fn(async () => {});
  useIdeaboxStore.setState({ ideas: [one], killed: [], updateIdea });
  const { rerender } = render(<IdeaConnections idea={one} workspace="w" />);
  fireEvent.click(screen.getByText('Choose a module'));
  fireEvent.change(screen.getByLabelText('Module or feature'), { target: { value: 'billing' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(updateIdea).toHaveBeenCalledWith(one, { mapsTo: 'billing' }));
  rerender(<IdeaConnections idea={{ ...one, mapsTo: 'billing, COMP-1' }} workspace="w" />);
  fireEvent.click(await screen.findByText('billing · Suite'));
  expect(openProjectGraph).toHaveBeenCalledWith('suite', 'module:billing');
  expect(screen.getByText('COMP-1').hasAttribute('data-no-target')).toBe(true);
  cleanup();
  render(<ProjectGraphView project="suite" lane="module:billing" model={model} />);
  expect(await screen.findByText('a')).toBeTruthy();
});
