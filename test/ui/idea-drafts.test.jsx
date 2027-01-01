// V2.1 idea recovery, the parts a browser run cannot reach with this server: a save the server refuses outright.
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import NewIdeaForm from '../../src/components/vision/NewIdeaForm.jsx';
import CaptureSheet from '../../src/mobile/components/CaptureSheet.jsx';
import IdeasTab from '../../src/mobile/tabs/IdeasTab.jsx';
import { QuestionIdeas } from '../../src/components/vision/research/QuestionIdeas.jsx';

const title = () => screen.getByRole('textbox', { name: 'Idea title' });
const field = name => screen.getByRole('textbox', { name });
const type = (element, value) => fireEvent.change(element, { target: { value } });
const failing = status => vi.fn().mockRejectedValue(Object.assign(new Error('Refused.'), status ? { status } : {}));

beforeEach(() => { cleanup(); sessionStorage.clear(); });

// First in the file: the drafts of later tests stay in the module's memory.
describe('leaving the page with an idea that is not saved', () => {
  const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  const press = name => fireEvent.click(screen.getByRole('button', { name }));
  const question = { id: 'Q-0', text: 'Which file?', state: 'open', ideas: [] };
  const form = workspace => <QuestionIdeas workspace={workspace} question={question} drafts={[]} read={() => {}}
    onSelect={() => {}} onCompare={() => {}} CaptureForm={NewIdeaForm} />;

  it('asks while words are typed, also before the project is named, and not after Cancel', () => {
    for (const workspace of [undefined, 'test-leave']) {
      const view = render(form(workspace));
      press('＋ Capture idea');
      expect(asks()).toBe(false);
      type(title(), 'Not sent');
      expect(asks()).toBe(true);
      press('Cancel');
      expect(asks()).toBe(false);
      view.unmount();
    }
  });

  it('asks while a save waits, and not after it is saved or discarded', async () => {
    const add = vi.fn().mockRejectedValueOnce(new Error('Offline.')).mockResolvedValueOnce({ id: 'IDEA-1' })
      .mockRejectedValueOnce(new Error('Offline.'));
    render(<NewIdeaForm workspace="test-leave" typed={{}} onAdd={add} onClose={() => {}} />);
    for (const finish of ['Retry save', 'Discard local draft']) {
      type(title(), 'Waiting words');
      press('Add idea');
      await screen.findByRole('alert');
      expect(asks()).toBe(true);
      press(finish);
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry save' })).toBeNull());
      expect(asks()).toBe(false);
    }
  });
});

describe('a refused idea save', () => {
  it('leaves the words just sent in the fields', async () => {
    const add = failing(400);
    render(<NewIdeaForm workspace="test-first" typed={{}} onAdd={add} onClose={() => {}} />);
    type(title(), 'Sent words');
    type(field('Author'), 'Mira');
    fireEvent.click(screen.getByRole('button', { name: 'Add idea' }));
    await screen.findByRole('alert');
    expect(title().value).toBe('Sent words');
    expect(field('Author').value).toBe('Mira');
    expect(field('Source').value).toBe('');
  });

  it('gives back the words of an earlier save when nothing newer is typed', async () => {
    const first = render(<NewIdeaForm workspace="test-first" typed={{}} onAdd={failing()} onClose={() => {}} />);
    type(title(), 'Earlier words');
    type(field('Idea description'), 'Earlier reason');
    fireEvent.click(screen.getByRole('button', { name: 'Add idea' }));
    await screen.findByRole('alert');
    first.unmount();
    render(<NewIdeaForm workspace="test-first" typed={{}} onAdd={failing(400)} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Retry save' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry save' })).toBeNull());
    expect(title().value).toBe('Earlier words');
    expect(field('Idea description').value).toBe('Earlier reason');
    expect(field('Source').value).toBe('');
  });
});

describe('a save that finishes after its form is gone', () => {
  it('does not close the phone sheet that replaced it', async () => {
    let finish;
    const add = vi.fn(() => new Promise(done => { finish = done; }));
    const closed = vi.fn();
    const first = render(<CaptureSheet open workspace="test-first" onSubmit={add} onClose={closed} />);
    type(screen.getByTestId('capture-title'), 'Sent words');
    fireEvent.click(screen.getByTestId('capture-submit'));
    first.unmount();
    await act(async () => finish({ id: 'IDEA-1' }));
    expect(closed).not.toHaveBeenCalled();
  });
});

describe('unsent words wait for their own project', () => {
  const question = { id: 'Q-1', text: 'Which file?', state: 'open', ideas: [] };
  const form = workspace => <QuestionIdeas workspace={workspace} question={question} drafts={[]} read={() => {}}
    onSelect={() => {}} onCompare={() => {}} CaptureForm={NewIdeaForm} />;

  it('keeps a question capture apart for each project', () => {
    // A project switch builds the view again.
    let view;
    const show = workspace => {
      view?.unmount();
      view = render(form(workspace));
      fireEvent.click(screen.getByRole('button', { name: '＋ Capture idea' }));
    };
    show('test-question-first');
    type(title(), 'Words for the first');
    show('test-question-second');
    expect(title().value).toBe('');
    show('test-question-first');
    expect(title().value).toBe('Words for the first');
  });

  it('keeps the phone sheet apart for each project', async () => {
    let workspace = 'test-first';
    const sockets = [];
    vi.stubGlobal('WebSocket', class { constructor() { sockets.push(this); } close() {} });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200,
      json: async () => ({ roadmap: { workspace }, ideas: [], killed: [] }) })));
    try {
      render(<IdeasTab />);
      await screen.findByText('No ideas yet');
      const shown = () => screen.getByTestId('capture-title').value;
      const change = async next => {
        workspace = next;
        await act(async () => sockets.at(-1).onmessage({ data: JSON.stringify({ type: 'ideaboxUpdated' }) }));
      };
      fireEvent.click(screen.getByTestId('open-capture'));
      type(screen.getByTestId('capture-title'), 'Words for the first');
      type(screen.getByTestId('capture-tag-input'), 'first-tag');
      await change('test-second');
      await waitFor(() => expect(shown()).toBe(''));
      type(screen.getByTestId('capture-title'), 'Words for the second');
      await change('test-first');
      await waitFor(() => expect(shown()).toBe('Words for the first'));
      expect(screen.getByTestId('capture-tag-input').value).toBe('first-tag');
      await change('test-second');
      await waitFor(() => expect(shown()).toBe('Words for the second'));
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('a save left behind by a project switch', () => {
  const question = { id: 'Q-2', text: 'Which sheet?', state: 'open', ideas: [] };
  let view;
  // The question view takes its save from the shared store, so the route below it is what is replaced.
  const show = workspace => {
    view?.unmount();
    view = render(<QuestionIdeas workspace={workspace} question={question} drafts={[]} read={() => {}}
      onSelect={() => {}} onCompare={() => {}} CaptureForm={NewIdeaForm} />);
    fireEvent.click(screen.getByRole('button', { name: '＋ Capture idea' }));
  };
  const send = async () => {
    type(title(), 'Sent words');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add idea' })); });
  };
  const answer = (status, error) => ({ ok: false, status, json: async () => ({ error }) });

  it('is still offered when this tab cannot store it', async () => {
    const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    vi.stubGlobal('fetch', vi.fn(async () => answer(500, 'Down.')));
    try {
      show('test-unstored');
      await send();
      show('test-elsewhere');
      expect(screen.queryByRole('button', { name: 'Retry save' })).toBeNull();
      show('test-unstored');
      expect(screen.getByRole('button', { name: 'Retry save' })).toBeTruthy();
      expect(title().value).toBe('Sent words');
    } finally { storage.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('gives its words back when it is refused after the switch', async () => {
    let finish;
    vi.stubGlobal('fetch', vi.fn(() => new Promise(done => { finish = done; })));
    try {
      show('test-refused');
      await send();
      show('test-elsewhere');
      await act(async () => finish(answer(400, 'Refused.')));
      show('test-refused');
      expect(title().value).toBe('Sent words');
    } finally { vi.unstubAllGlobals(); }
  });
});
