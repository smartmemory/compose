/** Row 117: a separate window opens a file of the person's own, keeps it to itself, and forgets it again. */
import React from 'react';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { stillPage } from '../../src/components/OwnFile.jsx';

vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: { id: 'w1', root: '/home/me/report-desk' }, loading: false, error: null }) }));
vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) } }));
const { default: PopoutView } = await import('../../src/components/PopoutView.jsx');

const DOC = 'docs/plan.md';
let sent;
beforeEach(() => {
  sent = [];
  vi.stubGlobal('BroadcastChannel', class { postMessage(m) { sent.push(['window', JSON.stringify(m)]); } close() {} });
  vi.stubGlobal('WebSocket', class { send(m) { sent.push(['socket', String(m)]); } close() {} });
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    sent.push(['server', String(url) + (options?.body ?? '')]);
    return { ok: true, status: 200, json: async () => ({ path: DOC, content: 'the plan of the project' }) };
  }));
  window.history.replaceState(null, '', '?popout=' + encodeURIComponent(DOC) + '&workspace=w1');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, '', '/'); });

const choose = (text, name, options) => fireEvent.change(screen.getByTestId('own-file-input'), { target: { files: [new File([text], name, options)] } });
async function open() {
  render(<PopoutView path={DOC} />);
  await screen.findByText('the plan of the project');
}

it('shows the chosen file, and "Forget file" brings the document back', async () => {
  await open();
  expect(screen.getByRole('button', { name: 'Open file' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Forget file' })).toBeNull();
  choose('# My own notes', 'notes.md');
  expect(await screen.findByRole('heading', { name: 'My own notes' })).toBeTruthy();
  expect(screen.getByTestId('own-file').textContent).toMatch(/stays in this window.*A reload forgets it/);
  expect(document.title).toBe('notes.md — report-desk — Compose');
  fireEvent.click(screen.getByRole('button', { name: 'Forget file' }));
  expect(screen.getByText('the plan of the project')).toBeTruthy();
  expect(screen.queryByText('My own notes')).toBeNull();
  expect(document.title).toBe('docs/plan.md — report-desk — Compose');
});

it('neither its text nor its name leaves the window or is stored', async () => {
  await open();
  const before = sent.length;
  choose('private words ![me](https://example.com/me.png) [site](https://example.com)', 'diary.md');
  expect((await screen.findByTestId('own-file')).textContent).toMatch(/private words \[Picture: me\] site/);
  expect(document.querySelector('img, a[href^="http"]')).toBeNull();
  expect(sent.slice(before)).toEqual([]);
  const kept = [localStorage, sessionStorage].map((store) => JSON.stringify({ ...store })).join() + window.location.href;
  expect(kept).not.toMatch(/private words|diary/);
});

it('refuses another kind, a large file and one that may hold keys, and keeps the file that is open', async () => {
  await open();
  choose('# Mine', 'mine.md');
  await screen.findByRole('heading', { name: 'Mine' });
  for (const [text, name, words] of [['x', 'photo.png', /Choose a Markdown or HTML file up to 2 MB/], ['x'.repeat(2 * 1024 * 1024 + 1), 'big.md', /up to 2 MB/], ['TOKEN=abc', '.env.md', /may hold keys/]]) {
    choose(text, name);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(words));
    expect(screen.getByRole('heading', { name: 'Mine' })).toBeTruthy();
  }
  expect(document.body.textContent).not.toContain('TOKEN');
});

it('says when the file is empty and when it cannot be read', async () => {
  await open();
  choose('', 'empty.md');
  expect(await screen.findByText('This file is empty.')).toBeTruthy();
  choose('\0\0', 'broken.md');
  expect((await screen.findByRole('alert')).textContent).toMatch(/Cannot read that file\. Select it again\./);
});

it('an HTML file runs nothing and loads nothing', async () => {
  await open();
  choose('<h1 onclick="x()">Report</h1><script>steal()</script>', 'report.html');
  await screen.findByTestId('own-file');
  const frame = document.querySelector('iframe');
  expect(frame.getAttribute('sandbox')).toBe('');
  expect(frame.getAttribute('srcdoc')).toMatch(/default-src 'none'.*<h1>Report<\/h1>/);
  expect(frame.getAttribute('srcdoc')).not.toMatch(/steal|onclick/);
  const page = stillPage('<base href="https://e.com"><meta http-equiv="refresh" content="0;url=https://e.com"><img src="https://e.com/a.png" alt="A"><a href="https://e.com">out</a><a href="#in">in</a><form action="https://e.com"><input></form><p style="background:url(https://e.com)">text</p>');
  expect(page).not.toContain('e.com');
  expect(page).toContain('<a href="#in">in</a>');
  expect(page).toContain('<p>text</p>');
});
