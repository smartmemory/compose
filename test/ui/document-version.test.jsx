/** A14-F1, row 050: the reader names the version it shows and says when the file has moved on. It never swaps the text by itself. */
import React from 'react';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import ContextFilesTab from '../../src/components/vision/ContextFilesTab.jsx';
import { NavigationContext } from '../../src/lib/navigation.jsx';

const DOC = 'docs/features/F-1/plan.md';
const [V1, V2] = ['a1b2c3d4e5f6', 'f6e5d4c3b2a1'].map((start) => start.padEnd(64, '0'));
let disk; // the file as it is now, or null
const answer = (status, body) => ({ ok: status === 200, status, json: async () => body });

beforeEach(() => {
  disk = { revision: 'r1', version: V1, content: 'the first plan' };
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const params = new URL(String(url), 'http://x').searchParams;
    if (String(url).startsWith('/api/files')) {
      return answer(200, { feature: 'F-1', prefix: 'docs/features/F-1/', files: disk ? [{ path: DOC, name: 'plan.md', revision: disk.revision, size: 5 }] : [] });
    }
    if (!disk) return answer(404, {});
    return params.get('revision') === disk.revision ? answer(200, { feature: 'F-1', path: DOC, ...disk }) : answer(409, {});
  }));
  HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function close() { this.removeAttribute('open'); };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function open() {
  render(<NavigationContext.Provider value={{ canNavigate: (kind) => kind !== 'file' }}><ContextFilesTab featureCode="F-1" onOpenFile={vi.fn()} /></NavigationContext.Provider>);
  const name = await screen.findByRole('button', { name: 'plan.md' });
  name.focus();
  fireEvent.click(name);
  await screen.findByText(disk.content);
  await act(async () => {}); // the reader listens for the window coming back only after its text is on the screen
  return name;
}
const lookAgain = () => act(async () => { window.dispatchEvent(new Event('focus')); });

it('names the version that is read', async () => {
  await open();
  expect(screen.getByTestId('document-version').textContent).toBe('Version a1b2c3d4e5f6');
  await lookAgain();
  expect(screen.queryByTestId('document-moved')).toBeNull();
});

it('A14 E-16: an empty file is called empty', async () => {
  disk.content = '';
  render(<NavigationContext.Provider value={{ canNavigate: (kind) => kind !== 'file' }}><ContextFilesTab featureCode="F-1" onOpenFile={vi.fn()} /></NavigationContext.Provider>);
  fireEvent.click(await screen.findByRole('button', { name: 'plan.md' }));
  await screen.findByTestId('document-version');
  expect(screen.getByRole('status').textContent).toBe('This file is empty.');
});

it('says that the version is unknown when the answer has none', async () => {
  delete disk.version;
  await open();
  expect(screen.getByTestId('document-version').textContent).toBe('Version unknown');
});

it('says that the file has moved on, keeps the text, and shows the newest one on request', async () => {
  await open();
  disk = { revision: 'r2', version: V2, content: 'the later plan' };
  await lookAgain();
  expect((await screen.findByTestId('document-moved')).textContent).toMatch(/has changed since.*older version/);
  expect(screen.getByText('the first plan')).toBeTruthy();
  expect(screen.getByTestId('document-version').textContent).toBe('Version a1b2c3d4e5f6');
  fireEvent.click(screen.getByRole('button', { name: 'Read the newest version' }));
  expect(screen.getByText('the later plan')).toBeTruthy();
  expect(screen.getByTestId('document-version').textContent).toBe('Version f6e5d4c3b2a1');
  expect(screen.queryByTestId('document-moved')).toBeNull();
});

it('a file written again with the same text is no newer version', async () => {
  await open();
  disk = { ...disk, revision: 'r2' };
  await lookAgain();
  expect(screen.queryByTestId('document-moved')).toBeNull();
});

it('says that the file is gone and keeps the text', async () => {
  await open();
  disk = null;
  await lookAgain();
  expect((await screen.findByTestId('document-moved')).textContent).toMatch(/not there any more/);
  expect(screen.getByText('the first plan')).toBeTruthy();
});

it('Escape closes it and the focus is on the name that opened it', async () => {
  const name = await open();
  fireEvent(screen.getByTestId('document-reader'), new Event('cancel', { cancelable: true }));
  expect(screen.queryByTestId('document-reader')).toBeNull();
  expect(document.activeElement).toBe(name);
});
