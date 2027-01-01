// Look back from Monitor, even when an old job has no current task or build.
// Read once per visit or explicit refresh. A project check is not live tracking.
import React, { useMemo, useState } from 'react';
import { ChevronDown, RefreshCw, Search } from 'lucide-react';
import { useWorkspaceRead } from '../components/roadmap/reader/useReader.js';
import { summaryTitle } from '../components/roadmap/reader/shortlist.js';
import { isRemoteMode } from '../lib/wsUrl.js';
import { JobEvidence } from './TaskExecution.jsx';
import { attemptState, checkedJob, durationOf, durationText, jobKey, workspaceJobs } from './taskExecution.js';
import './agent-jobs.css';

export const AGENT_JOBS = 'Agent jobs';
const PAGE = 8;
const when = at => new Date(at).toLocaleString('en-US', {
  year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

function Detail({ workspace, source, row }) {
  const params = new URLSearchParams({ cut: source.cut, job: row.job });
  const read = useWorkspaceRead(workspace, '/api/units/' + encodeURIComponent(row.unit) + '/activity?' + params);
  if (read.error || read.none) return <p role="alert">Job unavailable. Refresh agent jobs to check again.</p>;
  if (!Object.hasOwn(read, 'data')) return <p role="status">Checking this attempt…</p>;
  const verified = checkedJob(workspace, source, row, read.data);
  return verified ? <div className="execution"><JobEvidence row={verified} compact /></div> :
    <p className="caution" role="status">This job changed or could not be verified. Refresh agent jobs to check again.</p>;
}

function matches(row, title, query) {
  const p = row.placement ?? {};
  const haystack = [row.project, row.feature, title, row.unit, row.job, row.wave, row.run, row.step, p.session,
    p.lane, p.label, p.host, p.engine, p.model, attemptState(row)].filter(Boolean).join(' ').toLowerCase();
  return query.every(word => haystack.includes(word));
}

function JobList({ workspace, source, reading, search, pinned, pin, limit, more }) {
  const titles = useMemo(() => new Map(source.features.map(f => [f.id, summaryTitle(f.title)])), [source.features]);
  const query = search.toLowerCase().trim().split(/\s+/);
  const rows = reading.rows.filter(row => matches(row, titles.get(row.feature), query));
  const selected = pinned ? rows.findIndex(row => jobKey(row) === pinned) : -1;
  const visible = rows.slice(0, Math.max(limit, selected + 1));
  const longest = visible.reduce((max, row) => Math.max(max, durationOf(row) ?? 0), 0);
  return <>
    <p className="muted" role="status">{rows.length} of {reading.rows.length} verified jobs · Checked {when(reading.readAt)}</p>
    {reading.partial && <p role="alert" className="caution">Some project activity could not be verified.</p>}
    {pinned && selected < 0 && <p role="status" className="caution">The selected job is no longer verified. No other job was opened.</p>}
    {!rows.length && <p>{reading.rows.length ? 'No match in this reading.' : 'No verified jobs in this reading.'}</p>}
    {visible.map(row => {
      const key = jobKey(row);
      const picked = key === pinned;
      const placement = row.placement ?? {};
      const title = titles.get(row.feature);
      const duration = durationOf(row);
      return <article key={key} className="agent-entry">
        <button type="button" aria-expanded={picked} data-state={row.state}
          onClick={() => pin(picked ? null : key)}>
          <span className="agent-id"><strong>{row.unit}</strong><b>{attemptState(row)}</b><ChevronDown aria-hidden="true" /></span>
          <span>{row.feature}{title && title !== row.feature && ' · ' + title}</span>
          <span>{[placement.engine, placement.session, placement.host].filter(Boolean).join(' · ') || 'No agent recorded'}</span>
          <small>{row.step} · Attempt {row.attempt}{row.retry ? ' · Retry ' + row.retry : ''} · {when(row.at)}</small>
          <span className="agent-duration"><i aria-hidden="true">{duration && <i style={{ width: (100 * duration / longest) + '%' }} />}</i>
            {durationText(duration)}</span>
        </button>
        {picked && <Detail {...{ workspace, source, row }} />}
      </article>;
    })}
    {visible.length < rows.length && <button className="ghost" type="button" onClick={() => more(visible.length + PAGE)}>
      Show {Math.min(PAGE, rows.length - visible.length)} more
    </button>}
  </>;
}

export function AgentJobs({ origin, workspaceId, initial }) {
  const current = workspaceId && workspaceId === origin && !isRemoteMode();
  const [search, find] = useState(initial ?? '');
  const [revision, refresh] = useState(0);
  const [pinned, pin] = useState(null);
  const [limit, more] = useState(PAGE);
  const source = useWorkspaceRead(current ? workspaceId : null, '/api/roadmap/reader', revision);
  const cut = source.data?.workspace === workspaceId && source.data?.cut;
  const report = useWorkspaceRead(current && cut ? workspaceId : null, '/api/builds/activity?cut=' + encodeURIComponent(cut), revision);
  const reading = useMemo(() => workspaceJobs(workspaceId, source.data, report.data), [workspaceId, source.data, report.data]);
  if (!current) return <p role="status">The original workspace is no longer available.</p>;
  const unavailable = source.error || source.none || report.error || report.none ||
    (Object.hasOwn(source, 'data') && !cut) || (Object.hasOwn(report, 'data') && !reading);
  return <section className="agent-jobs workspace-builds">
    <div className="pair"><h2>Agent jobs · {workspaceId}</h2>
      <button type="button" aria-label="Refresh agent jobs" onClick={() => refresh(n => n + 1)}><RefreshCw aria-hidden="true" /></button>
    </div>
    <p className="muted">All recorded dates in this workspace. Select an attempt to check its machine and checkout.</p>
    <label className="field"><Search aria-hidden="true" />
      <input type="search" aria-label="Find an agent job" placeholder="Work, agent, machine or session"
        value={search} onChange={event => { find(event.target.value); more(PAGE); pin(null); }} />
    </label>
    {unavailable ? <p role="alert">Agent jobs unavailable. Refresh agent jobs to try again.</p> :
      !reading ? <p role="status">Reading verified jobs…</p> :
      <JobList workspace={workspaceId} source={source.data} {...{ search, reading, pinned, pin, limit, more }} />}
  </section>;
}
