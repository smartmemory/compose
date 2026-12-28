/**
 * SavedViews.jsx: the pin button in the header and its drawer (COMP-ROOM-PROJECT, R01). Save where you are under a name, open a
 * kept view, remove one. The views are this project's and this tab's (lib/savedViews.js); opening one is useSavedViews.js.
 */
import React, { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Pin, X } from 'lucide-react';
import { NAME_MAX, keepView, readViews, removeView } from '../../lib/savedViews.js';
import { useModal } from '../../overview/RoomFrame.jsx';
import './saved-views.css';

/**
 * @param workspace  the open project's id; without one nothing can be kept, so the button waits
 * @param suggest    the name offered for the view on screen, kept as its small label
 * @param take       () => the place on screen
 * @param onOpen     (view) => void
 */
export default function SavedViews({ workspace, suggest, take, onOpen, mode = 'dark' }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button type="button" title="Saved views" aria-label="Saved views" aria-haspopup="dialog" data-testid="saved-views-open"
        disabled={!workspace} onClick={() => setOpen(true)}><Pin /></button>
      {/* on the page itself: the header sits under the room, and a drawer inside it would take the header's styles */}
      {open && createPortal(
        <Drawer key={workspace} {...{ workspace, suggest, take, mode, close }} onOpen={(view) => { close(); onOpen(view); }} />, document.body,
      )}
    </>
  );
}

function Drawer({ workspace, suggest, take, onOpen, mode, close }) {
  const [views, setViews] = useState(() => readViews(workspace));
  const [name, setName] = useState(suggest.slice(0, NAME_MAX));
  const [said, setSaid] = useState(null);
  const heading = useRef(null);
  const save = (e) => {
    e.preventDefault();
    const { error } = keepView(workspace, name, { ...take(), label: suggest });
    setSaid(error ? { error } : { done: 'Saved: ' + name.trim() });
    if (!error) setViews(readViews(workspace));
  };
  const remove = (view) => {
    const { error } = removeView(workspace, view.id);
    setSaid(error ? { error } : { done: 'Removed: ' + view.name });
    setViews(readViews(workspace));
    heading.current?.focus();
  };
  return (
    <div className={'ov saved-views ' + mode}>
      <dialog {...useModal(close)} aria-label="Saved views" data-testid="saved-views">
        <div className="drawer">
          <div className="pair">
            <h3 ref={heading} tabIndex={-1}>Saved views</h3>
            <button type="button" className="close" aria-label="Close" onClick={close}><X /></button>
          </div>
          <small>In this tab, for this project</small>
          <form onSubmit={save} noValidate>
            <label htmlFor="saved-view-name">Save this view</label>
            <input id="saved-view-name" value={name} maxLength={NAME_MAX} required autoComplete="off"
              aria-invalid={!!said?.error} onChange={(e) => { setName(e.target.value); setSaid(null); }} />
            <button type="submit">Save view</button>
            {said?.error && <p className="caution" role="alert">{said.error}</p>}
            {said?.done && <p role="status">{said.done}</p>}
          </form>
          <p>Restores your position and supported filters. Unsaved form edits stay out of the bookmark.</p>
          {views.length === 0 ? <small>No saved views yet.</small> : (
            <ul>
              {views.map((view) => (
                <li key={view.id}>
                  <button type="button" className="saved-view" onClick={() => onOpen(view)}>
                    <span><b>{view.name}</b>{view.label && <small>{view.label}</small>}</span><ArrowUpRight />
                  </button>
                  <button type="button" className="ghost" aria-label={'Remove ' + view.name} onClick={() => remove(view)}>Remove</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </dialog>
    </div>
  );
}
