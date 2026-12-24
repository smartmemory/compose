import React, { useState } from 'react';
import { count, stamp } from '../../../lib/lessonView.js';
import { button, Form, signed } from '../../shared/RecordDiscussions.jsx';
import { Evidence, Source } from './QuestionEvidence.jsx';
import { QuestionIdeas } from './QuestionIdeas.jsx';
import { QUESTIONS, useResearch } from './useResearch.js';

/**
 * QuestionsView: something to find out, before there is an idea or a feature (COMP-ROOM-IDEAS, row R02). People write all
 * of it. Compose searches for nothing and decides nothing here.
 *
 * 1. Words that can be edited: Words, Finding
 * 2. What is still open: StillOpen
 * 3. The end of a question: Ending
 * 4. One question, and the list: Question, QuestionList
 * 5. Where it stands: QuestionsView
 */
const BY = { label: 'Your name (optional)', max: 60 };
const long = (label, max = 2000) => ({ text: { label, required: true, max, rows: 3 }, by: BY });
const NAMES = ['text', 'by'];
const columns = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(16rem,40%)),1fr))] items-start gap-4';

// ---- 1. Words that can be edited ---------------------------------------------------------------------------------------------
/** `row` is what stands now, or null. Saving names it, so that words somebody else changed meanwhile are not lost. */
function Words({ question, row, action, title, label, empty, max, read, children }) {
  const [editing, setEditing] = useState(false);
  const editable = question.state === 'open';
  return <section aria-label={title} className="space-y-1">
    <h4 className="font-semibold">{title}</h4>
    {!editing && (row ? <><p className="whitespace-pre-wrap">{row.text}</p><p className="text-muted-foreground">{signed(row)}</p></> : <p className="text-muted-foreground">{empty}</p>)}
    {editable && (editing ? <Form label={title} submit="Save" route={QUESTIONS} fields={long(label, max)} names={NAMES} initial={{ text: row?.text ?? '' }} read={read} onClose={() => setEditing(false)}
      make={(typed) => ({ action, id: question.id, of: row?.mark ?? null, ...typed })} />
      : <button type="button" className={button} aria-label={`${row ? 'Edit' : 'Write'}: ${title}`} onClick={() => setEditing(true)}>{row ? 'Edit' : 'Write it down'}</button>)}
    {children}
  </section>;
}

function Finding({ question, read }) {
  return <Words {...{ question, read }} row={question.finding} action="finding" title="Working finding" label="What it looks like so far" max={4000} empty="Nothing is concluded yet.">
    {question.earlier.length > 0 && <details><summary className="cursor-pointer">Earlier findings ({question.earlier.length})</summary>
      <ol className="mt-1 space-y-2">{question.earlier.map((row, index) => <li key={row.mark ?? index} className="border-l-2 border-border pl-2">
        <p className="whitespace-pre-wrap">{row.text}</p><p className="text-muted-foreground">{signed(row)}</p></li>)}</ol></details>}
  </Words>;
}

// ---- 2. What is still open -----------------------------------------------------------------------------------------------------
function OpenPoint({ question, row, read }) {
  const [answering, setAnswering] = useState(false);
  return <li className="space-y-1 border-l-2 border-border pl-2" data-open-point={row.answer ? 'answered' : 'open'}>
    <p className="whitespace-pre-wrap">{row.text ?? 'Unknown'}</p>
    {row.answer ? <><p className="whitespace-pre-wrap">Answer: {row.answer.text}</p><p className="text-muted-foreground">{signed(row.answer)}</p></> : <p className="text-muted-foreground">Still open · {signed(row)}</p>}
    {question.state === 'open' && !row.answer && row.mark && (answering
      ? <Form label="Answer this" submit="Save answer" route={QUESTIONS} fields={long('Answer')} names={NAMES} read={read} onClose={() => setAnswering(false)} make={(typed) => ({ action: 'answer', id: question.id, of: row.mark, ...typed })} />
      : <button type="button" className={button} onClick={() => setAnswering(true)}>Answer</button>)}
  </li>;
}

function StillOpen({ question, read }) {
  const [adding, setAdding] = useState(false);
  return <section aria-label="Still open" className="space-y-2">
    <h4 className="font-semibold">Still open</h4>
    {!question.unresolved.length && <p className="text-muted-foreground">Nobody has written down what is still open.</p>}
    <ul className="space-y-2">{question.unresolved.map((row, index) => <OpenPoint key={row.mark ?? index} {...{ question, row, read }} />)}</ul>
    {question.state === 'open' && (adding
      ? <Form label="Still open" submit="Save" route={QUESTIONS} fields={long('What is not known yet')} names={NAMES} read={read} onClose={() => setAdding(false)} make={(typed) => ({ action: 'unresolved', id: question.id, ...typed })} />
      : <button type="button" className={button} onClick={() => setAdding(true)}>＋ Add an open point</button>)}
  </section>;
}

// ---- 3. The end of a question --------------------------------------------------------------------------------------------------
const REASON = { reason: { label: 'Reason', required: true, max: 1000, rows: 2 }, by: BY };

function Ending({ question, read }) {
  const [asking, setAsking] = useState(false);
  const open = question.state === 'open';
  const left = question.unresolved.filter((row) => !row.answer).length;
  const words = open ? 'Close this question' : 'Open it again';
  return <section aria-label="End of the question" className="space-y-1 border-t border-border pt-3">
    {!open && <p><span className="font-medium">Closed.</span> Reason: {question.closed?.reason ?? 'unknown'} · {signed(question.closed ?? {})}</p>}
    {left > 0 && (asking || !open) && <p>{count(left, 'point')} still open. {open ? 'Closing keeps that on record.' : ''}</p>}
    {asking ? <Form label={words} submit={words} route={QUESTIONS} fields={REASON} names={['reason', 'by']} read={read} onClose={() => setAsking(false)} make={(typed) => ({ action: open ? 'close' : 'reopen', id: question.id, ...typed })} />
      : <button type="button" className={button} onClick={() => setAsking(true)}>{words}</button>}
  </section>;
}

// ---- 4. One question, and the list -----------------------------------------------------------------------------------------------
function Question({ workspace, question, drafts, read, address, returned, onSelect, CaptureForm }) {
  const [wording, setWording] = useState(false);
  return <article aria-label="Question" className="space-y-4">
    <button type="button" className={button} onClick={() => address.go({ question: '' })}>‹ All questions</button>
    <div className="space-y-1">
      <h3 className="whitespace-pre-wrap text-base font-semibold">{question.text}</h3>
      <p className="text-muted-foreground">Asked {stamp(question.askedAt)} · {signed(question)}</p>
      {question.state === 'open' && (wording
        ? <Form label="Change the question" submit="Save" route={QUESTIONS} fields={long('Question')} names={NAMES} initial={{ text: question.text }} read={read} onClose={() => setWording(false)} make={(typed) => ({ action: 'reword', id: question.id, of: question.mark, ...typed })} />
        : <button type="button" className={button} onClick={() => setWording(true)}>Change the wording</button>)}
    </div>
    <div className={columns}>
      <Evidence {...{ workspace, question, read, returned }} onOpen={(evidence) => address.go({ question: question.id, evidence })} />
      <div className="space-y-4"><Finding {...{ question, read }} /><StillOpen {...{ question, read }} />
        <Words {...{ question, read }} row={question.next} action="next" title="Next test" label="What to try next" empty="No next test is written down." /></div>
      <QuestionIdeas {...{ workspace, question, drafts, read, onSelect, CaptureForm }} onCompare={() => address.go({ question: question.id, compare: '1' })} />
    </div>
    <Ending {...{ question, read }} />
  </article>;
}

const rests = (question) => [question.evidence.length ? count(question.evidence.length, 'piece of evidence', 'pieces of evidence') : 'no evidence yet',
  `${question.unresolved.filter((row) => !row.answer).length} still open`, count(question.ideas.length, 'idea')].join(' · ');

function QuestionList({ questions, read, address }) {
  const [asking, setAsking] = useState(false);
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2"><h3 className="flex-1 text-sm font-semibold">Questions</h3>
      {!asking && <button type="button" className={button} onClick={() => setAsking(true)}>New question</button>}</div>
    <p className="text-muted-foreground">Something to find out, before there is an idea or a feature. People write everything here, Compose does not search by itself.</p>
    {asking && <Form label="New question" submit="Save question" route={QUESTIONS} fields={long('What do you want to find out?')} names={NAMES} read={read} make={(typed) => ({ action: 'ask', ...typed })}
      onClose={(saved) => { setAsking(false); if (saved?.id) address.go({ question: saved.id }); }} />}
    {!questions.length && !asking && <p>No question yet.</p>}
    <ul className="space-y-2">{questions.map((question) => <li key={question.id}>
      <button type="button" data-question={question.state} className="block w-full space-y-1 rounded border border-border p-3 text-left hover:bg-accent" onClick={() => address.go({ question: question.id })}>
        <span className="block font-medium">{question.text}</span>
        <span className="block text-muted-foreground">{question.state === 'open' ? 'Open' : 'Closed'} · {rests(question)}</span></button></li>)}</ul>
  </div>;
}

// ---- 5. Where it stands ----------------------------------------------------------------------------------------------------------
/** In the Ideas room, instead of the cards. `CaptureForm` is the room's own form for a new idea. */
export default function QuestionsView({ workspace, address, revision, onSelect, CaptureForm }) {
  const { data, error, read } = useResearch(workspace, revision);
  const [returned, setReturned] = useState(null);
  if (address.evidence && address.evidence !== returned) setReturned(address.evidence);
  const question = data?.questions.find((row) => row.id === address.question);
  const source = question?.evidence.find((row) => row.mark === address.evidence);
  return <div className="min-w-0 text-xs [overflow-wrap:anywhere]">
    {error && <div role="alert" className="mb-2 flex flex-wrap items-center gap-2"><span>{error}</span><button type="button" className={button} onClick={read}>Read it again</button></div>}
    {!data && !error && <p role="status">Reading…</p>}
    {data && address.question && !question && <div role="alert" className="mb-2 flex flex-wrap items-center gap-2"><span>This question is not in this project.</span><button type="button" className={button} onClick={() => address.go({ question: '' })}>All questions</button></div>}
    {data && !address.question && <QuestionList questions={data.questions} {...{ read, address }} />}
    {question && address.evidence && <Source {...{ workspace, question }} row={source} onBack={() => address.go({ question: question.id })} />}
    {question && !address.evidence && <Question key={question.id} {...{ workspace, question, read, address, returned, onSelect, CaptureForm }} drafts={data.drafts} />}
  </div>;
}
