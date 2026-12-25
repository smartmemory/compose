// COMP-V2-ACCEPTANCE-FIXES-1 (the same class as E1, E5, E7 in the other forms): while an answer is awaited nothing can be typed that it would clear, and a refusal leaves what was typed.
import React from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import IdeaPause from '../../src/components/vision/IdeaPause.jsx';
import IdeaConnections from '../../src/components/vision/IdeaConnections.jsx';
import OpenLoopsPanel from '../../src/components/vision/OpenLoopsPanel.jsx';
import GateControls from '../../src/components/cockpit/notify/GateControls.jsx';
import LessonActions from '../../src/components/cockpit/process/LessonActions.jsx';
import { ChallengeRow } from '../../src/components/vision/ChallengeModal.jsx';
import { Intake } from '../../src/components/roadmap/reader/ChangesForm.jsx';
import { useIdeaboxStore } from '../../src/components/vision/useIdeaboxStore.js';
import { NavigationContext } from '../../src/lib/navigation.jsx';
import { setWorkspaceId } from '../../src/lib/wsFetch.js';

const later = () => { let give, refuse; const promise = new Promise((resolve, reject) => { give = resolve; refuse = reject; }); return { promise, give, refuse }; };
const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
const type = (el, value) => fireEvent.change(el, { target: { value } });
const idea = { id: 'IDEA-1', title: 'One', status: 'NEW', revision: 'a'.repeat(64) };
const original = globalThis.fetch;

beforeEach(() => { sessionStorage.clear(); setWorkspaceId('/a'); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); globalThis.fetch = original; });

describe('locked until the answer is there', () => {
  test('why an idea is set aside', async () => {
    const saving = later();
    useIdeaboxStore.setState({ setIdeaAside: () => saving.promise });
    render(<IdeaPause idea={idea} />);
    fireEvent.click(screen.getByText('Set aside'));
    type(screen.getByLabelText('Why set it aside'), 'Later');
    fireEvent.click(screen.getByText('Save as set aside'));
    expect(screen.getByLabelText('Why set it aside').disabled).toBe(true);
    saving.give({}); await settle();
  });

  test('a gate comment', async () => {
    const saving = later();
    const nav = { resolveGate: () => saving.promise, gateOf: () => ({ gate: { id: 'g' }, actionable: true }) };
    render(<NavigationContext.Provider value={nav}><GateControls gateId="g" scope="/a" /></NavigationContext.Provider>);
    fireEvent.click(screen.getByTestId('gate-revise'));
    type(screen.getByTestId('gate-comment'), 'Shorter');
    fireEvent.click(screen.getByTestId('gate-submit'));
    expect(screen.getByTestId('gate-comment').disabled).toBe(true);
    saving.give({}); await settle();
  });

  test('the reason for a lesson and its proposal', async () => {
    const saving = later();
    globalThis.fetch = vi.fn(() => saving.promise);
    const text = { revisionId: 'r', number: 1, guidance: 'Do it', flow: 'f', steps: ['s'] };
    const lesson = { clusterId: 'c', version: 1, state: 'open', active: true, texts: [text], current: text, proposals: [] };
    render(<LessonActions lesson={lesson} onChanged={vi.fn()} />);
    fireEvent.click(screen.getByText('Propose this text'));
    type(screen.getByLabelText('Reason'), 'Old');
    fireEvent.click(screen.getByText('Withdraw'));
    expect(screen.getByLabelText('Reason').disabled).toBe(true);
    expect(screen.getByLabelText('Why').matches(':disabled')).toBe(true);
    saving.give(new Response('{}', { status: 200 })); await settle();
  });

  test('work filed from the roadmap is confirmed as it was sent', async () => {
    const asking = later();
    globalThis.fetch = vi.fn(() => asking.promise);
    render(<Intake data={{ workspace: '/a' }} row={{ id: 'p:F', code: 'F', title: 'T', files: {} }} handoffs={{ project: 'p' }} />);
    for (const name of ['Work ID', 'Deliverable', 'Acceptance criterion']) type(screen.getByLabelText(name), 'x');
    fireEvent.click(screen.getByText('Preview filing'));
    for (const name of ['Work ID', 'Description', 'Deliverable', 'Acceptance criterion']) expect(screen.getByLabelText(name).matches(':disabled')).toBe(true);
    asking.give(new Response('{}', { status: 500 })); await settle();
  });
});

describe('a refusal leaves what was typed', () => {
  test('what an idea belongs to', async () => {
    const saving = later();
    useIdeaboxStore.setState({ ideas: [idea], killed: [], updateIdea: () => saving.promise });
    render(<IdeaConnections idea={idea} workspace="/a" onSelect={vi.fn()} />);
    fireEvent.click(screen.getByText('Choose a module'));
    type(screen.getByLabelText('Module or feature'), 'viewer');
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByLabelText('Module or feature').disabled).toBe(true);
    saving.refuse(Error('The idea changed.')); await settle();
    fireEvent.click(screen.getByText('Choose a module'));
    expect(screen.getByLabelText('Module or feature').value).toBe('viewer');
  });

  test('how a challenge was resolved', async () => {
    const saving = later();
    render(<ChallengeRow item={{ id: 'q', title: 'Why?', type: 'question', status: 'planned', description: 'd' }} onUpdate={() => saving.promise} />);
    fireEvent.click(screen.getByText('Resolve'));
    type(screen.getByPlaceholderText(/Resolution note/), 'Because');
    fireEvent.keyDown(screen.getByPlaceholderText(/Resolution note/), { key: 'Enter' });
    expect(screen.getByPlaceholderText(/Resolution note/).disabled).toBe(true);
    saving.give({ error: 'refused' }); await settle();
    expect(screen.getByPlaceholderText(/Resolution note/).value).toBe('Because');
    expect(screen.getByPlaceholderText(/Resolution note/).disabled).toBe(false);
  });

  test('a new open loop', async () => {
    const saving = later();
    render(<OpenLoopsPanel featureCode="F" items={[]} onAddLoop={() => saving.promise} />);
    fireEvent.click(screen.getByTestId('add-loop-btn'));
    type(screen.getByTestId('add-loop-summary'), 'Which one?');
    fireEvent.click(screen.getByTestId('add-loop-submit'));
    expect(screen.getByTestId('add-loop-summary').matches(':disabled')).toBe(true);
    saving.refuse(Error('no')); await settle();
    expect(screen.getByTestId('add-loop-summary').value).toBe('Which one?');
    expect(screen.getByTestId('add-loop-summary').matches(':disabled')).toBe(false);
  });
});
