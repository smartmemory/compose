import React from 'react';
import LessonActions, { Proposal } from './LessonActions.jsx';
import LessonRun from './LessonRun.jsx';
import RevisionOutcomes from './RevisionOutcomes.jsx';
import { lessonComparison } from '../../../lib/lessonComparison.js';
import { count, missingOf, reviewWords, stamp, storyOf } from '../../../lib/lessonView.js';

/**
 * LessonView — one lesson in one place (COMP-ROOM-LEARNING, rows B-LG and 066): what is missing, the proposal and its review,
 * whether it was used, the runs without it, every text it has had, and what was decided. `texts` draws the texts themselves.
 *
 * 1. Used?  2. The runs without it  3. The lesson
 */
const heading = 'font-semibold';

// ---- 1. Used? ------------------------------------------------------------------------------------------------------------
function Used({ lesson }) {
  const { texts, offers, used, known, records } = lesson;
  const cells = [
    ['Texts', texts.length], ['Offered', offers.length],
    ['Use reported', records && used ? used : '—'], ['Result known', known || (offers.length ? '—' : 0)],
  ];
  return <section aria-label="Has the guidance been used?">
    <h5 className={heading}>Has the guidance been used?</h5>
    <dl className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
      {cells.map(([name, value]) => <div key={name} className="rounded border border-border p-2"><dt className="text-muted-foreground">{name}</dt><dd className="text-sm font-semibold">{value}</dd></div>)}
    </dl>
    <p className="mt-1 text-muted-foreground">
      {offers.length > used && offers.length > 0 && `Use is not known for ${offers.length - used} of ${count(offers.length, 'offer')}. `}
      Use counts only when the step&apos;s own answer says that it followed the lesson. An offer is not use.</p>
  </section>;
}

// ---- 2. The runs without it ----------------------------------------------------------------------------------------------
const OUTCOMES = { held: 'Step succeeded', 'not-holding': 'Failure recurred', unknown: 'Outcome unknown' };

export function RunsWithout({ group }) {
  const columns = ['Runs', 'Succeeded', 'Recurred', 'Unknown'];
  const rows = [['Got this text', group.offered], ['Did not get it', group.without]];
  return <section aria-label="Runs without the lesson" className="space-y-1 ro-totals">
    <h5 className={heading}>Runs with and without this text</h5>
    <p>Step {group.steps.join(', ')} of {group.flow}, {stamp(group.from)} to {group.to ? stamp(group.to) : 'now'}.</p>
    <table className="w-full text-left tabular-nums [overflow-wrap:normal] max-sm:text-[11px]">
      <thead className="text-muted-foreground"><tr><th scope="col" className="font-normal"><span className="sr-only">Runs</span></th>
        {columns.map((name) => <th key={name} scope="col" className="px-1 font-normal">{name}</th>)}</tr></thead>
      <tbody>{rows.map(([name, side]) => <tr key={name} className="border-t border-border"><th scope="row" className="py-1 font-medium">{name}</th>
        {[side.runs, side.held, side.cameBack, side.unknown].map((n, i) => <td key={i} className="px-1"><span aria-hidden="true">{columns[i]}</span>{n}</td>)}</tr>)}</tbody>
    </table>
    {group.tooFew && <p><strong>Too few to compare.</strong> Each side needs at least {group.minKnown} runs with a known result.</p>}
    <p className="text-muted-foreground">The runs can differ in other ways. These counts do not show that the lesson caused a result.</p>
    {group.others.length > 0 && <details><summary className="cursor-pointer">See the runs that did not get it ({group.others.length})</summary>
      <ul className="max-h-64 overflow-auto">{group.others.map((row) => <li key={`${row.runId} ${row.stepId}`} className="border-t border-border py-2">
        {row.stepId} · {OUTCOMES[row.outcome]} · Started {stamp(row.at)} <LessonRun runId={row.runId} stepId={row.stepId} /></li>)}</ul></details>}
  </section>;
}

// ---- 3. The lesson -------------------------------------------------------------------------------------------------------
function stateOf({ state, active }) {
  if (state === 'withdrawn') return 'No longer offered';
  return active ? 'In the project guidance' : 'Not in the project guidance';
}

/** `deliver`: whether new runs are offered guidance at all. Without `onChanged` the view only reads. */
export default function LessonView({ lesson, deliver, lane, onChanged, single, incomplete, children }) {
  const { records, current, proposal, proposals, texts } = lesson;
  const pair = lane ? null : lessonComparison(lesson);
  const featured = single && pair && !pair.unavailable;
  const missing = missingOf(lesson, { deliver });
  const story = storyOf(lesson);
  const number = (row) => texts.find((text) => text.revisionId === row.revisionId)?.number;
  return <>
    {featured && <RevisionOutcomes {...{ pair, incomplete }} />}
    <details className="rounded-md border border-border p-2" data-lesson="">
      <summary className="cursor-pointer">
        {featured && <span className="font-semibold">Guidance and review · </span>}<strong>{current.flow} · {current.guidance || current.claim}</strong>
        <span className="block text-muted-foreground">{stateOf(lesson)}
          {current.recurrence && ` · Source observations · The failure was seen ${count(current.recurrence.records, 'time')} in ${count(current.recurrence.distinctRuns, 'run')} of this project`}</span>
        {proposal && <span className={`block ${proposal.review.state === 'overdue' ? 'font-semibold text-destructive' : ''}`}>{reviewWords(proposal)}</span>}
      </summary>
      <div className="mt-3 space-y-4">
        {!featured && <RevisionOutcomes {...{ pair, incomplete }} />}
        {!records && <p role="note">The installed Stratum is too old to record proposals, reported use, review dates or runs without the lesson. Update Stratum to see and record them.</p>}
        {missing.length > 0 && <section aria-label="Still missing"><h5 className={heading}>Still missing</h5>
          <ul className="ml-4 list-disc">{missing.map((line) => <li key={line}>{line}</li>)}</ul></section>}
        {records && <section aria-label="Proposal and review" className="space-y-2"><h5 className={heading}>Proposal and review</h5>
          {proposal ? <Proposal proposal={proposal} number={number(proposal)} lane={lane} /> : <p>No proposal is recorded.</p>}
          {proposals.length > 1 && <details><summary className="cursor-pointer">Earlier proposals ({proposals.length - 1})</summary>
            <div className="space-y-3">{proposals.slice(0, -1).reverse().map((row) => <Proposal key={row.proposalId} proposal={row} number={number(row)} lane={lane} />)}</div></details>}
          {onChanged && <LessonActions lesson={lesson} lane={lane} onChanged={onChanged} />}</section>}
        <Used lesson={lesson} />
        <section aria-label="Texts of this lesson" className="space-y-2"><h5 className={heading}>Texts of this lesson</h5>{children}</section>
        {story.length > 0 && <section aria-label="What happened"><h5 className={heading}>What happened</h5>
          <ol className="ml-2 border-l border-border pl-3">{story.map((row, i) => <li key={i} className="py-1">
            <strong>{row.what}</strong> · {stamp(row.at)} · {row.who}{row.reason && <p>{row.reason}</p>}{row.fixRef && <p>Fix · <code>{row.fixRef}</code></p>}</li>)}</ol></section>}
      </div>
    </details>
  </>;
}
