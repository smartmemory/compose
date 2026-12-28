import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { changedSince, versionWords } from '../../../lib/work-version-words.js';
import { useWorkspace } from '../../contexts/WorkspaceContext.jsx';
import { withComposeToken } from '../../lib/compose-api.js';
import { stamp } from '../../lib/lessonView.js';
import { wsFetch } from '../../lib/wsFetch.js';
import { isRemoteMode } from '../../lib/wsUrl.js';
import { newMark } from '../../lib/newMark.js';

/**
 * RecordDiscussions — questions about an idea or a work item, with a proposed change, its alternatives, whether each message
 * arrived and how it ended (COMP-ROOM-IDEAS, row B-DI). Nothing here changes the idea, the item, a status or a gate.
 *
 * 1. Reading and sending: useDiscussions, useSend
 * 2. The forms: Form and its fields
 * 3. What was said: Message, Proposal
 * 4. How it ended: Ending
 * 5. One discussion, and the list: Discussion, Discussions
 * 6. Where it stands: RecordDiscussions
 */
const ROUTE = '/api/discussions';
export const button = 'min-h-7 rounded border border-border px-2 py-1 hover:bg-accent disabled:opacity-60';
export const field = 'mt-0.5 block w-full min-w-0 rounded border border-border bg-background px-2 py-1.5 text-foreground';

// ---- 1. Reading and sending ----------------------------------------------------------------------------------------------
/** The answer for the open project, or nothing. `revision` is anything that changes when the record does. */
function useDiscussions(workspace, kind, id, revision) {
  const [state, setState] = useState({ data: null, error: null });
  const latest = useRef(0);
  const read = useCallback(async () => {
    const turn = ++latest.current;
    let next;
    try {
      const response = await wsFetch(ROUTE + '?' + new URLSearchParams({ kind, id }));
      const body = await response.json().catch(() => ({}));
      next = response.ok && body.workspaceId === workspace ? { data: body, error: null } : { error: body.error ?? 'The discussions cannot be read right now.' };
    } catch { next = { error: 'Compose does not answer.' }; }
    // What is on screen stays when a later reading fails: a half-written answer must not go away with it.
    if (turn === latest.current) setState((was) => ({ ...was, ...next }));
  }, [workspace, kind, id]);
  useEffect(() => { read(); return () => { latest.current += 1; }; }, [read, revision]);
  return { ...state, read };
}

const NOT_ALLOWED = 'Nothing was saved: this window may not write here. Open Compose in a browser on the computer it runs on.';

/** One mark until it is saved: sending again after a lost answer keeps it once. Gives back the answer once it is saved. */
export function useSend(read, route = ROUTE) {
  const mark = useRef(null);
  const [state, setState] = useState({ busy: false, error: null });
  async function send(body) {
    mark.current ??= newMark();
    setState({ busy: true, error: null });
    let error;
    try {
      const response = await wsFetch(route, { method: 'POST', headers: withComposeToken({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ ...body, mark: mark.current }) });
      const answer = await response.json().catch(() => ({}));
      if (response.ok) {
        mark.current = null;
        await read();
        setState({ busy: false, error: null });
        return answer;
      }
      error = [401, 403].includes(response.status) ? NOT_ALLOWED : answer.error ?? 'This could not be saved.';
      // Refused for good: the next try is a new one. The reading shows what stands now.
      if (response.status < 500) mark.current = null;
      if (response.status === 409) await read();
    } catch { error = 'No answer came back, so it is not known whether this was saved. Press it again, it is kept only once.'; }
    setState({ busy: false, error });
    return false;
  }
  return { ...state, send };
}

// ---- 2. The forms ----------------------------------------------------------------------------------------------------------
const TEXT = { max: 4000, rows: 3 };
const FIELDS = {
  text: { label: 'Message', required: true, ...TEXT },
  to: { label: 'Who it is for (optional, Compose does not send it)', max: 60 },
  reason: { label: 'Reason', required: true, max: 1000, rows: 2 },
  by: { label: 'Your name (optional)', max: 60 },
};

/** `names` are the fields, `make` turns what was typed into the body. What was typed stays until it is saved. */
export function Form({ label, submit, names, fields = FIELDS, labels = {}, initial = {}, before, after, more, make, onClose, read, route }) {
  const at = useId();
  const [typed, setTyped] = useState(initial);
  const { busy, error, send } = useSend(read, route);
  async function save(event) {
    event.preventDefault();
    const saved = !busy && await send(make(typed));
    if (saved) onClose(saved);
  }
  return <form aria-label={label} className="space-y-2 rounded border border-border p-2" onSubmit={save}>
    {before?.(busy)}
    {names.map((name) => {
      const { label: words, required, max, rows } = fields[name];
      const props = { id: at + name, className: field, required, maxLength: max, value: typed[name] ?? '', disabled: busy,
        onChange: (event) => setTyped((was) => ({ ...was, [name]: event.target.value })) };
      return <React.Fragment key={name}>
        <label className="block" htmlFor={at + name}>{labels[name] ?? words}{rows ? <textarea rows={rows} {...props} /> : <input autoComplete="off" {...props} />}</label>
        {name === 'text' && more?.(busy)}
      </React.Fragment>;
    })}
    {after?.(busy)}
    {error && <p role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2"><button type="submit" className={button} disabled={busy}>{busy ? 'Saving…' : submit}</button>
      <button type="button" className={button} disabled={busy} onClick={() => onClose()}>Cancel</button></div>
  </form>;
}

function ProposalForm({ id, version, ...rest }) {
  const at = useId();
  const [others, setOthers] = useState(['']);
  return <Form {...rest} label="New proposal" submit="Save proposal" names={['text', 'by']} labels={{ text: 'What should change' }}
    make={(typed) => ({ action: 'propose', id, version, ...typed, alternatives: others.map((text) => text.trim()).filter(Boolean) })}
    more={(busy) => <>
      {others.map((text, index) => <label key={index} className="block" htmlFor={at + index}>Alternative {index + 1} (optional)
        <textarea id={at + index} rows={2} maxLength={2000} className={field} disabled={busy} value={text}
          onChange={(event) => setOthers((was) => was.map((old, n) => (n === index ? event.target.value : old)))} /></label>)}
      {others.length < 8 && <button type="button" className={button} disabled={busy} onClick={() => setOthers((was) => [...was, ''])}>Add an alternative</button>}
    </>} />;
}

// ---- 3. What was said --------------------------------------------------------------------------------------------------------
export const signed = (row) => `${row.by && row.by !== 'unknown' ? row.by : 'name unknown'} · ${row.at ? stamp(row.at) : 'time unknown'}`;

/** Only what somebody noted: a reply is no proof that this message arrived. */
function Delivery({ id, entry, read }) {
  const { busy, error, send } = useSend(read);
  if (!entry.to) return <p className="text-muted-foreground">Saved here. Nobody is named as the one it is for.</p>;
  if (entry.arrived) return <p className="text-muted-foreground">For {entry.to} · Arrived, noted by {signed(entry.arrived)}</p>;
  return <div className="flex flex-wrap items-center gap-2 text-muted-foreground"><span>For {entry.to} · Not known whether it arrived</span>
    {entry.mark && <button type="button" className={button} disabled={busy} onClick={() => send({ action: 'arrived', id, of: entry.mark })}>It arrived</button>}
    {error && <p role="alert" className="basis-full">{error}</p>}</div>;
}

function Message({ id, entry, read }) {
  return <li className="space-y-1 border-l-2 border-border pl-2" data-entry="message">
    <p className="text-muted-foreground">{signed(entry)}</p>
    <p className="whitespace-pre-wrap">{entry.text}</p>
    <Delivery id={id} entry={entry} read={read} />
  </li>;
}

function Proposal({ entry, ended, onAccept }) {
  const taken = ended?.of && ended.of === entry.mark;
  const options = [{ name: 'Proposed change', text: entry.text, alternative: null },
    ...entry.alternatives.map((text, index) => ({ name: `Alternative ${index + 1}`, text, alternative: index }))];
  return <li className="space-y-2 rounded border border-border p-2" data-entry="proposal">
    <p className="text-muted-foreground">{signed(entry)}</p>
    {options.map((option) => <div key={option.name}>
      <p className="font-medium">{option.name}{taken && ended.alternative === option.alternative && ' · Accepted'}</p>
      <p className="whitespace-pre-wrap">{option.text}</p>
      {onAccept && <button type="button" className={`${button} mt-1`} aria-label={`Accept: ${option.name}`} onClick={() => onAccept({ of: entry.mark, ...option })}>Accept</button>}
    </div>)}
    {!entry.alternatives.length && <p className="text-muted-foreground">No alternative was written down.</p>}
  </li>;
}

// ---- 4. How it ended ---------------------------------------------------------------------------------------------------------
const OUTCOMES = { accepted: 'Accepted', 'set-aside': 'Set aside', answered: 'Answered, nothing to change' };

function Ending({ row, usual, read }) {
  const { busy, error, send } = useSend(read);
  const { ended, applied } = row;
  const accepted = ended.outcome === 'accepted';
  return <div className="space-y-1 rounded bg-muted/40 p-2" data-ending>
    <p className="font-medium">{row.state === 'withdrawn' ? 'Withdrawn' : OUTCOMES[ended.outcome] ?? 'Ended, outcome unknown'}</p>
    <p className="whitespace-pre-wrap">Reason: {ended.reason ?? 'unknown'}</p>
    <p className="text-muted-foreground">{signed(ended)}</p>
    {applied && <p>Applied, noted by {signed(applied)} · {versionWords(applied.version)}</p>}
    {accepted && !applied && <>
      <p>Accepting changed nothing yet. {usual} Then note it here.</p>
      <button type="button" className={button} disabled={busy} onClick={() => send({ action: 'applied', id: row.id })}>The change is made</button>
      {error && <p role="alert">{error}</p>}
    </>}
  </div>;
}

// ---- 5. One discussion, and the list -------------------------------------------------------------------------------------------
/** The address that opens this discussion again. An item has no address of its own yet, so only an idea offers one. */
function discussionHref(workspace, kind, id, discussion) {
  return kind === 'idea' ? '/?' + new URLSearchParams({ view: 'ideabox', ideaWorkspace: workspace, idea: id, discussion }) : null;
}

function Discussion({ row, data, workspace, usual, read, asked }) {
  const [form, setForm] = useState(null);
  const box = useRef(null);
  // It stays as the person left it: ending it must not fold away the reason and what is left to do.
  const [shown, setShown] = useState(asked || row.state === 'open' || (row.ended?.outcome === 'accepted' && !row.applied));
  useEffect(() => { if (asked) box.current?.scrollIntoView?.({ block: 'start' }); }, [asked]);
  const close = () => setForm(null);
  const open = row.state === 'open';
  const changed = row.current === false ? ['this has been edited', ...changedSince(row.version, data.version)] : changedSince(row.version, data.version);
  const href = discussionHref(workspace, data.subject.kind, data.subject.id, row.id);
  const shared = { read, onClose: close };
  return <li><details ref={box} open={shown} onToggle={(event) => setShown(event.currentTarget.open)} className="space-y-2 rounded border border-border p-2" data-discussion={row.state}>
    <summary className="cursor-pointer font-medium">{row.entries[0].text.length > 90 ? `${row.entries[0].text.slice(0, 90)}…` : row.entries[0].text}
      <span className="font-normal text-muted-foreground"> · {open ? 'Open' : row.state === 'withdrawn' ? 'Withdrawn' : OUTCOMES[row.ended.outcome] ?? 'Ended'}</span></summary>
    <p className="text-muted-foreground">About {versionWords(row.version)}</p>
    {changed.length > 0 && <p>Since then: {changed.join(', ')}.</p>}
    <ol className="space-y-2">{row.entries.map((entry, index) => (entry.type === 'proposal'
      ? <Proposal key={entry.mark ?? index} entry={entry} ended={row.ended} onAccept={open && row.current ? (option) => setForm({ type: 'accept', ...option }) : null} />
      : <Message key={entry.mark ?? index} id={row.id} entry={entry} read={read} />))}</ol>
    {row.ended && <Ending row={row} usual={usual} read={read} />}
    {form?.type === 'message' && <Form {...shared} label="New message" submit="Save message" names={['text', 'to', 'by']} make={(typed) => ({ action: 'message', id: row.id, ...typed })} />}
    {form?.type === 'propose' && <ProposalForm {...shared} id={row.id} version={data.mark} />}
    {form?.type === 'accept' && <Form key={`${form.of} ${form.alternative}`} {...shared} label={`Accept: ${form.name}`} submit={`Accept: ${form.name}`} names={['reason', 'by']}
      make={(typed) => ({ action: 'accept', id: row.id, version: data.mark, of: form.of, alternative: form.alternative, ...typed })} />}
    {form?.type === 'close' && <Form key={form.outcome} {...shared} label={OUTCOMES[form.outcome]} submit={form.outcome === 'answered' ? 'End as answered' : 'Set aside'} names={['reason', 'by']}
      make={(typed) => ({ action: 'close', id: row.id, outcome: form.outcome, ...typed })} />}
    {open && !form && <div className="flex flex-wrap gap-2">
      <button type="button" className={button} onClick={() => setForm({ type: 'message' })}>Reply</button>
      {row.current && <button type="button" className={button} onClick={() => setForm({ type: 'propose' })}>Propose a change</button>}
      <button type="button" className={button} onClick={() => setForm({ type: 'close', outcome: 'answered' })}>Answered</button>
      <button type="button" className={button} onClick={() => setForm({ type: 'close', outcome: 'set-aside' })}>Set aside</button>
    </div>}
    {open && row.current === false && <p>A proposal is about one version. To propose a change now, start a new discussion.</p>}
    {href && <a className="underline" href={href}>Link to this discussion</a>}
  </details></li>;
}

export function Discussions({ workspace, kind, id, revision, usual }) {
  const { data, error, read } = useDiscussions(workspace, kind, id, revision);
  const [asking, setAsking] = useState(false);
  const wanted = new URLSearchParams(window.location.search).get('discussion');
  return <div className="space-y-2">
    {error && <div role="alert" className="flex flex-wrap items-center gap-2"><span>{error}</span><button type="button" className={button} onClick={read}>Read it again</button></div>}
    {!data && !error && <p role="status">Reading…</p>}
    {data?.discussions.length === 0 && <p className="text-muted-foreground">Nobody has asked a question or proposed a change here.</p>}
    {data && !asking && <button type="button" className={button} onClick={() => setAsking(true)}>Start a discussion</button>}
    {data && asking && <Form label="New discussion" submit="Save question" names={['text', 'to', 'by']} labels={{ text: 'Question' }} read={read} onClose={() => setAsking(false)}
      make={(typed) => ({ action: 'open', subject: { kind, id }, version: data.mark, ...typed })} />}
    <ul className="space-y-2">{data?.discussions.map((row) => <Discussion key={row.id} {...{ row, data, workspace, usual, read }} asked={row.id === wanted} />)}</ul>
  </div>;
}

// ---- 6. Where it stands ------------------------------------------------------------------------------------------------------
const USUAL = {
  idea: 'Change the idea with its own buttons, as always.',
  item: 'Change the title, description or status here, or do the work, as always.',
};

/** On the detail of an idea or an item of the open project. Not for a remote client. */
export default function RecordDiscussions({ kind, id, revision }) {
  const workspace = useWorkspace()?.workspace?.id;
  if (isRemoteMode() || !workspace || !id) return null;
  return <section aria-label="Questions and proposals" className="min-w-0 space-y-2 text-xs [overflow-wrap:anywhere]">
    <h4 className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Questions and proposals</h4>
    <Discussions key={`${workspace} ${kind} ${id}`} {...{ workspace, kind, id, revision }} usual={USUAL[kind]} />
  </section>;
}
