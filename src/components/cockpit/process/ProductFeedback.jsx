import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useWorkspace } from '../../../contexts/WorkspaceContext.jsx';
import { withComposeToken } from '../../../lib/compose-api.js';
import { day, stamp } from '../../../lib/lessonView.js';
import { wsFetch } from '../../../lib/wsFetch.js';
import { isRemoteMode } from '../../../lib/wsUrl.js';
import { featureHref } from '../../vision/ideaLinks.js';

/**
 * ProductFeedback — what users saw of the product, tied to the release they used (COMP-ROOM-LEARNING, row B-FB).
 * In Process it is every observation of the project, on a feature's page those of that feature. Not a technical check.
 *
 * 1. Reading and sending: useObservations, useSave
 * 2. Writing one down or correcting it: ObservationForm
 * 3. One observation: Release, Source, Observation
 * 4. The list with its filters: Observations
 * 5. Where it stands: ProductFeedback (Process), FeatureFeedback (a feature's page)
 */
const ROUTE = '/api/process/observations';
const button = 'rounded-md border border-border px-3 py-1.5 font-medium hover:bg-accent disabled:opacity-60';
const field = 'mt-1 block w-full rounded border border-border bg-background px-2 py-1.5 text-foreground';
/** Two columns where the panel has room for them, however wide the window is: a feature's page is a narrow column. */
const columns = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(14rem,40%)),1fr))]';

// ---- 1. Reading and sending ----------------------------------------------------------------------------------------------
/** The answer for project `id`, or an error in plain words. Another project's answer is never shown. */
async function ask(id, path, options) {
  const response = await wsFetch(ROUTE + path, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.workspaceId !== id) throw Object.assign(Error(body.error ?? 'This cannot be read right now.'), { status: response.status });
  return body;
}

function useObservations(id) {
  const [state, setState] = useState({ rows: null, error: null });
  const latest = useRef(0);
  const read = useCallback(async () => {
    const turn = ++latest.current;
    let next;
    try { next = { rows: (await ask(id, '')).observations, error: null }; } catch (error) {
      next = { rows: null, error: error.status ? error.message : 'Compose does not answer.' };
    }
    // An unreadable record is said, but what is on screen stays: a half-written form must not go away with it.
    if (turn === latest.current) setState((was) => (next.error ? { ...was, error: next.error } : next));
  }, [id]);
  useEffect(() => { read(); return () => { latest.current += 1; }; }, [read]);
  return { ...state, read };
}

const NOT_ALLOWED = 'Nothing was saved: this window may not write here. Open Compose in a browser on the computer it runs on.';
const newMark = () => {
  if (crypto.randomUUID) return crypto.randomUUID();
  const hex = [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
};

/** One mark for as long as the form is open: pressing again after a lost answer saves once. */
function useSave() {
  const mark = useRef(null);
  mark.current ??= newMark();
  const [state, setState] = useState({ busy: false, error: null, stale: false });
  async function save(body) {
    setState({ busy: true, error: null, stale: false });
    try {
      const response = await wsFetch(ROUTE, { method: 'POST',
        headers: withComposeToken({ 'Content-Type': 'application/json' }), body: JSON.stringify({ ...body, mark: mark.current }) });
      if (response.ok) return true;
      const { error } = await response.json().catch(() => ({}));
      setState({ busy: false, stale: response.status === 409, error: [401, 403].includes(response.status) ? NOT_ALLOWED : error ?? 'This could not be saved.' });
    } catch {
      setState({ busy: false, stale: false, error: 'No answer came back, so it is not known whether this was saved. Press Save again, it is kept only once.' });
    }
    return false;
  }
  const again = () => { mark.current = newMark(); setState({ busy: false, error: null, stale: false }); };
  return { ...state, save, again };
}

// ---- 2. Writing one down or correcting it ---------------------------------------------------------------------------------
const two = (n) => String(n).padStart(2, '0');
const today = () => { const now = new Date(); return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`; };

function ObservationForm({ id, feature, row, read, onClose }) {
  const at = useId();
  const [form, setForm] = useState({ feature: row?.feature ?? feature ?? '', seenBy: row?.seenBy ?? '', seenOn: row?.seenOn ?? today(),
    expected: row?.expected ?? '', happened: row?.happened ?? '', release: row?.release.name ?? '', source: row?.source ?? '', reason: '' });
  const [choices, setChoices] = useState({ features: [], files: [] });
  const saving = useSave();
  useEffect(() => {
    let here = true;
    // Without the lists every field can still be typed.
    ask(id, '/choices').then((answer) => { if (here) setChoices(answer); }, () => {});
    return () => { here = false; };
  }, [id]);
  const input = (name, more = {}) => ({ id: at + name, className: field, value: form[name],
    onChange: (event) => setForm((was) => ({ ...was, [name]: event.target.value })), ...more });
  async function submit(event) {
    event.preventDefault();
    const { reason, ...fields } = form;
    if (!(await saving.save(row ? { action: 'correct', id: row.id, reason, ...fields } : { action: 'add', ...fields }))) return;
    await read();
    onClose();
  }
  return <form aria-label={row ? 'Correct this observation' : 'New observation'} className="space-y-3 rounded border border-border p-3" onSubmit={submit}>
    <div className={`${columns} gap-3`}>
      {(row || !feature) && <label className="block" htmlFor={`${at}feature`}>Feature
        <input {...input('feature', { required: true, maxLength: 160, list: `${at}features`, autoComplete: 'off' })} /></label>}
      <label className="block" htmlFor={`${at}seenBy`}>Who saw it (a role is enough)
        <input {...input('seenBy', { required: true, maxLength: 120, autoComplete: 'off' })} /></label>
      <label className="block" htmlFor={`${at}seenOn`}>Date it was seen
        <input {...input('seenOn', { required: true, type: 'date', max: today(), className: `${field} dark:[color-scheme:dark]` })} /></label>
      <label className="block" htmlFor={`${at}release`}>Release they used (version or commit)
        <input {...input('release', { maxLength: 120, autoComplete: 'off' })} /></label>
    </div>
    <label className="block" htmlFor={`${at}expected`}>What was expected
      <textarea {...input('expected', { rows: 2, maxLength: 2000 })} /></label>
    <label className="block" htmlFor={`${at}happened`}>What happened
      <textarea {...input('happened', { required: true, rows: 3, maxLength: 4000 })} /></label>
    <label className="block" htmlFor={`${at}source`}>File in the project it comes from (optional)
      <input {...input('source', { maxLength: 500, list: `${at}files`, autoComplete: 'off' })} /></label>
    {row && <label className="block" htmlFor={`${at}reason`}>Why it is corrected (optional)
      <input {...input('reason', { maxLength: 500, autoComplete: 'off' })} /></label>}
    <datalist id={`${at}features`}>{choices.features.map((choice) => <option key={choice.id} value={choice.id}>{choice.title}</option>)}</datalist>
    <datalist id={`${at}files`}>{choices.files.map((name) => <option key={name} value={name} />)}</datalist>
    {saving.error && <div role="alert" className="flex flex-wrap items-center gap-2"><span>{saving.error}</span>
      {saving.stale && <button type="button" className={button} onClick={async () => { await read(); saving.again(); }}>Read it again</button>}</div>}
    <div className="flex flex-wrap gap-2"><button type="submit" className={button} disabled={saving.busy}>{saving.busy ? 'Saving…' : 'Save'}</button>
      <button type="button" className={button} onClick={onClose}>Cancel</button></div>
  </form>;
}

// ---- 3. One observation ---------------------------------------------------------------------------------------------------
function Release({ release }) {
  if (release.state === 'unknown') return <>Release unknown</>;
  if (release.state === 'unconfirmed') return <>Release {release.name}. Compose cannot confirm this release</>;
  return <>{release.state === 'commit' ? 'Commit' : 'Release'} {release.name}, found in this project</>;
}

/** The words of the file, read when asked for. They may be newer than the observation, and the screen says so. */
function Source({ id, row }) {
  const [state, setState] = useState(null);
  async function toggle() {
    if (state) { setState(null); return; }
    setState({ busy: true });
    try { setState(await ask(id, '/source?' + new URLSearchParams({ id: row.id }))); } catch (error) {
      setState({ error: error.status ? error.message : 'Compose does not answer.' });
    }
  }
  // The words take the whole width below the buttons, which stay where they are.
  return <>
    <button type="button" className={button} aria-expanded={!!state} onClick={toggle}>{state ? 'Close' : 'Read'} {row.sourceName}</button>
    {state?.busy && <p role="status" className="order-last basis-full">Reading…</p>}
    {state?.error && <p role="alert" className="order-last basis-full">{state.error}</p>}
    {state?.text !== undefined && <div className="order-last min-w-0 basis-full">
      {state.changed && <p role="status" className="font-medium">This file has changed since the observation was written down.</p>}
      <div role="region" aria-label={row.sourceName} tabIndex={0} className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap rounded border border-border bg-background p-2">{state.text}</div>
    </div>}
  </>;
}

function Facts({ row }) {
  return <dl className={`${columns} gap-x-4 gap-y-2`}>
    {[['Expected', row.expected ?? 'Not recorded'], ['What happened', row.happened]].map(([name, value]) => <div key={name}>
      <dt className="text-muted-foreground">{name}</dt><dd className="whitespace-pre-wrap">{value}</dd></div>)}
  </dl>;
}

const seen = (row) => `${row.seenOn ? day(row.seenOn) : 'Date unknown'} · ${row.seenBy ?? 'who saw it is unknown'}`;

function Observation({ id, row, here, read }) {
  const [correcting, setCorrecting] = useState(false);
  const href = row.feature !== here && featureHref({ workspace: id }, row.feature);
  return <li className="space-y-2 rounded border border-border p-3" data-observation>
    <div>
      <p className="font-semibold">{seen(row)}</p>
      <p>{href ? <a className="underline" href={href}>{row.feature}</a> : !row.feature && 'Feature unknown'}{row.feature !== here && ' · '}<Release release={row.release} /></p>
      {row.withdrawn && <p className="font-medium">Withdrawn. It is kept for the record.</p>}
    </div>
    <Facts row={row} />
    <div className="flex flex-wrap items-start gap-2">
      {row.sourceName && <Source id={id} row={row} />}
      {!row.withdrawn && !correcting && <button type="button" className={button} onClick={() => setCorrecting(true)}>Correct</button>}
    </div>
    {correcting && <ObservationForm id={id} row={row} read={read} onClose={() => setCorrecting(false)} />}
    {row.earlier.length > 0 && <details>
      <summary className="cursor-pointer">Earlier text ({row.earlier.length})</summary>
      <ol className="mt-2 space-y-3">
        {row.earlier.map((was) => <li key={was.id} className="space-y-1 border-l-2 border-border pl-3">
          <p className="text-muted-foreground">Corrected {stamp(was.correctedAt)}{was.reason ? `. ${was.reason}` : ''}</p>
          <p>{seen(was)} · {was.feature ?? 'Feature unknown'} · <Release release={was.release} /></p>
          <Facts row={was} />
        </li>)}
      </ol>
    </details>}
  </li>;
}

// ---- 4. The list with its filters ------------------------------------------------------------------------------------------
const releaseKey = (row) => row.release.key ?? '';
const options = (rows, keyOf, nameOf) => [...new Map(rows.map((row) => [keyOf(row), nameOf(row)]))];
/** A correction is a new record. The row, and a form open in it, stays the same one. */
const firstId = (row) => (row.earlier.at(-1) ?? row).id;

function Filter({ label, value, onChange, choices }) {
  const id = useId();
  return <label htmlFor={id}>{label}
    <select id={id} className={field} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="all">All</option>
      {choices.map(([key, name]) => <option key={key} value={`=${key}`}>{name}</option>)}
    </select></label>;
}

export function Observations({ id, feature }) {
  const { rows, error, read } = useObservations(id);
  const [adding, setAdding] = useState(false);
  const [release, setRelease] = useState('all');
  const [of, setOf] = useState('all');
  const all = (rows ?? []).filter((row) => !feature || row.feature === feature);
  const releases = options(all, releaseKey, (row) => row.release.name ?? 'Unknown');
  const features = feature ? [] : options(all, (row) => row.feature ?? '', (row) => row.feature ?? 'Unknown');
  // A choice that a correction has emptied counts as All: nothing may hide behind a filter that is no longer offered.
  const chosen = (value, choices) => (choices.length > 1 && choices.some(([key]) => `=${key}` === value) ? value : 'all');
  const byRelease = chosen(release, releases);
  const byFeature = chosen(of, features);
  const shown = all.filter((row) => (byRelease === 'all' || byRelease === `=${releaseKey(row)}`) && (byFeature === 'all' || byFeature === `=${row.feature ?? ''}`));
  return <div className="space-y-3">
    {error && <div role="alert" className="flex flex-wrap items-center gap-2"><span>{error}</span>
      <button type="button" className={button} onClick={read}>Read it again</button></div>}
    {!rows && !error && <p role="status">Reading…</p>}
    {!adding && <button type="button" className={button} onClick={() => setAdding(true)}>Add observation</button>}
    {adding && <ObservationForm id={id} feature={feature} read={read} onClose={() => setAdding(false)} />}
    {rows && !all.length && <p>{feature ? 'Nobody has written down what a user saw of this feature.' : 'Nobody has written down what a user saw.'}</p>}
    {(releases.length > 1 || features.length > 1) && <div className="flex flex-wrap gap-3">
      {releases.length > 1 && <Filter label="Release" value={byRelease} onChange={setRelease} choices={releases} />}
      {features.length > 1 && <Filter label="Feature" value={byFeature} onChange={setOf} choices={features} />}
    </div>}
    {shown.length < all.length && <p role="status" className="text-muted-foreground">{shown.length} of {all.length} shown</p>}
    <ul className="space-y-3">{shown.map((row) => <Observation key={firstId(row)} id={id} row={row} here={feature} read={read} />)}</ul>
  </div>;
}

// ---- 5. Where it stands ----------------------------------------------------------------------------------------------------
const NOT_A_CHECK = 'What people saw in use. Single observations, not a technical check.';

export default function ProductFeedback() {
  const { workspace, loading, error } = useWorkspace();
  if (isRemoteMode() || loading || error || !workspace?.id) return null;
  return <section aria-label="User observations" className="min-w-0 rounded-lg border border-border bg-card p-3 text-xs [overflow-wrap:anywhere]">
    <h3 className="text-sm font-semibold">User observations</h3>
    <p className="mb-3 text-muted-foreground">{NOT_A_CHECK}</p>
    <Observations key={workspace.id} id={workspace.id} />
  </section>;
}

export function FeatureFeedback({ workspace, feature }) {
  if (isRemoteMode()) return null;
  return <section aria-label="User observations" className="min-w-0">
    <h3>User observations</h3>
    <p className="mb-2">{NOT_A_CHECK}</p>
    <Observations key={`${workspace} ${feature}`} id={workspace} feature={feature} />
  </section>;
}
