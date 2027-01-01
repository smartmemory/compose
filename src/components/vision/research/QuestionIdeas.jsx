import React, { useId, useState } from 'react';
import { button, field, useSend } from '../../shared/RecordDiscussions.jsx';
import { useIdeaboxStore } from '../useIdeaboxStore.js';
import { useProjectDraft, emptyDraft } from '../../shared/IdeaCapture.jsx';
import { ideaState, scored } from '../ideaMetrics.js';
import { newMark } from '../../../lib/newMark.js';
import { withComposeToken } from '../../../lib/compose-api.js';
import { wsFetch } from '../../../lib/wsFetch.js';
import { StartDraft } from './PlanningDraft.jsx';
import { draftHref, questionHref, QUESTIONS, useResearch } from './useResearch.js';

/**
 * QuestionIdeas: the ideas a question led to, and the way from an idea to a planning draft (COMP-ROOM-IDEAS, rows R02, R03).
 *
 * 1. The draft of an idea: DraftOf
 * 2. The ideas of a question: LinkIdea, QuestionIdeas
 * 3. On an idea's own detail: IdeaResearch
 * 4. The scope of the matrix: CompareScope
 */
const DRAFT_STATE = { draft: 'Draft', placing: 'Not finished', placed: 'In plan', 'set-aside': 'Set aside' };
const SCORE = { high: 'high impact', medium: 'medium impact', low: 'low impact', S: 'small effort', M: 'medium effort', L: 'large effort' };

function useIdeas() {
  const ideas = useIdeaboxStore((state) => state.ideas);
  const killed = useIdeaboxStore((state) => state.killed);
  return new Map([...ideas.map((idea) => [idea.id, { ...idea, gone: false }]), ...killed.map((idea) => [idea.id, { ...idea, gone: true }])]);
}

// ---- 1. The draft of an idea ----------------------------------------------------------------------------------------------------
function DraftOf({ workspace, idea, question, drafts, ideas, read }) {
  const [starting, setStarting] = useState(false);
  const own = drafts.filter((draft) => draft.idea === idea.id);
  const open = own.some((draft) => draft.state !== 'set-aside');
  const free = !open && !idea.gone && !idea.promotedTo && !idea.status?.startsWith('PROMOTED');
  const titles = new Map([...ideas].map(([id, row]) => [id, row.title]));
  return <>
    {own.map((draft) => <p key={draft.id}><a className="underline" href={draftHref(workspace, draft.id)}>Planning draft: {draft.title}</a> · {DRAFT_STATE[draft.state]}</p>)}
    {free && !starting && <button type="button" className={`${button} mr-2`} onClick={() => setStarting(true)}>Preview for planning</button>}
    {starting && <StartDraft {...{ idea, question, titles, read }} onClose={() => setStarting(false)} />}
  </>;
}

// ---- 2. The ideas of a question --------------------------------------------------------------------------------------------------
function LinkIdea({ question, ideas, read }) {
  const id = useId();
  const [choice, setChoice] = useState('');
  const { busy, error, send } = useSend(read, QUESTIONS);
  const free = [...ideas.values()].filter((idea) => !idea.gone && !question.ideas.includes(idea.id));
  if (!free.length) return null;
  return <form aria-label="Link an idea" className="flex flex-wrap items-end gap-2" onSubmit={async (event) => { event.preventDefault(); if (choice && await send({ action: 'link', id: question.id, idea: choice })) setChoice(''); }}>
    <label className="min-w-0 flex-1 basis-40" htmlFor={id}>Existing idea
      <select id={id} className={field} disabled={busy} value={choice} onChange={(event) => setChoice(event.target.value)}>
        <option value="">Choose one</option>{free.map((idea) => <option key={idea.id} value={idea.id}>{idea.title}</option>)}</select></label>
    <button type="submit" className={button} disabled={busy || !choice}>Link this idea</button>
    {error && <p role="alert" className="basis-full">{error}</p>}
  </form>;
}

/**
 * Links an idea that was just captured. Pressing "Retry save" after a lost answer finds the idea again and links it once.
 * The link names the project the question and the idea belong to: once the page shows another one, nothing is sent and
 * the save stays unconfirmed, because another project can hold the same identifiers.
 */
async function linkNew(workspace, question, idea, read) {
  const response = await wsFetch(QUESTIONS, { method: 'POST',
    headers: withComposeToken({ 'Content-Type': 'application/json', 'X-Compose-Workspace-Id': workspace }),
    body: JSON.stringify({ action: 'link', mark: newMark(), id: question.id, idea }) });
  const { error } = await response.json().catch(() => ({}));
  await read();
  if (!response.ok && !/already linked/.test(error ?? '')) throw Error(`The idea is saved, but not linked to this question. ${error ?? ''}`);
}

function LinkedIdea({ workspace, id, idea, question, drafts, ideas, read, onSelect }) {
  const { busy, error, send } = useSend(read, QUESTIONS);
  return <li className="space-y-1 rounded border border-border p-2" data-idea={id}>
    {idea ? <button type="button" data-open-idea={id} className="text-left font-medium underline" onClick={() => onSelect(id)}>{idea.title}</button> : <p>This idea cannot be found any more.</p>}
    {idea && <p className="text-muted-foreground">{idea.gone ? 'Killed' : ideaState(idea)} · {scored(idea) ? `${SCORE[idea.impact]}, ${SCORE[idea.effort]}` : 'not rated yet'}</p>}
    {idea && <DraftOf {...{ workspace, idea, question, drafts, ideas, read }} />}
    {question.state === 'open' && <button type="button" className={button} disabled={busy} onClick={() => send({ action: 'unlink', id: question.id, idea: id })}>Unlink</button>}
    {error && <p role="alert">{error}</p>}
  </li>;
}

export function QuestionIdeas({ workspace, question, drafts, read, onSelect, onCompare, CaptureForm }) {
  const ideas = useIdeas();
  const addIdea = useIdeaboxStore((state) => state.addIdea);
  const [capturing, setCapturing] = useState(false);
  // An unsent idea, and an unconfirmed save, of this question wait for this question in its own project.
  const owner = `question:${question.id}`;
  const { turn, draft } = useProjectDraft(owner, workspace);
  const close = (keep) => { if (!keep) emptyDraft(draft); setCapturing(false); };
  const add = async (fields) => { const saved = await addIdea(fields); if (saved?.id) await linkNew(workspace, question, saved.id, read); return saved; };
  return <section aria-label="Ideas" className="space-y-2">
    <h4 className="font-semibold">Ideas</h4>
    {!question.ideas.length && <p className="text-muted-foreground">No idea is linked yet. A question does not need one.</p>}
    <ul className="space-y-2">{question.ideas.map((id) => <LinkedIdea key={id} id={id} idea={ideas.get(id)} {...{ workspace, question, drafts, ideas, read, onSelect }} />)}</ul>
    {question.ideas.length > 1 && <button type="button" className={`${button} mr-2`} onClick={onCompare}>Compare these ideas</button>}
    {question.state === 'open' && <>
      {capturing ? <CaptureForm key={turn} workspace={workspace} owner={owner} typed={draft} onAdd={add} onClose={close} />
        : <button type="button" className={button} onClick={() => setCapturing(true)}>＋ Capture idea</button>}
      <LinkIdea {...{ question, ideas, read }} /></>}
  </section>;
}

// ---- 3. On an idea's own detail ----------------------------------------------------------------------------------------------------
export function IdeaResearch({ workspace, idea, onQuestion }) {
  const { data, error, read } = useResearch(workspace, idea.revision);
  const ideas = useIdeas();
  const id = useId();
  const linked = data?.questions.filter((question) => question.ideas.includes(idea.id)) ?? [];
  const [chosen, setChosen] = useState('');
  const question = linked.find((row) => row.id === chosen) ?? linked[0] ?? null;
  return <section aria-label="Research and planning" className="min-w-0 space-y-2 text-xs">
    <h4 className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Research and planning</h4>
    {error && <p role="alert">{error}</p>}
    {data && !linked.length && <p className="text-muted-foreground">No question is linked to this idea.</p>}
    {linked.map((row) => <p key={row.id}><a className="underline" href={questionHref(workspace, row.id)} onClick={(event) => { if (event.metaKey || event.ctrlKey) return; event.preventDefault(); onQuestion(row.id); }}>{row.text}</a></p>)}
    {linked.length > 1 && <label className="block" htmlFor={id}>Question for a planning draft
      <select id={id} className={field} value={question.id} onChange={(event) => setChosen(event.target.value)}>{linked.map((row) => <option key={row.id} value={row.id}>{row.text}</option>)}</select></label>}
    {data && <DraftOf key={question?.id ?? ''} workspace={workspace} idea={ideas.get(idea.id) ?? idea} question={question} drafts={data.drafts} ideas={ideas} read={read} />}
  </section>;
}

// ---- 4. The scope of the matrix ----------------------------------------------------------------------------------------------------
/** null: every idea. Until the question is read nothing is shown as belonging to it. */
export function useCompared(workspace, { question, compare }) {
  const wanted = question && compare !== null ? question : null;
  const { data } = useResearch(wanted ? workspace : null);
  return wanted ? data?.questions.find((row) => row.id === wanted)?.ideas ?? [] : null;
}

export function CompareScope({ workspace, address }) {
  const id = useId();
  const { data, error } = useResearch(workspace);
  const [last, setLast] = useState(address.question);
  if (address.question && address.question !== last) setLast(address.question);
  const open = data?.questions.filter((row) => row.ideas.length || row.id === address.question) ?? [];
  if (!open.length && !error) return null;
  return <div className="mb-3 flex flex-wrap items-end gap-2 text-xs">
    <label className="min-w-0 basis-60" htmlFor={id}>Compare
      <select id={id} className={field} value={address.question ?? ''} onChange={(event) => address.go(event.target.value ? { question: event.target.value, compare: '1' } : {})}>
        <option value="">All open ideas</option>{open.map((row) => <option key={row.id} value={row.id}>{row.text}</option>)}</select></label>
    {address.question && <button type="button" className={button} onClick={() => address.go({ question: address.question })}>‹ Back to the question</button>}
    {error && <p role="alert" className="basis-full">{error}</p>}
  </div>;
}
