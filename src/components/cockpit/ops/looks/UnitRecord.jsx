/**
 * UnitRecord.jsx — a unit's record shown in place (COMP-UNIT-RECORD-PANEL-1): why it is where it is, what it waits on,
 * its job, its review and report verdicts, its record files (opened in a read-only viewer right here) and its last events,
 * each with its source. One server read (useUnitRecord); the same component serves the block panel and "Open unit".
 * A record that cannot be read says why, and the caller keeps the index facts it already has (`fallback`).
 * COMP-USABILITY-S1-UNIT-RECORD-FROM-MAP: `UnitRecordBody` draws an already-read record state, so the shared side panel
 * (`shared/UnitRecordPanel.jsx`, used by Day and the roadmap Map) reads once and also knows the lane; `initialFile` opens a
 * record file at once (`REPORT_FILE` = the newest report the record names).
 * COMP-USABILITY-S8-BRIEF-OPENS-WHERE-YOU-LOOK: a chosen record file opens at the TOP of the record, and the panel's own
 * scroll area moves to it, so the first screen after the click shows it in every host (Day, the Map, the shell panel,
 * Launch); closing it puts that scroll area back where it was. A brief or report the folder lacks says "no <name> yet".
 */
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useUnitFile, useUnitRecord } from '../../../../lib/useUnitRecord.js';
import { useFleet } from '../../../../lib/fleetPoller.js';
import { smPanel } from '../../fleetLogic.js';
import { dayKey, hhmm } from '../lookData.js';
import { FOCUS } from './lookUi.jsx';
import { faultVerb, lostWords, notLoadedWords, whyWords } from '../../../../lib/sourceWords.js';

// 1. Small parts -------------------------------------------------------------------------------------------------------

/** `off`: the zone of the page around it. Without one it is the time of this computer, as on every page (C6-D-6). */
const when = (t, off = -new Date().getTimezoneOffset()) => (t == null ? 'not recorded' : `${dayKey(t, off)} ${hhmm(t, off)}`);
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
        step: {r.step ?? (r.filed ? `not shown, because this work is filed ${r.filed.length} times ${new Set(r.filed).size === 1 ? `in ${r.filed[0]}` : `(${[...new Set(r.filed)].join(', ')})`}` : r.stampRow ? 'not recorded' : 'no stamp row')}{r.lane ? ` · lane ${r.lane}` : ''} · since {when(w.since, off)}
      </div>
    </div>
  );
}

function Verdict({ label, v }) {
  if (!v.count) return <Row k={label}>no {label === 'review' ? 'review' : 'report'} yet</Row>;
  if (!v.line) return <Row k={label}>no VERDICT line in {v.withoutVerdict.join(', ')}</Row>;
  return <Row k={label}>{v.line} <span className="text-muted-foreground">({v.file})</span></Row>;
}

/**
 * The state of a job whose folder records none (A08 F8): what the Fleet's own list says about the same job right now. A job the
 * list does not know, or a list that cannot be read, stays "state not recorded".
 */
function JobNow({ label }) {
  const jobs = smPanel(useFleet().data, 'jobs')?.value;
  const alive = Array.isArray(jobs) ? jobs.find((j) => j?.id === label)?.alive : null;
  return alive === true ? 'running' : alive === false ? 'no longer running, end not recorded' : 'state not recorded';
}

function Job({ job, count, off }) {
  if (!job) return <Row k="job" testId="unit-record-job">none recorded in the unit folder</Row>;
  return (
    <Row k="job" testId="unit-record-job">
      <span className="font-mono">{job.label}</span> <b>{job.status === 'state not recorded' ? <JobNow label={job.label} /> : job.status}</b>
      {job.session ? ` · ${job.session}` : ''} · started {when(job.startedAt, off)}
      {count > 1 ? <span className="text-muted-foreground"> · {count} jobs in all</span> : null}
    </Row>
  );
}

/** The record files the person most often looks for; one the folder lacks says so instead of a link. */
const EXPECTED = [['brief', 'brief.md'], ['report', 'report.md']];

function Files({ files, open, onOpen }) {
  if (!files.length) return <Row k="record">no brief, report or review files</Row>;
  const missing = EXPECTED.filter(([kind]) => !files.some((f) => f.kind === kind)).map(([, name]) => name);
  return (
    <div data-testid="unit-record-files" className="flex flex-wrap gap-x-2 gap-y-0.5 items-baseline">
      <span className="text-muted-foreground">record:</span>
      {files.map((f) => (
        <button key={f.name} type="button" data-file={f.name} aria-pressed={open === f.name} className={`${LINK} ${open === f.name ? 'font-semibold' : ''}`}
          onClick={() => onOpen(open === f.name ? null : f.name)}>{f.name}</button>
      ))}
      {missing.map((name) => <span key={name} className="text-muted-foreground" data-testid="unit-record-missing">no {name} yet</span>)}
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

export function UnitFileViewer({ id, name, file, onClose, reload }) {
  const f = useUnitFile(id, file?.unavailable ? null : name, file?.revision);
  return (
    <div role="region" aria-label={`${name} of ${id}`} data-testid="unit-file-viewer" className="rounded border border-border bg-background">
      <div className="flex items-center justify-between px-1.5 py-0.5 border-b border-border">
        <span className="font-mono text-[11px]">{name}{f.file ? ` · ${kb(f.file.size)}` : ''}</span>
        <button type="button" aria-label={`Close ${name}`} onClick={onClose} className={`text-muted-foreground px-1 ${FOCUS} rounded`}>✕</button>
      </div>
      {file?.unavailable && <p role="status">{file.unavailable}</p>}
      {f.file && <div className="px-1.5 text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
        {file?.revision ? <span title={file.revision}>Revision {file.revision.slice(0,12)} · {new Date(file.mtimeMs).toLocaleString()}</span> : 'Revision unknown'}
        {file?.attempts?.length ? file.attempts.map(a =>
          <div key={a.id+':'+a.role}>Review attempt {a.revision} · {a.id} · {a.role}</div>
        ) : <div>Unit file · no verified attempt link</div>}
      </div>}
      {f.status === 'loading' && <div className="p-1.5 text-muted-foreground">reading {name}…</div>}
      {f.status === 'error' && <div className="p-1.5 text-red-500" role="alert" data-status={f.code} data-testid="unit-file-error">{notLoadedWords(`${name} not shown.`, f.error, f.code === 404 ? 'It was not found.' : '')}
        {reload && [409,404].includes(f.code) && <button type="button" className={LINK} onClick={reload}>Refresh unit record</button>}
      </div>}
      {f.file?.truncated && <div className="px-1.5 pt-1 text-amber-500" data-testid="unit-file-truncated">truncated: first {kb(f.file.text.length)} of {kb(f.file.size)}</div>}
      {f.file && <pre className="p-1.5 max-h-[40vh] overflow-auto whitespace-pre-wrap break-words text-[11px]">{f.file.text}</pre>}
    </div>
  );
}

// 3. The record --------------------------------------------------------------------------------------------------------

/** Names the sources that did not read cleanly (a missing unit folder is ordinary and is not listed). */
/** The stamps are read one lane file each, so their line says how much was read and names the broken lanes. */
function faultLine(key, raw, lanes) {
  if (key !== 'stamps') return `${key} ${faultVerb(raw)}`;
  if (raw === 'not found') return 'stamps were not found';
  const words = String(raw).startsWith('partial') ? 'could only be read in part' : 'could not be read';
  return `stamps ${words}${lanes?.length ? ` (${lanes.join(', ')})` : ''}`;
}

function SourceFaults({ sources, lanes }) {
  const bad = Object.entries(sources ?? {}).filter(([k, v]) => v !== 'ok' && !(k === 'unit folder' && v === 'not found'));
  if (!bad.length) return null;
  bad.forEach(([k, v]) => whyWords(`${k}: ${v}`)); // the reader's own text is in the browser console
  return <div data-testid="unit-record-faults" className="text-amber-500">{bad.map(([k, v]) => faultLine(k, v, lanes)).join(' · ')}</div>;
}

/** Opens the newest report file the record names (its VERDICT report, else the newest report file). */
export const REPORT_FILE = Symbol('report');

function firstFile(r, initialFile) {
  if (initialFile === REPORT_FILE) return r.files.filter(f => f.kind === 'report' && Number.isFinite(f.mtimeMs))
    .sort((a,b) => b.mtimeMs-a.mtimeMs)[0]?.name ?? r.verdicts?.report?.file ?? r.files.find(f => f.kind === 'report')?.name ?? null;
  return initialFile ?? null;
}

/** The nearest ancestor of `el` that scrolls (the panel's scroll area), or null. */
function scrollParent(el) {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY || getComputedStyle(p).overflow || '')) return p;
  }
  return null;
}

/**
 * Which record file is open, and the scroll it takes: a click that opens a file (nothing open before) remembers the
 * scroll area's place; every click-open moves the area so the viewer's top is at its top; closing puts the remembered
 * place back and focus on the file's link. A file opened at mount (`initialFile`) moves nothing.
 */
function useViewerAtTop(initial) {
  const [open, setOpen] = useState(initial);
  const [ask, setAsk] = useState(0);
  const rootRef = useRef(null);
  const viewerRef = useRef(null);
  const saved = useRef(null);
  const onOpen = useCallback((name) => {
    if (name && !saved.current) {
      const area = scrollParent(rootRef.current);
      saved.current = { area, top: area ? area.scrollTop : 0, name };
    }
    if (name && saved.current) saved.current.name = name;
    setOpen(name);
    if (name) setAsk((n) => n + 1);
  }, []);
  useLayoutEffect(() => {
    const s = saved.current;
    if (open && ask && viewerRef.current) {
      const area = s?.area;
      if (area) area.scrollTop += viewerRef.current.getBoundingClientRect().top - area.getBoundingClientRect().top;
      else viewerRef.current.scrollIntoView?.({ block: 'nearest' });
    } else if (!open && s) {
      if (s.area) s.area.scrollTop = s.top;
      [...(rootRef.current?.querySelectorAll('button[data-file]') ?? [])].find((b) => b.dataset.file === s.name)?.focus({ preventScroll: true });
      saved.current = null;
    }
  }, [open, ask]);
  return { open, onOpen, rootRef, viewerRef };
}

/** The brief names the wave: unread, what the unit waits on is not known (A02-N6). */
function waitsUnread(sources) {
  const wave = sources?.wave;
  if (!wave || wave === 'ok') return null;
  return `not known, ${/the brief/.test(wave) ? 'the brief' : 'its wave'} could not be read`;
}

export function UnitRecordView({ record: r, reload, offsetMin, initialFile = null }) {
  const { open, onOpen, rootRef, viewerRef } = useViewerAtTop(firstFile(r, initialFile));
  const file = r.files.find(f => f.name === open);
  return (
    <div className="space-y-1" data-testid="unit-record" ref={rootRef}>
      {open && <div ref={viewerRef}><UnitFileViewer key={JSON.stringify([r.id,open,file?.revision])} file={file} reload={reload} id={r.id} name={open} onClose={() => onOpen(null)} /></div>}
      <Why r={r} off={offsetMin} />
      <Row k="waits on" testId="unit-record-waits">
        {r.waitsOn.length ? r.waitsOn.map((w, i) => <span key={i}>{i ? ' · ' : ''}{w.what}{w.since != null ? ` since ${when(w.since, offsetMin)}` : ''}<Src s={w.source} /></span>) : r.waitsUnknown ?? waitsUnread(r.sources) ?? 'nothing recorded'}
        {r.waitsLane ? <span className="text-muted-foreground"> · in lane {r.waitsLane}</span> : null}
        {r.waitsNote ? <span className="text-muted-foreground"> · {r.waitsNote}</span> : null}
      </Row>
      <Job job={r.job} count={r.jobCount} off={offsetMin} />
      <div data-testid="unit-record-verdicts"><Verdict label="review" v={r.verdicts.review} /><Verdict label="report" v={r.verdicts.report} /></div>
      <Files files={r.files} open={open} onOpen={onOpen} />
      <Events events={r.events} off={offsetMin} />
      <SourceFaults sources={r.sources} lanes={r.stampLanes} />
    </div>
  );
}

/** The record of `id`, read from the server; `fallback` renders when the read fails (the index facts the caller has). */
export default function UnitRecord({ id, offsetMin, fallback = null, initialFile = null }) {
  const rec = useUnitRecord(id);
  return <UnitRecordBody id={id} rec={rec} offsetMin={offsetMin} fallback={fallback} initialFile={initialFile} />;
}

/** One read state of `useUnitRecord(id)` drawn: loading, the refusal with Retry and `fallback`, or the record. */
export function UnitRecordBody({ id, rec, offsetMin, fallback = null, initialFile = null }) {
  if (rec.status === 'loading' || rec.status === 'idle') return <div className="text-muted-foreground" data-testid="unit-record-loading">reading the record of {id}…</div>;
  if (rec.status === 'error') {
    return (
      <div className="space-y-1" data-testid="unit-record-error">
        <div className="text-red-500">{lostWords(`The record of ${id}`, rec.error)} <button type="button" className={LINK} onClick={rec.reload}>Retry</button></div>
        {fallback}
      </div>
    );
  }
  return <UnitRecordView key={id} reload={rec.reload} record={rec.record} offsetMin={offsetMin} initialFile={initialFile} />;
}
