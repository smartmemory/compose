import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useWorkspace } from '../../../contexts/WorkspaceContext.jsx';
import { createStratumDataClient } from '../../../lib/clients/stratum.js';
import { NOT_RECORDED, projectName } from '../../../lib/clients/stratumProject.js';
import { laneEvidence, lessonsAddress, lessonsPlace } from '../../../lib/laneLessons.js';
import { wsFetch } from '../../../lib/wsFetch.js';
import { TREND_TITLES } from './KpiTiles.jsx';
import { History } from './LessonHistory.jsx';
import LessonRun from './LessonRun.jsx';

/**
 * LaneLessons — the lessons and runs of the lane whose trend was pressed (COMP-V2-ACCEPTANCE-FIXES-1, row 064). It stands in
 * place of the Process page, which stays mounted, so Back finds it as it was. What belongs to the lane: lib/laneLessons.js.
 *
 * 1. The way there and back: useLessonsPlace
 * 2. The reading
 * 3. The page
 */
const client = createStratumDataClient();
const button = 'rounded-md border border-border px-3 py-1.5 font-medium hover:bg-accent disabled:opacity-60';
const FIRST = 10;

// ---- 1. The way there and back ------------------------------------------------------------------------------------------
/** The place is in the address, so the browser's Back and a copied link work. `view` is the Process page's scroll container. */
export function useLessonsPlace(view) {
  const [place, setPlace] = useState(() => lessonsPlace(window.location.search));
  const left = useRef(null); // where the reader was; `pushed`: whether the entry behind this one is that page
  const last = useRef(place);
  useEffect(() => {
    const onPop = () => setPlace((was) => {
      const now = lessonsPlace(window.location.search);
      return now?.lane === was?.lane && now?.trend === was?.trend ? was : now;
    });
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = place;
    if (place || !was) return;
    const pressed = [...(view.current?.querySelectorAll('[data-lessons]') ?? [])].find((el) => el.dataset.lessons === was.trend);
    if (left.current) view.current.scrollTop = left.current.scroll;
    pressed?.focus({ preventScroll: !!left.current });
  }, [place, view]);
  const go = useCallback((lane, trend) => {
    const next = { lane, trend };
    left.current = { scroll: view.current?.scrollTop ?? 0, pushed: true };
    window.history.pushState(window.history.state, '', window.location.pathname + lessonsAddress(window.location.search, next));
    setPlace(next);
  }, [view]);
  const back = useCallback(() => {
    if (left.current?.pushed) { window.history.back(); return; }
    // Opened from a link: the entry behind this one is somebody else's page.
    window.history.replaceState(window.history.state, '', window.location.pathname + lessonsAddress(window.location.search, null));
    setPlace(null);
  }, []);
  return { place, go, back };
}

// ---- 2. The reading -----------------------------------------------------------------------------------------------------
async function body(path) {
  const response = await wsFetch(path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

async function readLane({ lane, revision, workspaceId }) {
  const [units, runs, lessons] = await Promise.all([
    body(`/api/process/evidence?${new URLSearchParams({ lane, revision, list: 'ids' })}`), client.listRuns(), body('/api/process/lessons'),
  ]);
  if (!Array.isArray(runs) || lessons.workspaceId !== workspaceId || lessons.schema !== 'stratum.lesson-evidence.v1') throw new Error('unexpected reading');
  return laneEvidence({ unitIds: units.unitIds, runs, lessons });
}

// ---- 3. The page --------------------------------------------------------------------------------------------------------
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const when = (at) => (at ? new Date(at).toLocaleString() : 'time not recorded');

function Runs({ rows }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return <p>No run is recorded for this lane.</p>;
  return <>
    <ul aria-label="Runs of this lane" className="divide-y divide-border">
      {(all ? rows : rows.slice(0, FIRST)).map((run) => (
        <li key={run.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div className="min-w-0">
            <p className="font-medium">{run.label ?? run.flowName}</p>
            <p className="text-muted-foreground">{run.displayStatus ?? run.status} · started {when(run.startedAt)} · {projectName(run.project) ?? NOT_RECORDED}</p>
          </div>
          <LessonRun runId={run.id} stepId={null} />
        </li>
      ))}
    </ul>
    {rows.length > FIRST && !all && <button type="button" className={button} onClick={() => setAll(true)}>Show all {rows.length} runs</button>}
  </>;
}

function Share({ found, lane, onChanged }) {
  const { reading, runs, runsWithoutLane, lessonsOfOtherLanes, lessonsWithoutLane } = found;
  return <>
    <section aria-label="Lessons of this lane" className="rounded-lg border border-border bg-card p-3">
      <h4 className="text-sm font-semibold">Lessons</h4>
      {reading.revisions.length ? <History reading={reading} lane={lane} onChanged={onChanged} /> : <p>No lesson is recorded for this lane.</p>}
      {!reading.revisions.length && reading.issues.length > 0 && <p>The lesson history has gaps, so one may be missing here.</p>}
      {lessonsOfOtherLanes > 0 && <p className="text-muted-foreground">{plural(lessonsOfOtherLanes, 'lesson belongs', 'lessons belong')} to runs of other lanes.</p>}
      {lessonsWithoutLane > 0 && <p className="text-muted-foreground">{plural(lessonsWithoutLane, 'lesson names no lane', 'lessons name no lane')}: the runs behind {lessonsWithoutLane === 1 ? 'it' : 'them'} name no work item.</p>}
    </section>
    <section aria-label="Runs" className="rounded-lg border border-border bg-card p-3">
      <h4 className="text-sm font-semibold">Runs</h4>
      <Runs rows={runs} />
      {runsWithoutLane > 0 && <p className="text-muted-foreground">{runsWithoutLane === 1 ? '1 run names no work item, so its lane is not known.' : `${runsWithoutLane} runs name no work item, so their lane is not known.`}</p>}
    </section>
  </>;
}

/** `stamps` is `sources.stamps` of GET /api/process: its lanes carry the revision the lane's work items are read at. */
export default function LaneLessons({ place, label, stamps, onBack }) {
  const { workspace, loading, error } = useWorkspace();
  const { lane, trend } = place;
  const lanes = stamps?.value?.lanes;
  const revision = lanes && Object.hasOwn(lanes, lane) ? lanes[lane].revision ?? null : null;
  const absent = !!lanes && !Object.hasOwn(lanes, lane);
  const [found, setFound] = useState(null);
  const [state, setState] = useState('reading');
  const [tries, setTries] = useState(0);
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const workspaceId = workspace?.id ?? null;
  useEffect(() => {
    if (absent) return undefined;
    if (loading) { setState('reading'); return undefined; }
    if (error || !workspaceId || !revision) { setState('failed'); return undefined; }
    let active = true;
    setState('reading');
    readLane({ lane, revision, workspaceId }).then(
      (got) => { if (active) { setFound(got); setState('ready'); } },
      () => { if (active) { setFound(null); setState('failed'); } },
    );
    return () => { active = false; };
  }, [lane, revision, workspaceId, loading, error, absent, tries]);

  const title = TREND_TITLES[trend];
  return (
    <section aria-label={`Lessons and runs · ${label}`} className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-3 text-xs [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className={button} onClick={onBack} aria-label="Back to Process">← Back to Process</button>
        {!absent && <button type="button" className={button} disabled={state === 'reading'} onClick={() => setTries((n) => n + 1)}>Read again</button>}
      </div>
      <div>
        <h3 ref={heading} tabIndex={-1} className="text-sm font-semibold focus:outline-none">Lessons and runs · {label}</h3>
        <p className="text-muted-foreground">{title ? `From the trend "${title}". ` : ''}A run belongs to this lane when the work item it names is one of the lane&apos;s. A lesson belongs here when it came from, or was offered to, such a run. This does not say why the trend moved.</p>
      </div>
      {absent && <p>There is nothing to look up: no work item is recorded for this lane.</p>}
      {!absent && state === 'reading' && <p role="status">Reading lessons and runs…</p>}
      {!absent && state === 'failed' && <p role="alert">The lessons and runs of this lane could not be read. This does not mean there are none.</p>}
      {!absent && found && <Share found={found} lane={{ id: lane, label }} onChanged={() => setTries((n) => n + 1)} />}
    </section>
  );
}
