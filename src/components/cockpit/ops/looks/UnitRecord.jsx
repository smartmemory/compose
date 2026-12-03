/**
 * UnitRecord.jsx — a unit's record shown in place (COMP-UNIT-RECORD-PANEL-1): why it is where it is, what it waits on,
 * its job, its review and report verdicts, its record files (opened in a read-only viewer right here) and its last events,
 * each with its source. One server read (useUnitRecord); the same component serves the block panel and "Open unit".
 * A record that cannot be read says why, and the caller keeps the index facts it already has (`fallback`).
 * COMP-USABILITY-S1-UNIT-RECORD-FROM-MAP: `UnitRecordBody` draws an already-read record state, so the shared side panel
 * (`shared/UnitRecordPanel.jsx`, used by Day and the roadmap Map) reads once and also knows the lane; `initialFile` opens a
 * record file at once (`REPORT_FILE` = the newest report the record names).
 */
import React, { useState } from 'react';
import { useUnitFile, useUnitRecord } from '../../../../lib/useUnitRecord.js';
import { dayKey, hhmm } from '../lookData.js';
import { FOCUS } from './lookUi.jsx';

// 1. Small parts -------------------------------------------------------------------------------------------------------

const when = (t, off) => (t == null ? 'not recorded' : `${dayKey(t, off)} ${hhmm(t, off)}`);
const kb = (n) => `${Math.max(1, Math.round(n / 1024))} KB`;
const LINK = `text-sky-500 hover:underline ${FOCUS} rounded`;
const Row = ({ k, children, testId }) => <div data-testid={testId}><span className="text-muted-foreground">{k}: </span>{children}</div>;
const Src = ({ s }) => (s ? <span className="text-muted-foreground"> ({s})</span> : null);

function Why({ r, off }) {
  const w = r.why;
  return (
    <div className="space-y-0.5" data-testid="unit-record-why">
      <div className="font-semibold">{w.text}<Src s={w.source} /></div>
      <div className="text-muted-foreground">
        step: {r.step ?? (r.stampRow ? 'not recorded' : 'no stamp row')}{r.lane ? ` · lane ${r.lane}` : ''} · since {when(w.since, off)}
      </div>
    </div>
  );
}

function Verdict({ label, v }) {
  if (!v.count) return <Row k={label}>no {label === 'review' ? 'review' : 'report'} yet</Row>;
  if (!v.line) return <Row k={label}>no VERDICT line in {v.withoutVerdict.join(', ')}</Row>;
  return <Row k={label}>{v.line} <span className="text-muted-foreground">({v.file})</span></Row>;
}

function Job({ job, count, off }) {
  if (!job) return <Row k="job" testId="unit-record-job">none recorded in the unit folder</Row>;
  return (
    <Row k="job" testId="unit-record-job">
      <span className="font-mono">{job.label}</span> <b>{job.status}</b>
      {job.session ? ` · ${job.session}` : ''} · started {when(job.startedAt, off)}
      {count > 1 ? <span className="text-muted-foreground"> · {count} jobs in all</span> : null}
    </Row>
  );
}

function Files({ files, open, onOpen }) {
  if (!files.length) return <Row k="record">no brief, report or review files</Row>;
  return (
    <div data-testid="unit-record-files" className="flex flex-wrap gap-x-2 gap-y-0.5 items-baseline">
      <span className="text-muted-foreground">record:</span>
      {files.map((f) => (
        <button key={f.name} type="button" aria-pressed={open === f.name} className={`${LINK} ${open === f.name ? 'font-semibold' : ''}`}
          onClick={() => onOpen(open === f.name ? null : f.name)}>{f.name}</button>
      ))}
    </div>
  );
}

function Events({ events, off }) {
  if (!events.length) return <Row k="last events">none recorded</Row>;
  return (
    <div data-testid="unit-record-events">
      <div className="text-muted-foreground">last events (newest first):</div>
      <ul className="space-y-0.5">
        {events.map((e, i) => (
          <li key={`${e.t}-${i}`} className="text-[11px] leading-snug" title={e.ref ?? e.source}>
            <span className="font-mono">{when(e.t, off)}</span> {e.what} <span className="text-muted-foreground">[{e.ref ?? e.source}]</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// 2. The file viewer ---------------------------------------------------------------------------------------------------

export function UnitFileViewer({ id, name, onClose }) {
  const f = useUnitFile(id, name);
  return (
    <div role="region" aria-label={`${name} of ${id}`} data-testid="unit-file-viewer" className="rounded border border-border bg-background">
      <div className="flex items-center justify-between px-1.5 py-0.5 border-b border-border">
        <span className="font-mono text-[11px]">{name}{f.file ? ` · ${kb(f.file.size)}` : ''}</span>
        <button type="button" aria-label={`Close ${name}`} onClick={onClose} className={`text-muted-foreground px-1 ${FOCUS} rounded`}>✕</button>
      </div>
      {f.status === 'loading' && <div className="p-1.5 text-muted-foreground">reading {name}…</div>}
      {f.status === 'error' && <div className="p-1.5 text-red-500" data-testid="unit-file-error">{name} not shown: {f.error}</div>}
      {f.file?.truncated && <div className="px-1.5 pt-1 text-amber-500" data-testid="unit-file-truncated">truncated: first {kb(f.file.text.length)} of {kb(f.file.size)}</div>}
      {f.file && <pre className="p-1.5 max-h-[40vh] overflow-auto whitespace-pre-wrap break-words text-[11px]">{f.file.text}</pre>}
    </div>
  );
}

// 3. The record --------------------------------------------------------------------------------------------------------

/** Names the sources that did not read cleanly (a missing unit folder is ordinary and is not listed). */
function SourceFaults({ sources }) {
  const bad = Object.entries(sources ?? {}).filter(([k, v]) => v !== 'ok' && !(k === 'unit folder' && v === 'not found'));
  if (!bad.length) return null;
  return <div data-testid="unit-record-faults" className="text-amber-500">not read cleanly: {bad.map(([k, v]) => `${k} ${v}`).join(' · ')}</div>;
}

/** Opens the newest report file the record names (its VERDICT report, else the newest report file). */
export const REPORT_FILE = Symbol('report');

function firstFile(r, initialFile) {
  if (initialFile === REPORT_FILE) return r.verdicts?.report?.file ?? r.files.find((f) => f.kind === 'report')?.name ?? null;
  return initialFile ?? null;
}

export function UnitRecordView({ record: r, offsetMin = 0, initialFile = null }) {
  const [open, setOpen] = useState(() => firstFile(r, initialFile));
  return (
    <div className="space-y-1" data-testid="unit-record">
      <Why r={r} off={offsetMin} />
      <Row k="waits on" testId="unit-record-waits">
        {r.waitsOn.length ? r.waitsOn.map((w, i) => <span key={i}>{i ? ' · ' : ''}{w.what}{w.since != null ? ` since ${when(w.since, offsetMin)}` : ''}<Src s={w.source} /></span>) : 'nothing recorded'}
      </Row>
      <Job job={r.job} count={r.jobCount} off={offsetMin} />
      <div data-testid="unit-record-verdicts"><Verdict label="review" v={r.verdicts.review} /><Verdict label="report" v={r.verdicts.report} /></div>
      <Files files={r.files} open={open} onOpen={setOpen} />
      {open && <UnitFileViewer id={r.id} name={open} onClose={() => setOpen(null)} />}
      <Events events={r.events} off={offsetMin} />
      <SourceFaults sources={r.sources} />
    </div>
  );
}

/** The record of `id`, read from the server; `fallback` renders when the read fails (the index facts the caller has). */
export default function UnitRecord({ id, offsetMin = 0, fallback = null, initialFile = null }) {
  const rec = useUnitRecord(id);
  return <UnitRecordBody id={id} rec={rec} offsetMin={offsetMin} fallback={fallback} initialFile={initialFile} />;
}

/** One read state of `useUnitRecord(id)` drawn: loading, the refusal with Retry and `fallback`, or the record. */
export function UnitRecordBody({ id, rec, offsetMin = 0, fallback = null, initialFile = null }) {
  if (rec.status === 'loading' || rec.status === 'idle') return <div className="text-muted-foreground" data-testid="unit-record-loading">reading the record of {id}…</div>;
  if (rec.status === 'error') {
    return (
      <div className="space-y-1" data-testid="unit-record-error">
        <div className="text-red-500">record of {id} not read: {rec.error} <button type="button" className={LINK} onClick={rec.reload}>Retry</button></div>
        {fallback}
      </div>
    );
  }
  return <UnitRecordView record={rec.record} offsetMin={offsetMin} initialFile={initialFile} />;
}
