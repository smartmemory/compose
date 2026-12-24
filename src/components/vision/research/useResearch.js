/**
 * useResearch.js: the questions and planning drafts of the open project, read once for every place that shows them
 * (COMP-ROOM-IDEAS, rows R02 and R03), and the address that opens a question again.
 */
import { useCallback, useEffect, useState } from 'react';
import { create } from 'zustand';
import { wsFetch } from '../../../lib/wsFetch.js';

export const QUESTIONS = '/api/research/questions';
export const DRAFTS = '/api/research/drafts';

export async function readResearch(workspace, path = '') {
  let response;
  try { response = await wsFetch('/api/research' + path); } catch { throw Error('Compose does not answer.'); }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.workspaceId !== workspace) throw Error(body.error ?? 'This cannot be read right now.');
  return body;
}

let turn = 0;
const useStore = create((set) => ({
  workspace: null, data: null, error: null,
  async read(workspace) {
    const mine = ++turn;
    set((was) => (was.workspace === workspace ? was : { workspace, data: null, error: null }));
    let next;
    try { next = { data: await readResearch(workspace), error: null }; } catch (error) { next = { error: error.message }; }
    // What is on screen stays when a later reading fails: a half-written answer must not go away with it.
    if (mine === turn) set(next);
  },
}));

/** `revision` is anything that changes when the ideas do. Without a workspace nothing is read. */
export function useResearch(workspace, revision) {
  const state = useStore();
  const readNow = state.read;
  const read = useCallback(() => readNow(workspace), [workspace, readNow]);
  useEffect(() => { if (workspace) read(); }, [read, workspace, revision]);
  const own = state.workspace === workspace;
  return { data: own ? state.data : null, error: own ? state.error : null, read };
}

// ---- The address -----------------------------------------------------------------------------------------------------------
const KEYS = ['question', 'evidence', 'compare'];
const CLOSED = { question: null, evidence: null, compare: null };

function fromAddress(workspace) {
  const query = new URLSearchParams(location.search);
  const owner = query.get('ideaWorkspace');
  if (!workspace || (owner && owner !== workspace)) return CLOSED;
  return Object.fromEntries(KEYS.map((key) => [key, query.get(key)]));
}

/** `question` is null outside the questions, '' for their list, or the open one. Back, Forward and reload keep it. */
export function useResearchAddress(workspace) {
  const [at, setAt] = useState(() => fromAddress(workspace));
  useEffect(() => {
    const restore = () => setAt(fromAddress(workspace));
    restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [workspace]);
  const go = useCallback((next) => {
    const wanted = { ...CLOSED, ...next };
    const url = new URL(location.href);
    for (const key of KEYS) if (wanted[key] === null) url.searchParams.delete(key); else url.searchParams.set(key, wanted[key]);
    if (wanted.question !== null) url.searchParams.set('ideaWorkspace', workspace);
    if (url.href !== location.href) history.pushState(history.state, '', url);
    setAt(wanted);
  }, [workspace]);
  return { ...at, go };
}

export const questionHref = (workspace, question) => '/?' + new URLSearchParams({ view: 'ideabox', ideaWorkspace: workspace, question });
export const draftHref = (workspace, draft) => '/?' + new URLSearchParams({ view: 'roadmap-map', rm: workspace, rm_tab: 'drafts', rm_draft: draft });
