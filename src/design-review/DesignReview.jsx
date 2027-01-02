// Mockups: a feature's library, the preview of a revision, notes pinned to a state, and the way back to it.
// Contract: docs/features/COMP-DESIGN-STUDIO-LITE/review-contract.json.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePanelDismiss } from '../components/cockpit/useDismissable.js';
import { button, field } from '../components/shared/RecordDiscussions.jsx';
import { useWorkspace } from '../contexts/WorkspaceContext.jsx';
import { isRemoteMode } from '../lib/wsUrl.js';
import { usePlace } from './address.js';
import { FeatureChoice, ImportForm } from './Library.jsx';
import { UnsentWords } from './Notes.jsx';
import Pane from './Pane.jsx';
import { useOpenForm, useOpenForms } from './unsent.js';
import { ask } from './usePreview.js';

/** `path` and `query` name what to read; null reads nothing. What was read last stays while it is read again, but not in a new `visit`. */
function useAnswer(workspace, path, query, visit = null) {
  const [state, setState] = useState({ key: null, data: null, error: null });
  const key = query && JSON.stringify([workspace, path, query, visit]);
  const wanted = useRef(key);
  wanted.current = key;
  const read = useCallback(async () => {
    if (!key) return;
    const [, , asked] = JSON.parse(key);
    const next = await ask(workspace, path, Object.keys(asked).length ? asked : null).then((data) => ({ data, error: null }), (error) => ({ data: null, error: error.message }));
    if (wanted.current === key) setState((was) => ({ key, data: next.data ?? (was.key === key ? was.data : null), error: next.error }));
  }, [key, workspace, path]);
  useEffect(() => { read(); }, [read]);
  return { ...(state.key === key ? state : { data: null, error: null }), read };
}

function Revisions({ mockup, revision, other, go, leave, place }) {
  const number = (hash) => mockup.revisions.findIndex((row) => row.hash === hash) + 1;
  const before = mockup.revisions.find((row) => row.hash === revision.hash)?.successorOf;
  const next = mockup.revisions.find((row) => row.successorOf === revision.hash)?.hash;
  const beside = next ?? before;
  return <div className="flex flex-wrap items-end gap-2">
    <label>Revision<select className={field} value={revision.hash} onChange={(event) => leave({ ...place, mockup: mockup.id, revision: event.target.value, other: null, at: null })}>
      {mockup.revisions.map((row, index) => <option key={row.hash} value={row.hash}>Revision {index + 1}{index === mockup.revisions.length - 1 ? ' (latest)' : ''}</option>)}</select></label>
    {beside && !other && <button type="button" className={button} onClick={() => go({ ...place, mockup: mockup.id, revision: revision.hash, other: beside })}>Compare with revision {number(beside)}</button>}
    {other && <button type="button" className={button} onClick={() => leave({ ...place, other: null })}>End comparison</button>}
  </div>;
}

function MockupView({ workspace, library, mockup, place, go, leave, read, forms }) {
  const at = useAnswer(workspace, '/return', place.at ? { id: place.at } : null, place.visit);
  const revision = mockup.revisions.find((row) => row.hash === place.revision) ?? (place.revision ? null : mockup.revisions.at(-1));
  if (!revision) return <p role="alert">This revision is not in this mockup.</p>;
  const other = mockup.revisions.find((row) => row.hash === place.other);
  const shown = [revision, other].filter(Boolean).sort((a, b) => mockup.revisions.indexOf(a) - mockup.revisions.indexOf(b));
  const of = (rows, { hash }) => rows.filter((row) => row.mockup === mockup.id && row.revision === hash);
  const latest = mockup.revisions.at(-1);
  return <div className="space-y-4">
    <Revisions {...{ mockup, revision, other, go, leave, place }} />
    {at.error && <p role="alert">The state this link names cannot be opened: {at.error}</p>}
    {at.data && revision !== latest && <p>The mockup has moved on since. You see revision {mockup.revisions.indexOf(revision) + 1}, the one this is about.</p>}
    <div className="flex flex-col gap-6 lg:flex-row">{shown.map((row) => <Pane key={row.hash} {...{ workspace, mockup, read, forms }} revision={row} number={mockup.revisions.indexOf(row) + 1}
      notes={of(library.notes, row)} choices={of(library.choices, row)} at={place.at} visit={place.visit} row={at.data?.row.revision === row.hash ? at.data.row : null} onOpen={leave} />)}</div>
  </div>;
}

function FeatureLibrary({ workspace, place, go, leave, forms }) {
  const { data, error, read } = useAnswer(workspace, '', { feature: place.feature });
  const mockup = data?.mockups.find((row) => row.id === place.mockup) ?? (place.mockup ? null : data?.mockups[0]);
  // A revision is for the mockup and the last revision shown when its form was opened. Going to another mockup closes it.
  const [adding, setAdding] = useState(null);
  useEffect(() => { setAdding((was) => (was?.mockup && was.mockup.id !== mockup?.id ? null : was)); }, [mockup?.id]);
  const form = usePanelDismiss(Boolean(adding), () => setAdding(null), { subject: adding });
  const { told, changed } = useOpenForm(forms, adding, form);
  const add = (next) => { if (forms.free()) setAdding(next); };
  if (error && !data) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Reading…</p>;
  const added = (answer) => { setAdding((was) => (was === adding ? null : was)); if (answer) go({ feature: place.feature, mockup: answer.id }); };
  return <div className="space-y-4">
    {error && <p role="alert">{error}</p>}
    {!data.known && <p role="note">{place.feature} is not in the roadmap of this project any more. Its mockups are still here.</p>}
    <div className="flex flex-wrap items-end gap-2">
      {data.mockups.length > 0 && <label>Mockup<select className={field} value={mockup?.id ?? ''} onChange={(event) => leave({ feature: place.feature, mockup: event.target.value })}>
        {!mockup && <option value="">Choose…</option>}{data.mockups.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>}
      <button type="button" className={button} onClick={() => add({ mockup: null })}>Add a mockup</button>
      {mockup && <button type="button" className={button} onClick={() => add({ mockup })}>Add a revision</button>}</div>
    {adding && (!adding.mockup || adding.mockup.id === mockup?.id) && <div ref={form} onInput={changed}>{told && <UnsentWords />}<ImportForm key={adding.mockup ? adding.mockup.revisions.at(-1).hash : 'new'} feature={place.feature} mockup={adding.mockup} last={mockup?.revisions.at(-1).hash} read={read} onClose={added} /></div>}
    {data.mockups.length === 0 && !adding && <p>This feature has no mockup yet.</p>}
    {place.mockup && !mockup && <p role="alert">This mockup is not in this project.</p>}
    {mockup && <MockupView key={mockup.id} {...{ workspace, library: data, mockup, place, go, leave, read, forms }} />}
  </div>;
}

function Overview({ workspace, codes, usual, go }) {
  const { data, error } = useAnswer(workspace, '', {});
  if (error) return <p role="alert">{error}</p>;
  return data ? <FeatureChoice overview={data} codes={codes} usual={usual} onOpen={(feature) => go({ feature })} /> : <p role="status">Reading…</p>;
}

export default function DesignReview({ featureCode, items }) {
  const workspace = useWorkspace()?.workspace?.id;
  const forms = useOpenForms();
  const [place, go] = usePlace(workspace, forms.free);
  /** Goes elsewhere on this page, unless that would drop unsent text. Compare and a saved upload drop none, so they use `go`. */
  const leave = (next) => { if (forms.free()) go(next); };
  if (isRemoteMode()) return <p className="p-4">Mockups are only shown on the computer Compose runs on.</p>;
  if (!workspace) return <p role="status" className="p-4">Reading…</p>;
  const elsewhere = place.project && place.project !== workspace;
  const codes = [...new Set((items ?? []).map((item) => item.featureCode ?? item.lifecycle?.featureCode).filter(Boolean))].sort();
  return <div className="h-full min-h-0 space-y-4 overflow-auto p-4 text-xs [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center gap-2"><h2 className="text-sm font-medium">{place.feature && !elsewhere ? `Mockups of ${place.feature}` : 'Mockups'}</h2>
      {place.feature && <button type="button" className={button} onClick={() => leave({})}>All mockups</button>}</div>
    {elsewhere ? <p role="alert">This link is about the project {place.project}. Open that project to follow it. Nothing of it is shown here.</p>
      : place.feature ? <FeatureLibrary key={`${workspace} ${place.feature}`} {...{ workspace, place, go, leave, forms }} />
        : <Overview key={workspace} {...{ workspace, codes, usual: featureCode, go }} />}
  </div>;
}
