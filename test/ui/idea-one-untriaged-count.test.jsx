/** C9-G03-1: an idea set aside or promoted is not "untriaged", on the board or in any count. */
import React from 'react';
import { afterEach, expect, test } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';

const { useIdeaboxStore } = await import('../../src/components/vision/useIdeaboxStore.js');
const { default: IdeaboxView } = await import('../../src/components/vision/IdeaboxView.jsx');
const { default: MobileIdeaCard } = await import('../../src/mobile/components/IdeaCard.jsx');

const idea = (id, more) => ({ id, title: 'Title ' + id, status: 'NEW', priority: '—', tags: [], discussion: [], ...more });
const ASIDE = idea('IDEA-2', { status: 'DEFERRED', setAside: { reason: 'Later', date: '2026-12-26' } });
const SHIPPED = idea('IDEA-3', { status: 'PROMOTED (→ RD-1)', promotedTo: 'RD-1' });
afterEach(cleanup);

test('the Untriaged lane holds only what needs triage; the others stay readable under their own name', () => {
  useIdeaboxStore.setState({ ideas: [idea('IDEA-1'), ASIDE, SHIPPED], killed: [], hydrate: async () => {}, loading: false, error: null });
  render(<IdeaboxView />);
  const lane = screen.getByRole('group', { name: 'Untriaged' });
  expect(within(lane).queryByText('Title IDEA-2')).toBeNull();
  expect(within(lane).queryByText('Title IDEA-3')).toBeNull();
  expect(within(lane).getByText('(1)')).toBeTruthy();
  expect(screen.getByText('1 untriaged')).toBeTruthy();
  const aside = screen.getByTestId('ideas-deferred');
  expect(aside.textContent).toContain('Deferred (1)');
  expect(within(aside).getByText('deferred')).toBeTruthy();
  expect(within(aside).queryByText('untriaged')).toBeNull();
  expect(screen.getByTestId('ideas-promoted').textContent).toContain('Title IDEA-3');
});

test('the phone card calls a set-aside idea Deferred', () => {
  const { container } = render(<MobileIdeaCard idea={ASIDE} />);
  expect(container.textContent).toContain('Deferred');
  expect(container.textContent).not.toContain('Untriaged');
});
