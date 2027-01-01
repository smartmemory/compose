// A workflow step can fail without a matching Compose build. The user picks
// a workspace history record. Never guess by name, unit, date or attempt number.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, ChevronRight, History, RefreshCw, Search } from 'lucide-react';
import { useWorkspaceRead } from '../components/roadmap/reader/useReader.js';
import { buildDisposition, buildLabel } from '../lib/buildDisposition.js';
import { withWork } from '../lib/buildWork.js';
import { graphStatus, disputed } from '../components/roadmap/reader/model.js';
import { AGENT_JOBS } from './AgentJobs.jsx';
import { BuildMessage, BUILD_DOCUMENT } from './BuildDocument.jsx';
import { indexFeatures } from './monitor/portfolio.js';
import { directory } from './monitor/productDirectory.js';
import { durationText } from './taskExecution.js';
import { failureWords } from '../lib/buildFailure.js';
import { damagedBuildsWords } from '../lib/sourceWords.js';
import { isRemoteMode } from '../lib/wsUrl.js';
import { AttemptSteps, RunCost } from '../components/build/AttemptSteps.jsx';
import { eligibleAttempt } from '../components/build/retryAttempt.js';
import { RetryReading } from './RetryReading.jsx';
import { attemptKey, canOpenRun, openRun, runButton } from '../components/build/attemptRun.js';
import { useNavigation } from '../lib/navigation.jsx';
import './workspace-builds.css';

export const WORKSPACE_BUILDS = 'Workspace builds';
const LIMIT = 50;
const PAGE = 6;

export function FindBuild({ show, workspaceId, shortcut = false }) {
  if (!workspaceId || !show || isRemoteMode()) return null;
  return <button className={shortcut ? 'build-shortcut' : 'find-build'} aria-haspopup={shortcut ? 'dialog' : undefined} type="button" onClick={event => {
    event.currentTarget.focus({ preventScroll: true });
    show({ kind: WORKSPACE_BUILDS, workspaceId });
  }}>
    <History aria-hidden="true" /> Find a build {!shortcut && <ChevronRight aria-hidden="true" />}
  </button>;
}

function date(at) {
  return Number.isFinite(Date.parse(at)) ? new Date(at).toLocaleString('en-US', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit',
    timeZoneName: 'short',
  }) : 'Time unavailable';
}

// An old code may now refer to a renamed feature. This is a display hint
// from the current roadmap, never a binding to this workflow or its jobs.
export function buildNames(roadmap) {
  const index = indexFeatures(roadmap?.features ?? []);
  const products = directory(roadmap?.portfolio?.products);
  const projects = directory(roadmap?.portfolio?.projects);
  return code => {
    const hints = index.get(code);
    if (!hints?.length) return '';
    if (hints.length > 1) return 'Multiple roadmap matches';
    const feature = hints[0];
    const { product, project, title } = feature;
    const labels = [...new Set([products.display(product), projects.display(project), title].filter(Boolean))];
    const state = !roadmap.error && feature.status && !disputed(feature) ? 'Roadmap · ' + graphStatus(feature) : '';
    return (roadmap.error ? 'Last known roadmap · ' : '') + [...labels, state].filter(Boolean).join(' · ');
  };
}

function StepStrip({ steps }) {
  if (!steps?.length || steps.length > 40) return null;
  const title = steps.map(s => (s.id || 'Unnamed step') + ' · ' + (s.status || 'Unknown')).join(', ');
  return <div className="step-strip" role="img" aria-label={title} title={title}>
    {steps.map((step, i) => <i key={i} data-outcome={step.status} />)}
  </div>;
}

const resultLabel = row => ['complete', 'completed'].includes(buildDisposition(row)) ? 'Run finished' : buildLabel(row);

function Build({ row, name, inspect, retryWorkspace, hiddenLatest, left, onLeave }) {
  const nav = useNavigation();
  const root = useRef(null);
  // This panel stays mounted, hidden, while the run is shown. Effects start again when it is shown once more;
  // the frame lets the drawer place its own focus first.
  useEffect(() => {
    if (!left) return undefined;
    const frame = requestAnimationFrame(() => {
      const button = runButton(root.current, left.run);
      if (!button) return;
      button.closest('details').open = true;
      button.focus({ preventScroll: true });
      const dialog = button.closest('dialog');
      if (dialog) dialog.scrollTop = left.scroll;
    });
    return () => cancelAnimationFrame(frame);
  }, [left]);
  const status = buildDisposition(row);
  const why = failureWords(row.failureReason);
  const failed = row.steps?.filter(step => step.status === 'failed') ?? [];
  return <article ref={root} className="workspace-build" data-result={status}>
    <div className="build-identity">
      <strong>{row.featureCode}</strong>
      <b>{resultLabel(row)}</b>
    </div>
    {name && <div className="build-name">{name}</div>}
    <small>{row.completedAt ? 'Ended ' + date(row.completedAt) : 'Finish time unavailable'}
      {Number.isFinite(row.durationMs) && row.durationMs > 0 && <span className="build-duration"> · {durationText(row.durationMs)}</span>}</small>
    <StepStrip steps={row.steps} />
    {!!failed.length && <div className="failed-steps">
      {failed.map((step, index) => <div key={index}>
        <strong>{step.id || 'Unnamed step'}</strong>
        {step.summary && step.summary !== row.failureReason && <BuildMessage text={step.summary} inspect={inspect} />}
      </div>)}
    </div>}
    {!failed.length && status === 'failed' && <p>No failed step recorded.</p>}
    {why ? <BuildMessage text={why.text} inspect={inspect} /> : status === 'failed' && !failed.some(step => step.summary) && <p>No cause recorded.</p>}
    {hiddenLatest && ['failed', 'aborted'].includes(status) && <small className="build-newer">
      Latest result outside this search · {resultLabel(hiddenLatest)} · {date(hiddenLatest.completedAt)}
    </small>}
    <details>
      <summary>Attempt details</summary>
      {canOpenRun(nav, row.flowId)
        ? <button type="button" className="ghost" data-run={row.flowId} onClick={event => {
            onLeave({ key: attemptKey(row), run: row.flowId, scroll: event.currentTarget.closest('dialog')?.scrollTop ?? 0 });
            openRun(nav, row.flowId);
          }}>Open run · {row.flowId}</button>
        : <small>{row.flowId ? 'Run · ' + row.flowId : 'No run ID recorded'}</small>}
      <small>Started · {date(row.startedAt)}</small>
      {row.retryOf?.completedAt && <small>Retry of the build ending {date(row.retryOf.completedAt)}</small>}
      <small><RunCost row={row} /></small>
      {row.steps?.length ? <AttemptSteps steps={row.steps} /> : <small>Step details unavailable.</small>}
      {why?.raw && <p>Original message · {why.raw}</p>}
    </details>
    {retryWorkspace && <RetryReading row={row} workspaceId={retryWorkspace} />}
  </article>;
}

function matches(row, name, words) {
  const haystack = [name, row.featureCode, row.flowId, resultLabel(row), row.failureReason,
    ...(row.steps ?? []).flatMap(step => [step.id, step.summary])].filter(Boolean).join(' ').toLowerCase();
  return words.every(word => haystack.includes(word));
}

export function WorkspaceBuilds({ workspace, workspaceId, origin, roadmap, shell, show, stack }) {
  if (!workspaceId || workspaceId !== origin || isRemoteMode()) {
    return <p role="status">The original workspace is no longer available.</p>;
  }
  const wiki = shell?.workspaceId === workspaceId && shell?.wikiWorkspace;
  const inspect = wiki && show ? (row, title) => show({
    kind: BUILD_DOCUMENT, workspaceId, wiki, title, code: row.featureCode, ended: date(row.completedAt),
  }) : null;
  return <BuildList key={workspaceId} workspace={workspace || workspaceId} workspaceId={workspaceId} roadmap={roadmap}
    inspect={inspect} show={show} fromTask={stack?.[0]?.kind !== WORKSPACE_BUILDS} />;
}

function BuildList({ workspace, workspaceId, roadmap, inspect, show, fromTask }) {
  const nameOf = useMemo(() => buildNames(roadmap), [roadmap?.features, roadmap?.portfolio, roadmap?.error]);
  const [search, setSearch] = useState('');
  const [feature, setFeature] = useState('');
  const [revision, refresh] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  // The attempt a run was opened from, held until the person acts in this panel again.
  const [left, leave] = useState(null);
  const movedOn = () => { if (left) leave(null); };
  const query = new URLSearchParams({ limit: LIMIT + 1 });
  if (feature) query.set('featureCode', feature);
  const source = useWorkspaceRead(workspaceId, '/api/builds?' + query, revision);
  const rows = source.data?.builds;
  const error = source.error || source.none || (source.data && (!Array.isArray(rows) ||
    rows.some(row => !row?.featureCode || (feature && row.featureCode !== feature))));
  const words = search.trim().toLowerCase().split(/\s+/);
  const recent = error || !rows ? [] : rows.slice(0, LIMIT);
  const checkCopies = recent.some(row => ['complete', 'completed'].includes(buildDisposition(row)));
  const copies = useWorkspaceRead(workspaceId, checkCopies ? '/api/build/work' : null, revision);
  const work = Array.isArray(copies.data?.work) ? copies.data.work : [];
  const ordered = recent.map((row, index) => ({ row: withWork(row, work), index, name: nameOf(row.featureCode) }));
  const matchesQuery = ordered.filter(({ row, name }) => matches(row, name, words));
  // Explain a missing retry only if the search has hidden the later record.
  const hidden = new Map();
  if (search.trim() && !source.data?.damaged) {
    for (const { row } of ordered) if (!hidden.has(row.featureCode)) hidden.set(row.featureCode, row);
    for (const { row } of matchesQuery) if (hidden.get(row.featureCode) === row) hidden.delete(row.featureCode);
  }
  const limited = !error && rows?.length > LIMIT;
  // A build that lands meanwhile pushes rows down: the attempt that was left stays listed, and keeps its own key.
  const leftAt = left ? matchesQuery.findIndex(({ row }) => attemptKey(row) === left.key) : -1;
  const shown = matchesQuery.slice(0, Math.max(limit, leftAt + 1));
  const seen = new Map();
  const keyed = shown.map((entry) => {
    const identity = attemptKey(entry.row);
    seen.set(identity, (seen.get(identity) ?? 0) + 1);
    return { ...entry, key: JSON.stringify([revision, feature, identity, seen.get(identity)]) };
  });
  const scope = code => {
    setFeature(code);
    setSearch('');
    setLimit(PAGE);
  };
  return <section className="workspace-builds" onPointerDownCapture={movedOn} onKeyDownCapture={movedOn}>
    <div className="pair">
      <h2>Build history · {workspace}</h2>
      <button type="button" aria-label="Refresh builds" onClick={() => refresh(n => n + 1)}>
        <RefreshCw aria-hidden="true" />
      </button>
    </div>
    {fromTask && <p className="muted">These records cover the workspace. A failed workflow step alone does not identify a build.</p>}
    {feature && <button className="ghost" type="button" onClick={() => scope('')}>Clear feature · {feature}</button>}
    <label className="field"><Search aria-hidden="true" />
      <input type="search" aria-label="Find a build" placeholder="Feature, product, step or cause"
        value={search} onChange={event => { setSearch(event.target.value); setLimit(PAGE); }} />
    </label>
    {show && <button type="button" className="agent-lookup" onClick={event => {
      event.currentTarget.focus({ preventScroll: true });
      show({ kind: AGENT_JOBS, workspaceId, search: search.trim() || feature });
    }}><Bot aria-hidden="true" /> Agent jobs <ChevronRight aria-hidden="true" /></button>}
    {error ? <p role="alert">Build history could not be read. Refresh builds to try again.</p> :
      !rows ? <p role="status">Reading build history…</p> : <>
        {copies.error && <p className="caution">Build folders unavailable. Showing recorded run results only.</p>}
        {source.data.damaged > 0 && <p className="caution">{damagedBuildsWords(source.data.damaged)}</p>}
        <p className="muted" role="status">{matchesQuery.length} of {limited ? 'the latest ' : ''}{recent.length} build records</p>
        {limited && !feature && search.trim() &&
          <button type="button" className="ghost" onClick={() => scope(search.trim())}>
            Search history for exact feature ID · {search.trim()}
          </button>}
        {!matchesQuery.length && <p>{recent.length ? 'No match in this reading.' :
          source.data.damaged ? 'No readable builds.' : feature ? 'No recorded builds for this ID.' : 'No builds recorded yet.'}</p>}
        {keyed.map(({ row, index, name, key }) =>
          <Build left={left?.key === attemptKey(row) ? left : null} onLeave={leave} name={name} hiddenLatest={hidden.get(row.featureCode)} inspect={inspect && (title => inspect(row, title))}
            key={key} row={row}
            retryWorkspace={eligibleAttempt(rows, index, source.data.damaged) ? workspaceId : null} />)}
        {shown.length < matchesQuery.length && <button type="button" className="ghost" onClick={() => setLimit(shown.length + PAGE)}>
          Show {Math.min(PAGE, matchesQuery.length - shown.length)} more
        </button>}
      </>}
  </section>;
}
