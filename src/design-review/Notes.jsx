// The notes and the design choices of one revision, and the forms to add them.
import React, { useEffect, useState } from 'react';
import { button, Form, signed } from '../components/shared/RecordDiscussions.jsx';
import { newMark } from '../lib/newMark.js';
import { linkTo } from './address.js';
import { cutWords, PARTS } from './returnTo.js';

export const ROUTE = '/api/design-review';
const FIELDS = {
  text: { label: 'What you want to say, for example “this is where I got lost”', required: true, max: 4000, rows: 3 },
  reason: { label: 'Why this design', required: true, max: 2000, rows: 3 },
  unresolved: { label: 'What is still open (optional)', max: 2000, rows: 2 },
  by: { label: 'Your name (optional)', max: 60 },
};
const list = (names) => new Intl.ListFormat('en').format(names);

export function sceneWords(scene) {
  if (!scene) return 'No scene named';
  return scene.kind === 'reading' ? `${scene.label} · reading of ${scene.time}` : `${scene.label} · example, not real data`;
}

/** What the person is about to keep. A part the page does not give is named here, before it is saved. */
export function PlaceKept({ place }) {
  const missing = Object.keys(PARTS).filter((name) => (place.state?.[name] === null || place.state?.[name] === undefined) && !place.cut.includes(name));
  return <div className="text-muted-foreground" data-kept>
    <p>{sceneWords(place.scene)}{place.element && <> · at “{place.element.label}”</>}</p>
    {cutWords(place).map((words) => <p key={words}>{words}</p>)}
    {missing.length > 0 && <p>This mockup does not tell Compose its {list(missing.map((name) => PARTS[name]))}, so a link cannot bring {missing.length > 1 ? 'them' : 'it'} back.</p>}
  </div>;
}

const body = ({ mockup, revision, place }) => ({ mockup, revision, scene: place.scene, element: place.element, state: place.state, cut: place.cut });

/** Tells the page through `held` that a form has something chosen or ticked and not saved. Typed text the page sees itself. */
export function useHeld(held, unsaved) {
  useEffect(() => { held.current = unsaved; return () => { held.current = false; }; }, [held, unsaved]);
}

export function NoteForm({ target, read, onClose }) {
  return <Form label="New note" submit="Save note" names={['text', 'by']} fields={FIELDS} read={read} route={ROUTE} onClose={onClose}
    before={() => <PlaceKept place={target.place} />} make={(typed) => ({ action: 'note', ...body(target), ...typed })} />;
}

export function ChoiceForm({ target, notes, held, read, onClose }) {
  const [first] = useState(() => notes.map((note) => note.id));
  const [open, setOpen] = useState(first);
  useHeld(held, open.length !== first.length || first.some((id) => !open.includes(id)));
  const turn = (id) => setOpen((was) => (was.includes(id) ? was.filter((one) => one !== id) : [...was, id]));
  return <Form label="Design choice" submit="Save design choice" names={['reason', 'unresolved', 'by']} fields={FIELDS} read={read} route={ROUTE} onClose={onClose}
    before={(busy) => <><PlaceKept place={target.place} />
      {notes.length > 0 && <fieldset disabled={busy}><legend>Notes that stay open</legend>
        {notes.map((note) => <label key={note.id} className="flex items-start gap-2 py-1"><input type="checkbox" checked={open.includes(note.id)} onChange={() => turn(note.id)} /><span>{note.text}</span></label>)}</fieldset>}</>}
    after={() => <p className="text-muted-foreground">This records which design you prefer. It gives nobody the right to build, merge or release it.</p>}
    make={(typed) => ({ action: 'choose', ...body(target), ...typed, openNotes: open })} />;
}

export function UnsentWords() {
  return <p role="alert" className="mb-2">This form still has unsent text or choices. Save it, or press Cancel, before you open another one.</p>;
}

function Row({ row, mockup, current, onOpen, children }) {
  const place = { feature: mockup.feature, mockup: mockup.id, revision: row.revision, at: row.id };
  return <li className={'space-y-1 border-l-2 pl-2 ' + (current ? 'border-accent' : 'border-border')} aria-current={current || undefined} data-row={row.id}>
    {children}
    <p className="text-muted-foreground">{sceneWords(row.scene)}{row.element && <> · at “{row.element.label}”</>}</p>
    <p className="text-muted-foreground">{signed(row)}</p>
    <a className={button + ' inline-block'} href={linkTo({ project: new URLSearchParams(window.location.search).get('dr_project'), ...place })}
      onClick={(event) => { if (!event.metaKey && !event.ctrlKey) { event.preventDefault(); onOpen({ ...place, visit: newMark() }); } }}>Open this state</a>
  </li>;
}

export function NoteList({ notes, ...rest }) {
  if (!notes.length) return <p className="text-muted-foreground">No notes on this revision.</p>;
  return <ul className="space-y-3">{notes.map((note) => <Row key={note.id} row={note} current={rest.at === note.id} {...rest}><p className="whitespace-pre-wrap">{note.text}</p></Row>)}</ul>;
}

export function ChoiceList({ choices, notes, ...rest }) {
  return <ul className="space-y-3">{choices.map((choice) => {
    const open = notes.filter((note) => choice.openNotes.includes(note.id));
    return <Row key={choice.id} row={choice} current={rest.at === choice.id} {...rest}>
      <p><strong>Design chosen.</strong> <span className="whitespace-pre-wrap">{choice.reason}</span></p>
      {(open.length > 0 || choice.unresolved) && <div>Still open:<ul className="list-disc pl-4">{open.map((note) => <li key={note.id}>{note.text}</li>)}{choice.unresolved && <li className="whitespace-pre-wrap">{choice.unresolved}</li>}</ul></div>}
      <p className="text-muted-foreground">No right to build, merge or release comes with this.</p>
    </Row>;
  })}</ul>;
}
