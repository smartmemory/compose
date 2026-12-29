/**
 * SavedViews.jsx: the pin button in the header and its drawer (COMP-ROOM-PROJECT, R01). Save where you are under a name, open a
 * kept view, update or remove one. The views are this project's and this tab's (lib/savedViews.js); opening one is useSavedViews.js.
 */
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Pin, X } from 'lucide-react';
import { NAME_MAX, keepView, removeView, savedList, updateView } from '../../lib/savedViews.js';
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

// Keep the confirmation bound to the saved row and the moment the update was requested.
function useSavedList(workspace, suggest, take) {
  const [list, setList] = useState(() => savedList(workspace));
  const [name, setName] = useState(suggest.slice(0, NAME_MAX));
  const [said, setSaid] = useState(null);
  const [pending, setPending] = useState(null);
  const heading = useRef(null);
  const opener = useRef(null);
  useLayoutEffect(() => {
    if (!pending && opener.current) {
      (opener.current.isConnected ? opener.current : heading.current)?.focus();
      opener.current = null;
    }
  }, [pending]);
  const report = (error, done, field = false) => {
    setSaid(error ? { error, field } : { done });
    setList(savedList(workspace));
  };
  const save = (e) => {
    e.preventDefault();
    if (pending) return;
    const { error, field } = keepView(workspace, name, { ...take(), label: suggest });
    report(error, 'Saved: ' + name.trim(), field);
  };
  const begin = (event, view) => {
    opener.current = event.currentTarget;
    setSaid(null);
    setPending({ view, place: { ...take(), label: suggest } });
  };
  const confirm = () => {
    const { error } = updateView(workspace, pending.view, pending.place);
    report(error, 'Updated “' + pending.view.name + '”');
    setPending(null);
  };
  const remove = (view) => {
    const { error } = removeView(workspace, view.id);
    report(error, 'Removed: ' + view.name);
    heading.current?.focus();
  };
  const cancel = () => setPending(null);
  const typeName = (e) => { setName(e.target.value); setSaid(null); };
  return { list, heading, name, typeName, said, save, begin, pending, cancel, confirm, remove };
}

// A broken list must never look like a project without any saved views.
function Drawer({ workspace, suggest, take, onOpen, mode, close }) {
  const modal = useModal(close);
  const { list, heading, name, typeName, said, save, begin, pending, cancel, confirm, remove } = useSavedList(workspace, suggest, take);
  const disabled = !!pending || !!list.error;
  return (
    <div className={'ov saved-views ' + mode}>
      <dialog {...modal} aria-label="Saved views" data-testid="saved-views"
        onCancel={pending ? e => { e.preventDefault(); cancel(); } : modal.onCancel}>
        <div className="drawer">
          <div className="pair">
            <h3 ref={heading} tabIndex={-1}>Saved views</h3>
            <button type="button" className="close" aria-label="Close" onClick={close}><X /></button>
          </div>
          <small>In this tab, for this project</small>
          <form onSubmit={save} noValidate>
            <label htmlFor="saved-view-name">Save this view</label>
            <input id="saved-view-name" value={name} maxLength={NAME_MAX} required autoComplete="off"
              disabled={disabled} aria-invalid={!!said?.field} onChange={typeName} />
            <button type="submit" disabled={disabled}>Save view</button>
            {(list.error || said?.error) && <p className="caution" role="alert">{list.error || said.error}</p>}
            {!list.error && said?.done && <p role="status">{said.done}</p>}
          </form>
          <p>Restores your position and supported filters. Unsaved form edits stay out of the bookmark.</p>
          {list.error ? null : list.views.length === 0 ? <small>No saved views yet.</small> : (
            <ul>{list.views.map(view => <SavedView key={view.id} {...{ view, pending, onOpen, begin, remove, confirm, cancel }} />)}</ul>
          )}
        </div>
      </dialog>
    </div>
  );
}

// The preview is a snapshot. An update keeps the name even when the page changes.
function SavedView({ view, pending, onOpen, begin, remove, confirm, cancel }) {
  const chosen = pending?.view === view;
  return (
    <li>
      <button type="button" className="saved-view" disabled={!!pending} onClick={() => onOpen(view)}>
        <span><b>{view.name}</b>{view.label && <small>{view.label}</small>}</span><ArrowUpRight />
      </button>
      <button type="button" className="ghost" aria-label={'Update ' + view.name} aria-expanded={chosen}
        disabled={!!pending} onClick={e => begin(e, view)}>Update</button>
      <button type="button" className="ghost" aria-label={'Remove ' + view.name} disabled={!!pending}
        onClick={() => remove(view)}>Remove</button>
      {chosen && (
        <div className="saved-update" role="group" aria-label={'Update ' + view.name}>
          <p>Update <b>{view.name}</b> with <b>{pending.place.label}</b> and its current filters?</p>
          <button type="button" autoFocus onClick={cancel}>Cancel</button>
          <button type="button" onClick={confirm}>Confirm update</button>
        </div>
      )}
    </li>
  );
}
