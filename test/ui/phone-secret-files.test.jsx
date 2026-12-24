/** A phone that asks for a file with keys reads one plain sentence, not an empty page (COMP-V2-ACCEPTANCE-FIXES-1, fix H). */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ContextFilesTab from '../../src/components/vision/ContextFilesTab.jsx';
import PopoutView from '../../src/components/PopoutView.jsx';

vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) } }));

vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: { id: 'w1' }, loading: false, error: null }) }));

const SENTENCE = 'This file may hold keys, so it opens only on the computer.';
const refusal = (body) => ({ ok: false, status: 403, json: async () => body, clone() { return this; } });
const LIST = { feature: 'F-1', prefix: 'docs/features/F-1/', files: [{ path: 'docs/features/F-1/a.md', revision: 'r1', size: 5 }] };

beforeEach(() => {
  vi.stubGlobal('WebSocket', class { close() {} });
  HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function close() { this.removeAttribute('open'); };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('a refused file with keys', () => {
  it('in its own window', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => refusal({ error: SENTENCE, code: 'ComputerOnly' })));
    render(<PopoutView path=".env" />);
    expect(await screen.findByText(SENTENCE)).toBeTruthy();
  });

  it('any other refusal reads as before', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => refusal({ error: 'path outside project' })));
    render(<PopoutView path="../x.md" />);
    expect(await screen.findByText('This project cannot open that file.')).toBeTruthy();
  });

  it('in the documents of a feature, for the file and for the list', async () => {
    let listed = true;
    vi.stubGlobal('fetch', vi.fn(async (url) => (listed && String(url).startsWith('/api/files')
      ? { ok: true, status: 200, json: async () => LIST } : refusal({ error: SENTENCE, code: 'ComputerOnly' }))));
    render(<ContextFilesTab featureCode="F-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'a.md' }));
    expect((await screen.findByRole('alert')).textContent).toContain(SENTENCE);
    cleanup();
    listed = false;
    render(<ContextFilesTab featureCode="F-1" />);
    expect((await screen.findByRole('alert')).textContent).toContain(SENTENCE);
  });
});
