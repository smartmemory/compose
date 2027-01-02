// The scenes of one revision: choosing one, and telling Compose which control of the mockup switches them.
import React, { useId, useState } from 'react';
import { button, field, Form } from '../components/shared/RecordDiscussions.jsx';
import { More, pick } from './Bar.jsx';
import { ROUTE, sceneWords, useHeld } from './Notes.jsx';

const shortened = (left, one, more) => `${left} more ${left === 1 ? one : more}`;

/** `beside` is the number of this revision while it stands beside another one. */
export function SceneBar({ scenes, left, beside, scene, known, busy, onShow }) {
  const cut = left > 0 && <More label={beside ? `+${left}` : shortened(left, 'scene', 'scenes')} name={shortened(left, 'scene', 'scenes')} mark><p className="p-1" data-scenes-left>{shortened(left, 'scene', 'scenes')} of this mockup cannot be listed here. Compose takes up to 40.</p></More>;
  if (!scenes.length) return <>{cut}<span className="shrink-0 text-muted-foreground">No scenes named</span></>;
  // It takes what is left of the bar. The full words are in its list and in its title.
  return <><select aria-label={beside ? `Scene of revision ${beside}` : 'Scene'} title={scene ? sceneWords(scene) : undefined} className={pick + ' min-w-0 max-w-72 flex-[1_1_4rem]'} disabled={busy} value={scene?.id ?? ''} onChange={(event) => onShow(scenes.find((row) => row.id === event.target.value))}>
        {!scene && <option value="">{known ? 'The mockup shows none of these' : 'Reading the mockup…'}</option>}
        {scenes.map((row) => <option key={row.id} value={row.id}>{sceneWords(row)}</option>)}
      </select>{cut}</>;
}

/** The names come from the control. Whether a scene is a dated reading or an example only a person knows. */
export function SceneForm({ mockup, revision, control, held, read, onClose }) {
  const at = useId();
  const [rows, setRows] = useState(() => control.options.map(({ value, label }) => ({ value, label, kind: '', time: '' })));
  useHeld(held, rows.some((row) => row.kind));
  const set = (index, more) => setRows((was) => was.map((row, n) => (n === index ? { ...row, ...more } : row)));
  const scenes = () => rows.map((row, index) => ({ id: `scene-${index + 1}`, label: row.label, kind: row.kind, time: row.kind === 'reading' ? row.time : null,
    control: { frame: control.frame, path: control.path, value: row.value } }));
  return <Form label="Scenes" submit="Save scenes" names={[]} read={read} route={ROUTE} onClose={onClose} make={() => ({ action: 'scenes', mockup, revision, scenes: scenes(), left: control.left })}
    before={(busy) => <fieldset disabled={busy} className="space-y-3"><legend>This control has {rows.length} scenes. Say for each what it shows.</legend>
      {control.left > 0 && <p role="note" data-left>{shortened(control.left, 'entry', 'entries')} of this list cannot be named here. Compose takes up to 40, each with a name.</p>}
      {rows.map((row, index) => <div key={row.value} className="space-y-1">
        <label className="block" htmlFor={at + index}>{row.label}
          <select id={at + index} required className={field} value={row.kind} onChange={(event) => set(index, { kind: event.target.value })}>
            <option value="">Choose…</option><option value="reading">A dated reading of real work</option><option value="example">An example, not real data</option></select></label>
        {row.kind === 'reading' && <label className="block" htmlFor={at + index + 't'}>Time of the reading, with its time zone
          <input id={at + index + 't'} required maxLength={80} className={field} value={row.time} onChange={(event) => set(index, { time: event.target.value })} /></label>}
      </div>)}</fieldset>} />;
}

export function PickHelp({ what, onStop }) {
  return <div role="status" className="flex flex-wrap items-center gap-2 rounded border border-amber-600 px-2 py-1" data-picking>
    <span>{what === 'scenes' ? 'Click the list in the mockup that switches its scenes.' : 'Click the place in the mockup your note is about.'} With the keyboard: Tab to it, then Enter. Escape stops.</span>
    <button type="button" className={button} onClick={onStop}>Stop</button></div>;
}
