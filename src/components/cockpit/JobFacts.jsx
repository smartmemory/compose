import React, { useState } from 'react';
import EntityLink from '@/components/shared/EntityLink.jsx';
import { openJobFolder } from '@/lib/openLocalFile.js';

/**
 * JobFacts — what an open job is (COMP-ROOM-FLEET, A08-G4): when it started, its unit, its folders and their branches, as
 * GET /api/fleet found them in the records of its start. What nobody recorded reads "unknown". The unit opens its record, the
 * folder opens on the Mac (`links`, off on the phone), the branch is copied. Nothing here starts, stops or changes a job.
 */
const linkCls = 'text-left underline decoration-dotted underline-offset-2 hover:text-foreground focus-visible:outline focus-visible:outline-1 [overflow-wrap:anywhere]';

export function startedText(at, now = Date.now()) {
  const d = new Date(at ?? NaN);
  if (Number.isNaN(d.getTime())) return 'unknown';
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${time}`;
}

function Folder({ job, folder }) {
  const [refused, setRefused] = useState(null);
  const open = async () => {
    const reply = await openJobFolder({ job: job.id, session: job.session, folder });
    setRefused(reply.status === 'accepted' ? null : reply.reason ?? 'refused');
  };
  return <>
    <button type="button" className={linkCls} title="Open this folder on the Mac" onClick={open}>{folder}</button>
    {refused && <span role="status" style={{ color: 'hsl(var(--warning))' }}> not opened: {refused}</span>}
  </>;
}

function Branch({ name }) {
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard?.writeText(name).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {});
  return <button type="button" className={linkCls} title="Copy the branch name" onClick={copy}>{copied ? 'copied' : name}</button>;
}

export default function JobFacts({ job, startedAt = job?.startedAt, links = true }) {
  const places = job?.places?.length ? job.places : [{}];
  return (
    <div className="flex flex-wrap gap-x-3 text-[11px] text-muted-foreground [overflow-wrap:anywhere]" data-testid="job-facts">
      <span>Started {startedText(startedAt)}</span>
      <span>Unit {!job?.unit ? 'unknown' : links ? <EntityLink kind="unit" id={job.unit} /> : job.unit}</span>
      {places.map((p, i) => (
        <span key={i} className="basis-full" data-testid="job-place">
          Folder {!p.folder ? 'unknown' : links ? <Folder job={job} folder={p.folder} /> : p.folder}
          {' · '}Branch {!p.branch ? 'unknown' : links ? <Branch name={p.branch} /> : p.branch}
        </span>
      ))}
      {job?.morePlaces > 0 && <span className="basis-full">{job.morePlaces} more folders</span>}
    </div>
  );
}
