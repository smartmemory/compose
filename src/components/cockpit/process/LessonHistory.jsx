import LearningSamples from './LearningSamples.jsx';
import OutcomeTrend from './OutcomeTrend.jsx';
import LessonRun from './LessonRun.jsx';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import LessonView, { RunsWithout } from './LessonView.jsx';
import RunComparison from './RunComparison.jsx';
import { creditedReading } from '../../../../lib/learning-credit.js';
import { lessonsOf } from '../../../lib/lessonView.js';
import { useWorkspace } from '../../../contexts/WorkspaceContext.jsx';
import { isRemoteMode } from '../../../lib/wsUrl.js';
import { wsFetch } from '../../../lib/wsFetch.js';
import useKeptFilter from '../../../lib/useKeptFilter.js';

const button = 'rounded-md border border-border px-3 py-1.5 font-medium hover:bg-accent disabled:opacity-60';
const outcomeLabels = {
  held:'Step succeeded', 'not-holding':'Failure recurred', unknown:'Outcome unknown',
};
const countLabel = (count, noun) => count + ' ' + noun + (count === 1 ? '' : 's');
const verbs = { ack:'Acknowledged', dismiss:'Dismissed', retire:'Retired', reactivate:'Reactivated' };
const stamp = at => at ? new Date(at).toLocaleString() : 'Time unavailable';
const newest = (a,b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0);

function Outcomes({ rows, of, floor }) {
  const [filter, setFilter] = useKeptFilter(['lesson outcomes', of]);
  if (!rows.length) return <p>No matching offers in this reading.</p>;
  const shown = filter ? rows.filter(o => o.outcome === filter) : rows;
  return <div className="space-y-2">
    <h5 className="font-semibold">After the offer · {countLabel(rows.length,'run and step pair')}</h5>
    <div className="flex flex-wrap gap-2">
      {Object.entries(outcomeLabels).map(([key,label]) => {
        const count = rows.filter(o => o.outcome === key).length;
        return <button key={key} type="button" disabled={!count && filter !== key} aria-pressed={filter === key}
          className={button + ' flex-1 whitespace-nowrap aria-pressed:border-primary'}
          onClick={() => setFilter(filter === key ? '' : key)}>
          {label} · {count}
          <span aria-hidden="true" className="mt-1 block h-1 rounded bg-muted">
            <span className="block h-full rounded" style={{width:(100 * count / rows.length)+'%',
              background:key === 'held' ? '#22b779' : key === 'unknown' ? '#94a3b8' : '#ec9c36'}} />
          </span>
        </button>;
      })}
    </div>
    <OutcomeTrend rows={rows} floor={floor}/>
    <RunComparison rows={rows} />
    <ul className="max-h-64 overflow-auto" aria-label="Observed results" tabIndex={0}>
      {shown.map(o => <li className="border-t border-border py-2" key={JSON.stringify([o.runId,o.stepId])}>
        <strong>{o.stepId} · {outcomeLabels[o.outcome]}</strong> · {o.outcome === 'unknown' ? 'Offered ' : 'Observed '}{stamp(o.at)}
        <div className="font-mono">{o.runId}</div>
        <LessonRun runId={o.runId} stepId={o.stepId}/>
        {o.reportedUse !== undefined && <p>{o.reportedUse ? `The step reported that it followed this text · ${stamp(o.reportedUse.at)}` : 'Whether the text was used is not known.'}</p>}
        {o.uncredited && <p>The guidance changed between this offer and the last result, so that result is not credited to this text.</p>}
        {o.stepId === 'ship' && <p>Compose runs ship internally. An offer here does not reach an agent.</p>}
      </li>)}
    </ul>
  </div>;
}

/** One text: what it came from and the runs that were offered exactly this one, however many came after it. */
function TextVersion({ text: r, before, offers, group, open }) {
  return <details className="rounded-md border border-border p-2" open={open}>
    <summary className="cursor-pointer">
      <strong>Text {r.number} · {r.guidance || r.claim}</strong>
      <span className="block text-muted-foreground">{r.activeReceipt ? 'Active receipt' : 'No active receipt'}
        {' · '}{countLabel(r.origins.length,'source observation')} · {countLabel(offers.length,'offer')}</span>
    </summary>
    <div className="mt-2 space-y-2">
      {before?.guidance && before.guidance === r.guidance && <p>The same words as text {before.number}, written again from later observations.</p>}
      {r.activeReceipt && <p>Applied {stamp(r.activeReceipt.at)}</p>}
      <details><summary className="cursor-pointer">Source observations</summary>
        <p className="my-2 whitespace-pre-wrap border-l-2 border-primary pl-3">{r.claim}</p>
        <ul>{r.origins.map((o,i) => <li key={i}>{stamp(o.at)} · {o.stepId ?? 'No step'} · <code>{o.runId}</code> <LessonRun runId={o.runId} stepId={o.stepId}/></li>)}</ul>
      </details>
      <Outcomes rows={offers} of={r.revisionId} floor={group?.minKnown}/>
      {group && <RunsWithout group={group}/>}
      <details><summary className="cursor-pointer text-muted-foreground">Record IDs</summary>
        <p>Revision <code>{r.revisionId}</code></p>
        <p>Lesson group <code>{r.clusterId}</code></p>
        {r.activeReceipt && <p>Receipt <code>{r.activeReceipt.applyId}</code></p>}
      </details>
    </div>
  </details>;
}

/** `lane`: `{id, label}` when the reading is one lane's. `onChanged` reads again after a person's change. */
export function History({ reading, lane, onChanged }) {
  const { revisions, decisions, issues, offers } = reading;
  const byRevision = useMemo(() => {
    const grouped = new Map();
    for (const row of [...offers].sort(newest)) {
      if (!grouped.has(row.revisionId)) grouped.set(row.revisionId, []);
      grouped.get(row.revisionId).push(row);
    }
    return grouped;
  }, [offers]);
  const lessons = useMemo(() => lessonsOf(reading), [reading]);
  // Decisions whose lesson left no text in this reading. All others stand with their lesson.
  const loose = decisions.filter(d => !revisions.some(r => r.clusterId === d.clusterId));
  return <div className="mt-3 space-y-2 border-t border-border pt-2">
    <p className="text-muted-foreground">Snapshot · {stamp(reading.observedAt)} · Inline learning {reading.inline ? 'on' : 'off'}
      {' · '}Guidance delivery {reading.deliver ? 'on' : 'off'}</p>
    {issues.length > 0 && <details className="rounded border border-border p-2">
      <summary className="cursor-pointer">Check coverage before comparing results ({issues.length})</summary>
      <ul>{issues.map(x => <li key={x}>{x.replaceAll('-', ' ')}</li>)}</ul>
    </details>}
    {!revisions.length && !decisions.length ?
      <p>{issues.length ? 'No verified history in this reading.' : 'No revisions or decisions recorded for this workspace.'}</p> :
      <p>{countLabel(revisions.length,'revision')} · {countLabel(offers.length,'offer')} · {countLabel(decisions.length,'decision')}.
        An offer does not establish use or explain a later result.</p>}
    {!lane && <LearningSamples learning={reading.learning} texts={revisions} onChanged={onChanged} />}
    {lessons.map(lesson => <LessonView key={lesson.clusterId} single={lessons.length === 1} incomplete={issues.length > 0} lesson={lesson} deliver={reading.deliver} lane={lane} onChanged={onChanged}>
      {lesson.texts.map((text,i) => <TextVersion key={text.revisionId} text={text} before={lesson.texts[i + 1]} open={i === 0} offers={byRevision.get(text.revisionId) ?? []}
        group={lesson.groups.find(g => g.revisionId === text.revisionId)}/>)}
    </LessonView>)}
    {loose.length > 0 && <details>
      <summary className="cursor-pointer font-semibold">Decisions on lessons without a text here ({loose.length})</summary>
      <ol className="ml-2 border-l border-border pl-3">{[...loose].sort(newest).map((d,i) =>
        <li className="py-2" key={i}>
          <strong>{verbs[d.kind]}</strong> · {stamp(d.at)}{d.withdrawn && ' · Withdrawn'}
          <p>{d.reason}</p>
          {d.fixRef && <p>Fix · <code>{d.fixRef}</code></p>}
          {d.ackKinds?.length > 0 && <p>{d.ackKinds.join(', ')}</p>}
          <details><summary className="cursor-pointer text-muted-foreground">Lesson group ID</summary>
            <code>{d.clusterId}</code>
          </details>
        </li>)}</ol>
    </details>}
  </div>;
}

export function WorkspaceLessons({ id, name }) {
  const [reading, setReading] = useState(null);
  const [status, setStatus] = useState('idle');
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  /** `quiet`: after a person's change the old reading stays, with what is open in it, until the new one is there. */
  async function load({ quiet = false } = {}) {
    request.current?.abort();
    const controller = request.current = new AbortController();
    setStatus('loading');
    if (!quiet) setReading(null);
    try {
      const response = await wsFetch('/api/process/lessons', {signal:controller.signal});
      if (!response.ok) throw Error();
      const result = await response.json();
      if (result.workspaceId !== id || result.schema !== 'stratum.lesson-evidence.v1') throw Error();
      if (!controller.signal.aborted) { setReading(creditedReading(result)); setStatus('ready'); }
    } catch {
      if (!controller.signal.aborted) { setReading(null); setStatus('failed'); }
    }
  }
  return <section aria-label="Lesson history" className="min-w-0 rounded-lg border border-border bg-card p-3 text-xs [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="text-sm font-semibold">Lesson history · {name}</h3>
        <p className="text-muted-foreground">Stratum guidance for this workspace across all lanes</p></div>
      <button className={button} type="button" onClick={() => load()} disabled={status === 'loading'}>
        {status === 'loading' ? 'Reading history…' : reading ? 'Refresh history' : 'Load lesson history'}
      </button>
    </div>
    {status === 'failed' && <p role="alert">History unavailable. Check Stratum and the selected workspace, then retry.</p>}
    {reading && <History reading={reading} onChanged={() => load({ quiet:true })}/>}
  </section>;
}

export default function LessonHistory() {
  const {workspace, loading, error} = useWorkspace();
  if (isRemoteMode() || loading || error || !workspace?.id) return null;
  const name = workspace.root?.split('/').filter(Boolean).at(-1) || workspace.id;
  return <WorkspaceLessons key={workspace.id} id={workspace.id} name={name}/>;
}
