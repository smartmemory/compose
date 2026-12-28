/** A14-F2: every stage of a feature opens the document it names, also while the Wiki is off, or says that none is linked. */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import EntityLink, { LinkedText } from '../../src/components/shared/EntityLink.jsx';
import GateChange from '../../src/components/shared/GateChange.jsx';
import IdeaboxView from '../../src/components/vision/IdeaboxView.jsx';
import { useIdeaboxStore } from '../../src/components/vision/useIdeaboxStore.js';
import { GateArtifact, ItemFiles } from '../../src/components/vision/ItemDetailPanel.jsx';
import JournalView from '../../src/components/vision/JournalView.jsx';
import { NavigationContext } from '../../src/lib/navigation.jsx';

vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) } }));

const DOC = 'docs/features/F-1/plan.md';
let openFile, answers;
const wikiOff = (el) => render(
  <NavigationContext.Provider value={{ openFile, canNavigate: (kind) => kind !== 'file', readsDocument: (path) => path.endsWith('.md') }}>{el}</NavigationContext.Provider>);

beforeEach(() => {
  openFile = vi.fn();
  answers = {};
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const body = answers[Object.keys(answers).find((start) => String(url).startsWith(start))];
    return { ok: true, status: 200, json: async () => body ?? {}, text: async () => '' };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('while the Wiki is off', () => {
  it('a document named in a text opens, and a file the reader cannot show stays text', () => {
    wikiOff(<p><LinkedText text={`See ${DOC}.`} /><EntityLink kind="file" id="src/app.js" /></p>);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(DOC) }));
    expect(openFile).toHaveBeenCalledWith(DOC);
    expect(screen.queryByRole('button', { name: /app\.js/ })).toBeNull();
  });

  it('the documents of an item and the artifact of an approval open', () => {
    wikiOff(<><ItemFiles files={[DOC]} onOpenFile={openFile} /><GateArtifact name="review.md" featureCode="F-1" onOpenFile={openFile} /></>);
    fireEvent.click(within(screen.getByTestId('item-files')).getByRole('button'));
    fireEvent.click(screen.getByTestId('gate-artifact-link'));
    expect(openFile.mock.calls.map(([path]) => path)).toEqual([DOC, 'docs/features/F-1/review.md']);
  });
});

describe('the idea', () => {
  const show = (idea) => {
    useIdeaboxStore.setState({ ideas: [{ id: 'IDEA-1', title: 'Export', status: 'NEW', priority: 'P1', tags: [], ...idea }], killed: [], selectedIdeaId: 'IDEA-1', loading: false, error: null,
      filters: { tag: '', status: '', priority: '', search: '' } });
    wikiOff(<IdeaboxView />);
  };
  it('opens the document its description names', async () => {
    show({ description: `Written down in ${DOC}` });
    fireEvent.click((await screen.findAllByRole('button', { name: new RegExp(DOC) })).at(-1));
    expect(openFile).toHaveBeenCalledWith(DOC);
    expect(screen.queryByTestId('no-document')).toBeNull();
  });
  it('says that none is linked', async () => {
    show({ description: 'Export the table' });
    expect((await screen.findByTestId('no-document')).textContent).toBe('No document is linked to this idea.');
  });
});

describe('the review', () => {
  it('names both versions, and says when no document is linked', async () => {
    const side = (mark, text) => ({ version: mark.repeat(64), text, now: true, role: 'opened', address: '/x' });
    answers['/api/vision/gates/g1/change'] = { gateId: 'g1', file: DOC, state: 'changed', reviewVersion: 'one',
      before: { ...side('1', 'a\n'), source: 'commit', commit: 'abcdef1234567890', at: '2026-12-23T10:00:00Z' }, after: side('2', 'b\n'),
      difference: { added: 1, removed: 1, patch: '', address: '/x' } };
    wikiOff(<GateChange gate={{ id: 'g1', status: 'pending', artifact: DOC, reviewVersion: 'one' }} />);
    expect((await screen.findByTestId('gate-change-before')).textContent).toContain('Version 111111111111');
    expect(screen.getByTestId('gate-change-after').textContent).toContain('Version 222222222222');
    cleanup();
    wikiOff(<GateChange gate={{ id: 'g2', status: 'pending' }} />);
    expect(screen.getByTestId('no-document').textContent).toBe('No document is linked to this approval.');
  });
});

describe('the retrospective', () => {
  it('opens the document an entry names, and says when it names none', async () => {
    const entry = (n, text) => ({ date: '2026-12-2' + n, session_number: n, slug: 's' + n, path: `docs/journal/${n}.md`, summary: 'Session ' + n, sections: { what_happened: text } });
    answers['/api/journal'] = { entries: [entry(1, `Followed ${DOC} to the end.`), entry(2, 'Nothing written.')] };
    wikiOff(<JournalView />);
    fireEvent.click(await screen.findByText(DOC));
    expect(openFile).toHaveBeenCalledWith(DOC);
    expect(screen.getAllByTestId('no-document')).toHaveLength(1);
  });
});
