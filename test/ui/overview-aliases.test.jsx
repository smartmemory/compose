/**
 * overview-aliases.test.jsx — COMP-OVERVIEW-1 plan section 2: the retired Briefing, Map and Storylines links, App level.
 * A saved `?view=first&tab=briefing|map|storylines` link opens its replacement (home, Dependencies, Work); the URL is
 * rewritten in place on entry and on Back or Forward (other params kept, no history step added), so Back leaves the
 * destination in one action. An alias link ends on exactly the URL its replacement's link ends on: the shell's own load
 * normaliser (App.jsx COMP-COCKPIT-URL-SYNC-1, lib/url-state.js) keeps only Day's ribbon hash and drops `tab` off other
 * views, for every link; the host's rewrite itself keeps the hash (first-rooms.test.jsx). A deep link into another view
 * and an old `compose:firstTab` change nothing else.
 * fetch is mocked: no network, no live store.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, cleanup } from '@testing-library/react';

function mockFetch() {
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' }));
}

async function renderApp() {
  const { default: App } = await import('../../src/App.jsx');
  return render(<App />);
}

const pageOf = async () => (await screen.findByTestId('first-screen')).getAttribute('data-page');
const params = () => new URLSearchParams(window.location.search);
/** history.back() / forward() and the popstate they fire (jsdom traverses asynchronously). */
const traverse = (how) => act(() => new Promise((resolve) => {
  window.addEventListener('popstate', () => setTimeout(resolve, 0), { once: true });
  window.history[how]();
}));

describe('retired Overview page links (COMP-OVERVIEW-1 plan section 2)', () => {
  beforeEach(async () => {
    cleanup();
    localStorage.clear(); sessionStorage.clear();
    window.history.pushState({}, '', '/');
    const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
    useVisionStore.setState({ items: [], sessions: [], settings: {} });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockFetch();
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); window.history.pushState({}, '', '/'); });

  it('direct entry: tab=map opens Dependencies, rewritten in place to the URL a tab=plan link gives; reload keeps it', async () => {
    window.history.pushState({}, '', '/?view=first&tab=plan&keep=1#note');
    await renderApp();
    expect(await pageOf()).toBe('plan');
    const control = window.location.href;
    cleanup();
    window.history.pushState({}, '', '/?view=first&tab=map&keep=1#note');
    const before = window.history.length;
    await renderApp();
    expect(await pageOf()).toBe('plan');
    await waitFor(() => expect(params().get('tab')).toBe('plan'));
    expect(params().get('keep')).toBe('1');
    expect(params().get('view')).toBe('first');
    expect(window.location.href).toBe(control);
    expect(window.history.length).toBe(before);
    cleanup();
    const url = window.location.href;
    await renderApp();
    expect(await pageOf()).toBe('plan');
    expect(window.location.href).toBe(url);
    expect(window.history.length).toBe(before);
  }, 30000);

  it('tab=briefing opens the home (the tab param dropped) and tab=storylines opens Work', async () => {
    window.history.pushState({}, '', '/?view=first&tab=briefing&keep=1');
    await renderApp();
    expect(await pageOf()).toBe('home');
    await waitFor(() => expect(params().has('tab')).toBe(false));
    expect(params().get('keep')).toBe('1');
    cleanup();
    window.history.pushState({}, '', '/?view=first&tab=storylines');
    await renderApp();
    expect(await pageOf()).toBe('work');
    await waitFor(() => expect(params().get('tab')).toBe('work'));
  }, 30000);

  it('Back leaves the destination in one action and Forward returns to it, already rewritten', async () => {
    window.history.pushState({}, '', '/?view=first&tab=capacity');
    window.history.pushState({}, '', '/?view=first&tab=storylines&keep=3');
    const before = window.history.length;
    await renderApp();
    expect(await pageOf()).toBe('work');
    await waitFor(() => expect(params().get('tab')).toBe('work'));
    await traverse('back');
    expect(params().get('tab')).toBe('capacity');
    await waitFor(async () => expect(await pageOf()).toBe('capacity'));
    await traverse('forward');
    expect(params().get('tab')).toBe('work');
    expect(params().get('keep')).toBe('3');
    await waitFor(async () => expect(await pageOf()).toBe('work'));
    expect(window.history.length).toBe(before);
  }, 30000);

  it('Back onto an entry that still names a retired page opens its replacement and rewrites that entry in place', async () => {
    window.history.pushState({}, '', '/?view=first&tab=map&keep=2');
    window.history.pushState({}, '', '/?view=first&tab=capacity');
    const before = window.history.length;
    await renderApp();
    expect(await pageOf()).toBe('capacity');
    await traverse('back');
    await waitFor(async () => expect(await pageOf()).toBe('plan'));
    await waitFor(() => expect(params().get('tab')).toBe('plan'));
    expect(params().get('keep')).toBe('2');
    expect(window.history.length).toBe(before);
    await traverse('forward');
    await waitFor(async () => expect(await pageOf()).toBe('capacity'));
  }, 30000);

  it('a deep link into another view opens that view, not the Overview', async () => {
    window.history.pushState({}, '', '/?view=day&tab=map');
    await renderApp();
    expect(await screen.findByTestId('day-view')).toBeTruthy();
    expect(screen.queryByTestId('first-screen')).toBeNull();
    expect(params().get('view')).toBe('day');
  }, 30000);

  it('an old compose:firstTab is ignored and removed without resetting other preferences', async () => {
    localStorage.setItem('compose:firstTab', 'storylines');
    localStorage.setItem('compose:overview-alias-test-pref', 'kept');
    window.history.pushState({}, '', '/');
    await renderApp();
    expect(await pageOf()).toBe('home');
    expect(localStorage.getItem('compose:firstTab')).toBeNull();
    expect(localStorage.getItem('compose:overview-alias-test-pref')).toBe('kept');
  }, 30000);
});
