/** C9-G03-4: Home of a project whose roadmap has features never says that there are none. */
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: { id: 'demo' }, error: null }) }));
import DashboardView from '../../src/components/vision/DashboardView.jsx';

const answer = (status, body) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: status === 200, status, json: async () => body })));
const home = (onNavigate) => render(<DashboardView items={[]} gates={[]} featureCode={null} isEmptyProject onCreateFeature={vi.fn()} onNavigate={onNavigate} />);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('says the features are on the roadmap, and opens it', async () => {
  answer(200, { features: [{ id: 'RD-1' }] });
  const onNavigate = vi.fn();
  home(onNavigate);
  fireEvent.click(await screen.findByRole('button', { name: 'Open the roadmap' }));
  expect(onNavigate).toHaveBeenCalledWith('tree');
  expect(screen.queryByText(/No items yet/)).toBeNull();
  expect(screen.queryByText('Create your first feature')).toBeNull();
});

it('a roadmap that cannot be read is said so, never "no items"', async () => {
  answer(500, {});
  home(vi.fn());
  expect(await screen.findByText(/roadmap could not be read/)).toBeTruthy();
  expect(screen.queryByText(/No items yet/)).toBeNull();
});

it('without any roadmap entry the first-feature offer stays', async () => {
  answer(404, { code: 'NO_ROADMAP', error: 'none' });
  home(vi.fn());
  expect(await screen.findByText('Create your first feature')).toBeTruthy();
});
