/**
 * A link to a feature opens it, also when only the roadmap holds it (A03-N1): in a project with a shared roadmap store the
 * session items do not carry the store's records, and every link to one was drawn as text, "No feature named RD-1 to open".
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, cleanup } from '@testing-library/react';
import { WorkspaceProvider } from '../../src/contexts/WorkspaceContext.jsx';
import EntityLink from '../../src/components/shared/EntityLink.jsx';
import { useVisionStore } from '../../src/components/vision/useVisionStore.js';

vi.mock('../../src/components/vision/shared/CommandPalette.jsx', async () => {
  const { useNavigation, NavigationContext } = await import('../../src/lib/navigation.jsx');
  return { default: function Links() {
    const nav = useNavigation();
    globalThis.__appNav = nav;
    return <NavigationContext.Provider value={nav}>{['RD-1', 'IT-1', 'NONE-9'].map((id) => <EntityLink key={id} kind="feature" id={id} label={'link ' + id} />)}</NavigationContext.Provider>;
  } };
});
vi.mock('../../src/components/roadmap/reader/RoadmapReader.jsx', () => ({ default: () => <p>roadmap reader</p> }));

const ITEM = { id: 'i-1', title: 'Tracked', type: 'feature', status: 'planned', phase: 'vision', featureCode: 'IT-1' };
let names, asked;
const reply = (status, json) => ({ ok: status < 400, status, json: async () => json, text: async () => JSON.stringify(json), clone() { return this; }, headers: { get: () => null } });
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  sessionStorage.clear();
  names = reply(200, { names: ['RD-1'] });
  asked = 0;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const u = String(url);
    if (u.includes('/api/roadmap/map/names')) { asked += 1; return names; }
    if (u.includes('/api/workspace')) return reply(200, { id: 'ws-a', root: '/home/me/desk' });
    return reply(200, {});
  }));
  window.history.replaceState(null, '', '/?view=dashboard');
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete globalThis.__appNav; });

async function app() {
  const { default: App } = await import('../../src/App.jsx');
  render(<WorkspaceProvider><App /></WorkspaceProvider>);
  await screen.findByText('link RD-1');
  await act(async () => { useVisionStore.setState({ items: [ITEM], snapshotWorkspace: 'ws-a' }); });
}

describe('a link to a feature', () => {
  it('opens a record that only the shared roadmap holds; a feature nobody has stays text and says so', async () => {
    await app();
    await waitFor(() => expect(screen.getByText('link RD-1').tagName).toBe('BUTTON'), { timeout: 5000 });
    expect(screen.getByText('link NONE-9').tagName).not.toBe('BUTTON');
    expect(document.querySelector('[title="No feature named NONE-9 to open"]')).not.toBeNull();
    await act(async () => { screen.getByText('link RD-1').click(); });
    const at = new URLSearchParams(window.location.search);
    expect([at.get('view'), at.get('rm'), at.get('rm_item')]).toEqual(['roadmap-map', 'ws-a', 'RD-1']);
    await screen.findByText('roadmap reader');
  }, 30000);

  it('opens a tracked item without a shared store, also when it is the picked one', async () => {
    names = reply(404, { error: 'no roadmap' });
    await app();
    await waitFor(() => expect(screen.getByText('link IT-1').tagName).toBe('BUTTON'));
    expect(screen.getByText('link RD-1').tagName).not.toBe('BUTTON');
    for (let i = 0; i < 2; i += 1) {
      await act(async () => { screen.getByText('link IT-1').click(); });
      expect(screen.getByTestId('selected-chip').textContent).toContain('IT-1');
    }
    expect(asked).toBeLessThan(4); // one read for all missing names, not one per link or render
  }, 30000);
});
