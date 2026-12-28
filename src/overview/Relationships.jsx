import ExpandVisual from '../components/ExpandVisual.jsx';
// A filing records intent. Only a confirmed, authorized edit changes the active graph.
import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronRight, GitFork, RotateCcw } from 'lucide-react';
import { wsFetch } from '../lib/wsFetch.js';
import './relationships.css';

const names = { contributes: 'Contributes to', standalone: 'Standalone', part_of: 'Part of',
  depends_on: 'Depends on', origin: 'Origin', supersedes: 'Supersedes', workflow_step: 'Workflow step' };

async function request(op, body, signal) {
  const res = await wsFetch('/api/work-control/' + op, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal, cache: 'no-store',
  });
  const data = await res.json().catch(() => {
    throw Error('Unexpected server response (HTTP ' + res.status + '). Check work before retrying.');
  });
  if (!res.ok) throw Error(data.error || 'Could not read work. Refresh and try again.');
  return data;
}

function label({ kind, target, reason }) {
  if (kind === 'standalone') return reason;
  if (kind === 'workflow_step') return [target.workflow, target.revision, target.step].join(' / ');
  return target.project + ' / ' + (target.feature ?? target.work);
}

function Diagram({ work, edges, children }) {
  return <div className="linkDiagram">
    <strong>{work}</strong>
    <div>{edges.length === 0 && <small>No active links</small>}
      {edges.map((edge, index) => <div className="linkBranch" key={index}>
        <ArrowRight aria-hidden="true" size={17} />
        <span><small>{names[edge.kind]}</small>{label(edge)}</span>
        {children?.(index)}
      </div>)}
    </div>
  </div>;
}

export function Relationships({ handoffs }) {
  const [open, setOpen] = useState(false);
  return <section aria-label="Work relationships" data-visual="panel" className="relationships">
    <button className="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
      <GitFork size={16} aria-hidden="true" /> Work relationships
      {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
    </button>
    {open && <ExpandVisual name="Work relationships" />}
    {open && (handoffs.stale ? <p role="alert">Refresh the workspace before editing.</p> :
      <Browser workspace={handoffs.workspace} refresh={handoffs.refresh} />)}
  </section>;
}

function Browser({ workspace, refresh }) {
  const [options, setOptions] = useState();
  const [search, setSearch] = useState('');
  const [selection, select] = useState('');
  const [error, fail] = useState('');
  const [epoch, reload] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    request('editor', { workspace }, ctrl.signal).then(data => {
      if (data.workspace !== workspace) throw Error('Workspace changed. Refresh this page.');
      if (!ctrl.signal.aborted) setOptions(data);
    }).catch(e => { if (!ctrl.signal.aborted) fail(e.message); });
    return () => ctrl.abort();
  }, [workspace, epoch]);
  if (error) return <p role="alert">{error} <button onClick={() => { fail(''); reload(epoch + 1); }}>Retry</button></p>;
  if (!options) return <p role="status">Reading filed work…</p>;
  if (!options.filings.length) return <p>No work filed in {options.project} yet. File work before linking it.</p>;
  const rows = options.filings.filter(f => (f.work + ' ' + f.description).toLowerCase().includes(search.trim().toLowerCase()));
  const work = selection || rows[0]?.work;
  return <div className="linkBrowser">
    <div className="linkPick">
      <label>Find filed work<input type="search" placeholder="ID or description" value={search} onChange={e => { setSearch(e.target.value); select(''); }} /></label>
      <small>{rows.length} in {options.project}</small>
      {rows.map(row => <button key={row.work} aria-pressed={work === row.work} onClick={() => select(row.work)}>
        <strong>{row.work}</strong>{row.description}
      </button>)}
    </div>
    {work ? <Record key={work} {...{ work, options, refresh }} /> : <p>No matching work</p>}
  </div>;
}

function Record({ work, options, refresh }) {
  const [record, setRecord] = useState();
  const [action, edit] = useState();
  const [notice, inform] = useState('');
  const [error, fail] = useState('');
  const [version, reload] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    request('status', { work }, ctrl.signal).then(data => {
      const subject = data.receipt?.subject;
      if (!data.intake || subject?.workspace !== options.workspace || subject.project !== options.project ||
          subject.work !== work) throw Error('Work no longer in this project.');
      if (!ctrl.signal.aborted) setRecord(data);
    }).catch(e => { if (!ctrl.signal.aborted) fail(e.message); });
    return () => ctrl.abort();
  }, [work, version, options]);
  function reset(message) {
    inform(message); setRecord(null); edit(null); fail(''); reload(v => v + 1); refresh?.();
  }
  if (error) return <p role="alert">{error} <button onClick={() => reset('')}>Retry</button></p>;
  if (!record) return <p role="status">Loading relationships…</p>;
  const { links, history } = record.relationships;
  return <div className="linkRecord">
    <div className="linkButtons"><strong>{record.intake.description}</strong>
      <button onClick={() => reset('')}>Reload</button></div>
    <small>Filed with {record.intake.features.map(f => f.code).join(', ') || record.intake.standaloneReason} · Version {record.version}</small>
    {notice && <p role="status">{notice}</p>}
    {action ? <Change {...{ action, work, options, record, reset }} cancel={() => edit(null)} /> : <>
      <Diagram work={work} edges={links.map(link => link.value)}>{i => <div className="linkButtons">
        <button onClick={() => edit({ op: 'replace', link: links[i] })}>Replace</button>
        <button onClick={() => edit({ op: 'remove', link: links[i] })}>Remove</button>
      </div>}</Diagram>
      <button className="linkPrimary" onClick={() => edit({ op: 'add' })}>Add relationship</button>
      {!!history.length && <details><summary>Change history ({history.length})</summary>
        {[...history].reverse().map(event => <div key={event.event} className="linkEvent">
          <small>{new Date(event.at).toLocaleString()} · {event.actor} · v{event.version}</small>
          <strong>{event.reason}</strong>
          {event.edits.map(({ op, previous, value }, i) => <span key={i}>
            {op} · {[previous, value].filter(Boolean).map(edge => names[edge.kind] + ' ' + label(edge)).join(' → ')}
          </span>)}
          <button onClick={() => edit({ op: 'reverse', event })}><RotateCcw size={14} /> Reverse v{event.version}</button>
        </div>)}
      </details>}
    </>}
  </div>;
}

function Change({ action, work, options, record, reset, cancel }) {
  const [reason, explain] = useState('');
  const [target, choose] = useState(null);
  const [preview, show] = useState();
  const [grant, authorize] = useState('');
  const submitting = useRef(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const { op, link, event } = action;
  const needsTarget = op === 'add' || op === 'replace';
  const before = record.relationships.links.map(l => l.value);
  async function submit(e) {
    e.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    fail(''); wait(true);
    try {
      if (preview) {
        const command = { ...preview.command, change: { ...preview.command.change, authorization: grant.trim() } };
        const saved = await request('submit', { command });
        reset(saved.readBack?.canonical === 'verified' ? 'Saved and verified · v' + saved.receipt.version :
          'The latest links differ from the receipt. Check the history.');
      } else {
        const edit = { op, ...(link && { previous: link.value, previousEvent: link.previousEvent }),
          ...(needsTarget && { value: target }) };
        const result = await request('submit', { relationship: { work, baseVersion: record.version, reason: reason.trim(),
          ...(event ? { reverseEvent: event.event } : { edits: [edit] }) } });
        if (!result.command) throw Error(result.detail.unresolved.join(', '));
        show(result);
      }
    } catch (err) { fail(err.message); } finally { submitting.current = false; wait(false); }
  }
  return <form onSubmit={submit}>
    <h3>{{ add: 'Add relationship', replace: 'Replace relationship', remove: 'Remove relationship', reverse: 'Reverse change' }[op]}</h3>
    {link && <p>{names[link.value.kind]} · {label(link.value)}</p>}
    {event && <p>v{event.version} · {event.reason}</p>}
    {preview ? <>
      <strong>Before</strong><Diagram work={work} edges={before} />
      <strong>After</strong><Diagram work={work} edges={preview.detail.after} />
      <p>{reason}</p>
      <small>Ask the operator for a grant matching this preview. Applying records a new event.</small>
      <code>{preview.detail.previewDigest}</code>
      <label>Grant ID<input required disabled={busy} autoComplete="off" value={grant} onChange={e => authorize(e.target.value)} /></label>
    </> : <>
      <Diagram work={work} edges={before} />
      <fieldset disabled={busy} style={{ display: 'contents' }}>
      {needsTarget && <Target {...{ options, work, choose }} />}
      <label>Reason for change<textarea required value={reason} onChange={e => explain(e.target.value)} /></label>
      </fieldset>
    </>}
    {error && <p role="alert">{error}</p>}
    <div className="linkButtons">
      <button className="linkPrimary" disabled={busy || (preview ? !grant.trim() : !reason.trim() || (needsTarget && !target))}>
        {busy ? 'Checking…' : preview ? 'Apply change' : 'Preview change'}
      </button>
      <button type="button" onClick={cancel} disabled={busy}>Cancel</button>
    </div>
  </form>;
}

function Target({ options, work, choose }) {
  const id = useId();
  const [mode, select] = useState(options.features.length ? 'feature' : '');
  const [text, type] = useState('');
  const { project, features, targets, revision } = options;
  const allowed = targets.filter(edge => edge.target?.work !== work || edge.target?.project !== project);
  function enter(raw) {
    type(raw);
    const feature = raw.trim();
    choose(features.includes(feature) ? { kind: 'contributes', target: { project, feature, catalogRevision: revision } } : null);
  }
  return <>
    <label>Relationship<select value={mode} onChange={e => {
      const value = e.target.value;
      select(value); type(''); choose(value === 'feature' || value === 'standalone' ? null : allowed[Number(value)]);
    }}>
      {!features.length && <option value="" disabled>Choose a relationship</option>}
      {!!features.length && <option value="feature">Contributes to a feature</option>}
      {allowed.map((edge, i) => <option key={i} value={i}>{names[edge.kind]} · {label(edge)}</option>)}
      <option value="standalone">Standalone</option>
    </select></label>
    {mode === 'feature' && <label>Feature ID<input list={id} required value={text} onChange={e => enter(e.target.value)} />
      <datalist id={id}>{features.filter(f => f.toLowerCase().includes(text.toLowerCase())).slice(0, 60)
        .map(f => <option key={f} value={f} />)}</datalist>
      {text && !features.includes(text.trim()) && <small>
        {text.trim()} cannot be linked: this project’s approved catalog does not have it exactly once. Choose an ID from the list.</small>}
    </label>}
    {mode === 'standalone' && <label>Why is it standalone?<input required onChange={e =>
      choose(e.target.value.trim() ? { kind: 'standalone', reason: e.target.value.trim() } : null)} /></label>}
  </>;
}
