// Mockups: a feature's library, the preview of a revision, notes pinned to a state, and the way back to it.
// Contract: docs/features/COMP-DESIGN-STUDIO-LITE/review-contract.json.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePanelDismiss } from '../components/cockpit/useDismissable.js';
import { button } from '../components/shared/RecordDiscussions.jsx';
import { useWorkspace } from '../contexts/WorkspaceContext.jsx';
import { isRemoteMode } from '../lib/wsUrl.js';
import { usePlace } from './address.js';
import { Bar, useSpots } from './Bar.jsx';
import { useFill, useFrames } from './height.js';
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

/** The revision the address names, null when the mockup has no such one, and all that are shown, in the order they were made. */
function versions(mockup, place) {
  const revision = mockup?.revisions.find((row) => row.hash === place.revision) ?? (place.revision ? null : mockup?.revisions.at(-1)) ?? null;
  return { revision, shown: revision ? mockup.revisions.filter((row) => row === revision || row.hash === place.other) : [] };
}

function MockupView({ workspace, library, mockup, revision, shown, spots, place, leave, read, forms, fill }) {
  const frames = useFrames(fill);
  const at = useAnswer(workspace, '/return', place.at ? { id: place.at } : null, place.visit);
  if (!revision) return <p role="alert">This revision is not in this mockup.</p>;
  const of = (rows, { hash }) => rows.filter((row) => row.mockup === mockup.id && row.revision === hash);
  const latest = mockup.revisions.at(-1);
  return <div className="space-y-2">
    {at.error && <p role="alert">The state this link names cannot be opened: {at.error}</p>}
    {at.data && revision !== latest && <p>The mockup has moved on since. You see revision {mockup.revisions.indexOf(revision) + 1}, the one this is about.</p>}
    <div className="flex flex-col gap-6 lg:flex-row">{shown.map((row) => <Pane key={row.hash} {...{ workspace, mockup, read, forms, frames }} revision={row} bar={spots[row.hash]} menu={spots['more ' + row.hash]} beside={shown.length > 1} number={mockup.revisions.indexOf(row) + 1}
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
  const { revision, shown } = versions(mockup, place);
  const [spots, onSpot] = useSpots();
  const inside = useRef(null);
  const fill = useFill(inside);
  const added = (answer) => { setAdding((was) => (was === adding ? null : was)); if (answer) go({ feature: place.feature, mockup: answer.id }); };
  return <>
    <Bar {...{ place, mockup, revision, shown, go, leave, onSpot }} mockups={data?.mockups ?? []} add={data && add} />
    <div ref={inside} className="space-y-2 px-4 pb-4 pt-2">
    {!data && !error && <p role="status">Reading…</p>}
    {error && <p role="alert">{error}</p>}
    {data && !data.known && <p role="note">{place.feature} is not in the roadmap of this project any more. Its mockups are still here.</p>}
    {adding && (!adding.mockup || adding.mockup.id === mockup?.id) && <div ref={form} onInput={changed}>{told && <UnsentWords />}<ImportForm key={adding.mockup ? adding.mockup.revisions.at(-1).hash : 'new'} feature={place.feature} mockup={adding.mockup} last={mockup?.revisions.at(-1).hash} read={read} onClose={added} /></div>}
    {data?.mockups.length === 0 && !adding && <p>This feature has no mockup yet.</p>}
    {data && place.mockup && !mockup && <p role="alert">This mockup is not in this project.</p>}
    {mockup && <MockupView key={mockup.id} {...{ workspace, library: data, mockup, revision, shown, spots, place, leave, read, forms, fill }} />}
    </div></>;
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
  // `isolate`: the bar and what stands under it are ordered among themselves, and all of it lies below Compose's menus and panels.
  if (place.feature && !elsewhere) return <div className="isolate h-full min-h-0 overflow-auto text-xs [overflow-wrap:anywhere]"><FeatureLibrary key={`${workspace} ${place.feature}`} {...{ workspace, place, go, leave, forms }} /></div>;
  return <div className="h-full min-h-0 space-y-4 overflow-auto p-4 text-xs [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center gap-2"><h2 className="text-sm font-medium">Mockups</h2>
      {place.feature && <button type="button" className={button} onClick={() => leave({})}>All mockups</button>}</div>
    {elsewhere ? <p role="alert">This link is about the project {place.project}. Open that project to follow it. Nothing of it is shown here.</p>
      : <Overview key={workspace} {...{ workspace, codes, usual: featureCode, go }} />}
  </div>;
}
