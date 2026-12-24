/** The second window names its project and says when its item is not there (COMP-V2-ACCEPTANCE-FIXES-1, A11 F4). */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

const h = vi.hoisted(() => ({ store: {} }));
vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: { id: 'w1', root: '/home/me/report-desk' }, loading: false, error: null }) }));
vi.mock('../../src/components/vision/useVisionStore.js', () => ({ useVisionStore: () => h.store }));
for (const f of ['AttentionQueueSidebar', 'TreeView', 'GraphView', 'GateToast', 'ChallengeModal', 'SettingsPanel', 'PipelineView', 'SessionsView', 'StatusBand', 'DecisionTimelineStrip']) vi.doMock(`../../src/components/vision/${f}.jsx`, () => ({ default: () => null }));
for (const f of ['CommandPalette', 'ItemFormDialog', 'SettingsModal', 'GateNotificationBar']) vi.doMock(`../../src/components/vision/shared/${f}.jsx`, () => ({ default: () => null }));
vi.doMock('../../src/components/cockpit/NotificationBar.jsx', () => ({ default: () => null }));
vi.doMock('../../src/components/ProductGraph.jsx', () => ({ default: () => null }));
const { default: PopoutView } = await import('../../src/components/PopoutView.jsx');

const open = (item, over = {}) => {
  window.history.replaceState(null, '', '?popout=vision%3A%2F%2Fsurface&workspace=w1' + (item ? '&item=' + item : ''));
  h.store = { items: [{ id: 'i1', title: 'Totals', phase: 'vision' }], connections: [], gates: [], sessions: [], connected: true, snapshotWorkspace: 'w1', registerSnapshotProvider: () => {}, ...over };
  return render(<PopoutView path="vision://surface" />);
};
beforeEach(() => { vi.stubGlobal('BroadcastChannel', class { postMessage() {} close() {} }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); localStorage.clear(); window.history.replaceState(null, '', '/'); });

describe('the second window', () => {
  it('names the project in its title and its bar', () => {
    const { container } = open('i1');
    expect(document.title).toBe('Project view — report-desk — Compose');
    expect(container.textContent).toContain('report-desk · Project view');
    expect(container.textContent).not.toContain('vision://');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says that the item is not in this project', () => {
    open('gone');
    expect(screen.getByRole('alert').textContent).toMatch(/not in report-desk/);
  });

  it('does not say so before the records of this project are read', () => {
    open('gone', { items: [], snapshotWorkspace: null });
    expect(screen.queryByRole('alert')).toBeNull();
    cleanup();
    open('gone', { items: [], connected: false });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
