/** Ideas that could not be read are never counted as none. A list kept from an earlier reading still counts, a read empty one too. */
import React from 'react';
import { afterEach, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const { useIdeaboxStore } = await import('../../src/components/vision/useIdeaboxStore.js');
const { default: IdeaboxView } = await import('../../src/components/vision/IdeaboxView.jsx');
const { default: HomeSections } = await import('../../src/components/vision/HomeSections.jsx');
const { ItemsPanel } = await import('../../src/overview/RoomFrame.jsx');

const NONE = /No saved ideas yet|No ideas yet|0 saved ideas|0 untriaged|0 on board|\(0\)/;
const idea = { id: 'IDEA-1', title: 'One', status: 'NEW', priority: '—', tags: [], discussion: [] };
const at = (state) => useIdeaboxStore.setState({ ideas: [], killed: [], known: false, loading: false, error: null, hydrate: async () => {}, ...state });
const show = () => { render(<IdeaboxView />); fireEvent.click(screen.getByRole('button', { name: 'Analytics' })); return document.body.textContent; };
afterEach(cleanup);

test('a failed first reading counts nothing and says so', () => {
  at({ error: 'EACCES' });
  const text = show();
  expect(text).not.toMatch(NONE);
  expect(text).toContain('How many ideas there are is unknown.');
  expect(text).toContain('The ideas could not be read, so nothing is counted here.');
});

test('the second try does not show a zero while it reads', () => {
  at({ loading: true });
  expect(show()).not.toMatch(NONE);
});

test('a failed refresh keeps the count of the last reading', () => {
  at({ ideas: [idea], known: true, error: 'offline' });
  const text = show();
  expect(text).toContain('1 untriaged');
  expect(text).toContain('Workspace · 1 saved ideas');
});

test('a board that was read and is empty says so', () => {
  at({ known: true });
  const text = show();
  expect(text).toContain('0 untriaged');
  expect(text).toContain('No saved ideas yet.');
});

test('the filters of the items say that the ideas could not be read, and nothing when there are none', () => {
  const { rerender } = render(<ItemsPanel untriaged={null} />);
  expect(screen.getByTestId('items-untriaged').textContent).toBe('Ideas could not be read');
  rerender(<ItemsPanel untriaged={0} />);
  expect(screen.queryByTestId('items-untriaged')).toBeNull();
});

test('Home says that the ideas could not be read, and stays quiet when none waits', () => {
  const sections = { running: { builds: [], agents: [] }, recentBuilds: [] };
  const { rerender } = render(<HomeSections sections={sections} untriagedIdeas={null} />);
  expect(screen.getByTestId('home-ideas-link').textContent).toContain('The ideas could not be read');
  rerender(<HomeSections sections={sections} untriagedIdeas={0} />);
  expect(screen.queryByTestId('home-ideas-link')).toBeNull();
});
