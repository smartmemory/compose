import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen, within, fireEvent } from '@testing-library/react';
import { Navigation } from '../../src/overview/Navigation.jsx';
import { suggestedName } from '../../src/components/cockpit/useSavedViews.js';
import { parseUrl } from '../../lib/url-state.js';

afterEach(() => { cleanup(); history.replaceState(null, '', '/'); });

describe('the shared suite navigation', () => {
  it('groups the primary destinations in order and keeps secondary tools accessible', () => {
    const opened = [];
    const go = value => opened.push(value);
    render(<Navigation page="home" onNavigate={go} go={go} filter={go} onOpenRooms={() => go('rooms')} />);
    const labels = name => within(screen.getByRole('navigation', { name })).getAllByRole('button').map(el => el.textContent);
    expect(labels('Operations')).toEqual(['Monitor', 'Flow', 'Review', 'Fleet', 'Learning']);
    expect(labels('Lifecycle')).toEqual(['Projects', 'Research & ideas', 'Product planning', 'Roadmap', 'Dependencies', 'History', 'Delivery', 'Learning loop']);
    expect(labels('Applications')).toEqual(['Stratum', 'Cadence', 'Wiki', 'Agent workspace']);
    expect(labels('Tools')).toEqual(['Day', 'Decisions', 'Queue', 'Fleet tools', 'Library', 'Settings', 'All rooms']);
    for (const name of ['Flow', 'Review', 'Fleet', 'Stratum', 'Cadence', 'Wiki', 'Day', 'Queue', 'Settings', 'All rooms']) {
      fireEvent.click(screen.getByRole('button', { name }));
    }
    expect(opened).toEqual(['all', 'validate', 'capacity', 'stratum', 'cadence', 'wiki', 'day', 'queue', 'settings', 'rooms']);
    expect(screen.getByRole('button', { name: 'History' }).disabled).toBe(true);
  });

  it('uses the active workspace and writes one address per jump, even within a room', () => {
    history.replaceState(null, '', '/?view=roadmap-map&rm=old&rm_item=DUP-1&rm_tab=list');
    render(<Navigation activeView="roadmap-map" workspaceId="active" onNavigate={() => {}} />);
    const open = name => fireEvent.click(screen.getByRole('button', { name }));
    const before = history.length;
    open('Product planning');
    const params = () => new URLSearchParams(location.search);
    expect(params().get('rm')).toBe('active');
    expect(params().has('rm_item')).toBe(false);
    expect(params().get('rm_tab')).toBe('grooming');
    open('History');
    expect(params().get('rm_tab')).toBe('history');
    expect(history.length).toBe(before + 2);
    open('Learning loop');
    expect(params().get('learnSection')).toBe('lessons');
    open('Learning');
    expect(params().has('learnSection')).toBe(false);
    open('Agent workspace');
    expect(parseUrl(location.search, '', null)).toMatchObject({ view: 'sessions', pane: 'sessions' });
  });
});

it('pins questions separately from review and routes directly to the waiting list', () => {
  const opened = [];
  render(<Navigation page="home" data={{ decisions: ['A', 'B'] }} onNavigate={v => opened.push(v)} go={v => opened.push(v)} />);
  const ask = screen.getByRole('button', { name: /Decisions waiting.*2/ });
  expect(within(screen.getByRole('navigation', { name: 'Tools' })).queryByText('Decisions')).toBeNull();
  fireEvent.click(ask);
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  expect(opened).toEqual(['review', 'validate']);
});

it('marks the legacy agent address and keeps Fleet tools distinct, even after Learning loop', () => {
  history.replaceState(null, '', '/?view=sessions');
  const props = { onNavigate: () => {}, shell: { lastByRoom: { fleet: 'process' } } };
  const page = render(<Navigation {...props} current="room-fleet" activeView="sessions" />);
  const link = name => screen.getByRole('button', { name });
  expect(link('Agent workspace').getAttribute('aria-current')).toBe('location');
  expect(link('Fleet tools').hasAttribute('aria-current')).toBe(false);
  fireEvent.click(link('Learning loop'));
  page.rerender(<Navigation {...props} current="room-fleet" activeView="process" />);
  expect(link('Learning loop').hasAttribute('aria-current')).toBe(true);
  fireEvent.click(link('Fleet tools'));
  page.rerender(<Navigation {...props} current="room-fleet" activeView="sessions" />);
  expect(parseUrl(location.search, '', null)).toMatchObject({ view: 'sessions', pane: 'fleet' });
  expect(link('Fleet tools').getAttribute('aria-current')).toBe('page');
  expect(link('Agent workspace').hasAttribute('aria-current')).toBe(false);
});

it('suggests the same names shown on the rail without renaming existing saved places', () => {
  for (const [view, search, name] of [
    ['first', '', 'Monitor'], ['first', '?tab=storylines', 'Flow'], ['first', '?tab=capacity', 'Fleet'],
    ['sessions', '?view=sessions', 'Agent workspace'], ['sessions', '?view=sessions&pane=fleet', 'Fleet tools'], ['process', '?learnSection=lessons', 'Learning loop'],
    ['roadmap-map', '?rm_tab=history', 'History'], ['roadmap-map', '?rm_tab=grooming', 'Product planning'],
  ]) expect(suggestedName(view, search)).toBe(name);
  expect(suggestedName('design', '')).toBe('Delivery › Design');
});

it('keeps an unread Decisions link actionable with no misleading zero in the rail and drawer', () => {
  const opened = [];
  const nav = (drawer, decisions = []) => (
    <Navigation drawer={drawer} page="home" data={{ decisions, asksUnread: true }} onNavigate={() => {}} go={v => opened.push(v)} />
  );
  const screenNav = render(nav(false));
  for (const drawer of [false, true]) {
    screenNav.rerender(nav(drawer));
    const link = screen.getByRole('button', { name: /Decisions.*unavailable/i });
    expect(link.textContent).not.toContain('0');
    fireEvent.click(link);
    screenNav.rerender(nav(drawer, ['A']));
    expect(screen.getByRole('button', { name: /Decisions.*1.*partial/i })).toBeTruthy();
  }
  expect(opened).toEqual(['review', 'review']);
});
