/**
 * RoomFrame.jsx — COMP-OVERVIEW-2: the one frame around every Compose room. The Overview draws the same rail and header
 * itself; a room gets them from here, so there is one navigation, one header and one view selector everywhere.
 *
 *   rail   the Overview's own Navigation (Operations, Lifecycle, Applications, Tools), a drawer behind one Navigation button when narrow
 *   bar    the Overview's own Header: workspace, the one search, status, alerts, More controls
 *   place  the room's name, its view selector, what is focused or selected, and the named side-panel controls
 *   body   the side panel and the room itself
 *
 * The room's content and the place row sit outside `.ov`: the Overview's styles and variables never reach a room.
 *
 * 1. Where you are: placeOf
 * 2. The frame: RoomFrame, PlaceRow, NavDrawer
 * 3. The side panel: useRoomPanel, RoomPanel, ItemsPanel
 * 4. Screens in place of a room: OverviewPending, ToolGate, SwitchScreen
 * 5. Back returns the place: useRoomPlace
 * 6. One menu at a time: menuOpen, useMenuManners
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePanelDismiss } from '../components/cockpit/useDismissable.js';
import { Sparkles, X } from 'lucide-react';
import { loadSidebarOpen, saveSidebarOpen } from '../components/cockpit/panelState.js';
import PaneSwitcher from '../components/cockpit/PaneSwitcher.jsx';
import { usePhoneLayout } from '../components/ribbon/now/usePhoneLayout.js';
import { PHASES, PHASE_LABELS } from '../components/vision/constants.js';
import {
  GEAR_VIEW, PACKAGE_GATED_VIEWS, PROJECT_ROOMS, ROOMS, SUB_LABELS, VIEW_LABELS, locateView, overviewPageFromSearch, roomViews,
} from '../../lib/view-keys.js';
import { Header } from './Overview.jsx';
import { destinationTitle, useSuiteSearch } from './destinations.js';
import { ReaderPlace } from '../components/roadmap/reader/readerPlace.js';
import { RoomDecisions } from './RoomDecisions.jsx';
import { Navigation } from './Navigation.jsx';
import './overview.css';
import './details.css';
import './room-frame.css';

// ---- 1. Where you are ---------------------------------------------------------------------------------------------------
/** -> {room, label, views}: the room a view key is in, its name, and the views its selector lists (none for one view). */
export function placeOf(activeView, availability) {
  if (activeView === GEAR_VIEW) return { room: GEAR_VIEW, label: 'Settings', views: [] };
  const at = activeView === 'first' ? null : locateView(activeView);
  const room = ROOMS.find((r) => r.key === (at?.room ?? at?.top));
  if (!room) return { room: null, label: '', views: [] };
  // the open view is always listed: an absent tool keeps its own name in the selector
  const reachable = roomViews(room.key, availability, activeView);
  const views = room.views.filter((key) => key === activeView || reachable.includes(key));
  return { room: room.key, label: room.label, views: views.length > 1 ? views : [] };
}

function currentOf(activeView) {
  if (activeView === 'first') return overviewPageFromSearch(window.location.search);
  const view = locateView(activeView);
  return 'room-' + (view?.room ?? view?.top);
}

// ---- 2. The frame -------------------------------------------------------------------------------------------------------
/**
 * @param framed     false on the Overview, which draws its own rail and header: only the body is laid out
 * @param shell      the header's slots (App.jsx overviewShell)
 * @param onPage     (page) => void, opens an Overview page in one press
 * @param tabs       [{key, label, count?, node}] the side panel's sections, each with its own named control
 * @param focus      {code, onClear} | null, the feature focus; `selected` is {label, onClear} | null
 * @param colleague  {installed, open, onToggle}, the Maya summon
 * @param workspace  the open workspace's id: what is remembered about a room belongs to it
 * @param notice     a line above the room (a project switch that was refused)
 */
export function RoomFrame({
  framed = true, mode = 'dark', activeView, availability, shell = null, onPage, onNavigate, onOpenRooms, tabs = [],
  focus = null, selected = null, colleague = null, workspace = null, notice = null, children,
}) {
  const [nav, setNav] = useState(false);
  const [place, setPlace] = useState(null);
  const reader = place?.entry === activeView ? place : null;
  const body = useRef(null);
  const panel = useRoomPanel(tabs);
  const closeNav = useCallback(() => setNav(false), []);
  useEffect(() => setNav(false), [activeView]);
  useRoomPlace(body, activeView, workspace);
  const navigation = {
    current: currentOf(activeView), activeView, reader, shell, availability, go: onPage, filter: () => onPage?.('work'), onNavigate, onOpenRooms,
  };
  const scope = framed && shell?.workspaceId && onPage ? shell.readingKey : null;
  return (
    <RoomDecisions scope={scope} onPage={onPage}>
    <div className={framed ? 'room-frame' : 'room-frame room-frame-bare'} data-testid="room-frame" data-view={activeView}>
      {framed && (
        <div className={'ov room-rail ' + mode} data-testid="room-rail">
          <aside><Navigation {...navigation} /></aside>
        </div>
      )}
      <div className="room-main">
        {framed && (
          <div className={'ov room-bar ' + mode} data-testid="room-bar">
            <Header shell={shell} show={() => setNav(true)} />
          </div>
        )}
        {framed && notice}
        {framed && activeView !== 'first' && (
          <PlaceRow
            activeView={activeView} availability={availability} onNavigate={onNavigate} tabs={tabs} panel={panel}
            focus={focus} selected={selected} colleague={colleague} reader={reader}
          />
        )}
        <div className="room-body">
          {framed && activeView !== 'first' && panel.shown && <RoomPanel panel={panel} />}
          <div className="room-content" ref={body}>
            <ReaderPlace.Provider value={setPlace}>{children}</ReaderPlace.Provider>
          </div>
        </div>
      </div>
      {framed && nav && <NavDrawer mode={mode} onClose={closeNav}><Navigation {...navigation} drawer closeDrawer={closeNav} /></NavDrawer>}
    </div>
    </RoomDecisions>
  );
}

function PlaceRow({ activeView, reader, availability, onNavigate, tabs, panel, focus, selected, colleague }) {
  const { room, label: roomName, views } = placeOf(activeView, availability);
  const destination = destinationTitle(activeView, useSuiteSearch());
  const shortcuts = !!reader && !reader.view;
  const label = shortcuts ? (reader.tab === 'grooming' ? 'Product planning' : reader.label) : destination ?? roomName;
  function switchView(key) {
    if (reader && key === reader.view) return;
    if (reader && key === activeView) return reader.openEntry();
    onNavigate?.(key);
  }
  const paneLabel = key => key === activeView && ['sessions', 'process'].includes(key) && destination
    ? destination : SUB_LABELS[key] ?? key;
  return (
    <div className="room-place" data-testid="room-place">
      <h1 data-testid="room-name" tabIndex={-1}>{label}</h1>
      {views.length > 0 && (
        <PaneSwitcher
          panes={views.map((key) => ({ key, label: paneLabel(key), testId: 'sub-tab-' + key }))}
          active={reader?.view ?? activeView}
          shortcuts={shortcuts}
          onChange={switchView}
          label={(reader ? roomName : label) + ' views'}
          // Fleet and Library hold tools with panes of their own, which own the [ and ] keys there.
          keys={PROJECT_ROOMS.includes(room)}
        />
      )}
      {focus?.code && (
        <PlaceChip testid="focus-chip" clearLabel="Clear feature focus" onClear={focus.onClear}
          title="Project views are filtered to this feature. Click × to show everything.">Feature: {focus.code}</PlaceChip>
      )}
      {selected && (
        <PlaceChip testid="selected-chip" clearLabel="Clear selection" onClear={selected.onClear}
          title={'Selected: ' + selected.label}>Selected: {selected.label}</PlaceChip>
      )}
      <div className="room-place-tools">
        {tabs.map((t) => (
          <button key={t.key} type="button" className="room-tool" data-testid={'panel-' + t.key}
            aria-pressed={panel.shown?.key === t.key} onClick={() => panel.toggle(t.key)}>
            {t.label}{t.count ? <b title={t.countTitle}>{t.count}</b> : null}
          </button>
        ))}
        {colleague?.installed && (
          <button type="button" className="room-tool" data-testid="colleague-summon" aria-pressed={colleague.open}
            title="Maya — talk to the colleague about this project's ideas" onClick={colleague.onToggle}>
            <Sparkles aria-hidden="true" />Maya
          </button>
        )}
      </div>
    </div>
  );
}

function PlaceChip({ testid, title, clearLabel, onClear, children }) {
  function clear(event) {
    const place = event.currentTarget.closest('.room-place');
    const other = [...place.querySelectorAll('.room-chip button')].find(button => button !== event.currentTarget);
    (other ?? place.querySelector('h1'))?.focus();
    onClear();
  }
  return (
    <span className="room-chip" data-testid={testid} title={title}>
      <span>{children}</span>
      <button type="button" aria-label={clearLabel} data-testid={testid + '-clear'} onClick={clear}><X aria-hidden="true" /></button>
    </span>
  );
}

/** A native modal drawer: the browser holds focus inside it, Escape or a click on the backdrop closes it, and focus goes back to its opener. */
export function useModal(onClose) {
  const ref = usePanelDismiss(true, onClose);
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    // jsdom has no showModal; the open attribute keeps the drawer readable there.
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    return () => {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return {
    ref,
    onCancel: (e) => { e.preventDefault(); onClose(); },
  };
}

function NavDrawer({ mode, onClose, children }) {
  return (
    <div className={'ov room-nav ' + mode}>
      <dialog {...useModal(onClose)} aria-label="Navigation" data-testid="room-nav-drawer">
        <div className="drawer">
          <div className="pair">
            <h3>Compose suite</h3>
            <button type="button" className="close" aria-label="Close" onClick={onClose}><X /></button>
          </div>
          {children}
        </div>
      </dialog>
    </div>
  );
}

// ---- 3. The side panel --------------------------------------------------------------------------------------------------
const WIDTH_KEY = 'compose:sidebarWidthPx';
const WIDTH = { start: 260, min: 160, step: 16 };
const maxWidth = () => Math.max(WIDTH.min, Math.round(window.innerWidth * 0.4));
const clampWidth = (px) => Math.max(WIDTH.min, Math.min(maxWidth(), Math.round(px)));

/**
 * One panel, opened on a section by that section's control. On a desktop, open or closed and the width are the person's
 * saved choice (the old sidebar's own keys); with none saved it starts closed. A phone's drawer saves nothing.
 */
export function useRoomPanel(tabs) {
  const phone = usePhoneLayout();
  const [open, setOpen] = useState(() => loadSidebarOpen(true));
  const [drawer, setDrawer] = useState(false);
  const [picked, setPicked] = useState(null);
  const [width, setWidth] = useState(() => {
    try { return parseInt(localStorage.getItem(WIDTH_KEY), 10) || WIDTH.start; } catch { return WIDTH.start; }
  });
  const wanted = phone ? drawer : open;
  const at = tabs.find((t) => t.key === picked) ?? tabs.find((t) => t.first) ?? tabs[0] ?? null;
  const put = (next) => {
    if (phone) { setDrawer(next); return; }
    setOpen(next);
    saveSidebarOpen(next);
  };
  return {
    phone,
    width: clampWidth(width),
    shown: wanted ? at : null,
    close: () => put(false),
    toggle: (key) => {
      put(!(wanted && at?.key === key));
      setPicked(key);
    },
    resize: (px) => {
      const next = clampWidth(px);
      setWidth(next);
      try { localStorage.setItem(WIDTH_KEY, String(next)); } catch { /* the width lasts for this visit */ }
    },
  };
}

function RoomPanel({ panel }) {
  const { shown, phone, close } = panel;
  const inner = (
    <>
      <div className="room-panel-head">
        <h2>{shown.label}</h2>
        <button type="button" className="room-tool" data-testid="panel-close" aria-label={'Close ' + shown.label} onClick={close}><X aria-hidden="true" /></button>
      </div>
      <div className="room-panel-body">{shown.node}</div>
    </>
  );
  if (phone) return <PanelDrawer label={shown.label} onClose={close}>{inner}</PanelDrawer>;
  return (
    <>
      <section className="room-panel" data-testid="room-panel" aria-label={shown.label} style={{ width: panel.width }}>{inner}</section>
      <Resizer width={panel.width} onResize={panel.resize} />
    </>
  );
}

function PanelDrawer({ label, onClose, children }) {
  return <dialog {...useModal(onClose)} className="room-panel-drawer" data-testid="room-panel" aria-label={label}>{children}</dialog>;
}

function Resizer({ width, onResize }) {
  const drag = (e) => {
    e.preventDefault();
    const left = e.currentTarget.previousElementSibling.getBoundingClientRect().left;
    const move = (ev) => onResize(ev.clientX - left);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const keys = { ArrowLeft: width - WIDTH.step, ArrowRight: width + WIDTH.step, Home: WIDTH.min, End: maxWidth() };
  return (
    <div
      role="separator" aria-orientation="vertical" aria-label="Panel width" tabIndex={0} className="room-panel-resize"
      data-testid="panel-resize" aria-valuenow={width} aria-valuemin={WIDTH.min} aria-valuemax={maxWidth()}
      onPointerDown={drag}
      onKeyDown={(e) => { if (e.key in keys) { e.preventDefault(); onResize(keys[e.key]); } }}
    />
  );
}

/** The item filters every project view reads: words, phase, track, and the tracks the Graph shows. */
export function ItemsPanel({
  query, onQuery, phase, onPhase, track, onTrack, tracks = [], visibleTracks = null, onToggleTrack, untriaged = 0, onIdeas, active = 0, onClear,
}) {
  return (
    <div className="room-items">
      <label>Search items
        <input type="search" data-testid="items-search" placeholder="Search..." value={query} onChange={(e) => onQuery(e.target.value)} />
      </label>
      <label>Phase
        <select data-testid="items-phase" value={phase ?? ''} onChange={(e) => onPhase(e.target.value || null)}>
          <option value="">All phases</option>
          {PHASES.map((p) => <option key={p} value={p}>{PHASE_LABELS[p] ?? p}</option>)}
        </select>
      </label>
      <label>Track
        <select data-testid="items-track" value={track ?? ''} onChange={(e) => onTrack(e.target.value || null)}>
          <option value="">All tracks</option>
          {track && !tracks.includes(track) && <option value={track}>{track}</option>}
          {tracks.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </label>
      {tracks.length > 0 && (
        <fieldset data-testid="items-visible-tracks">
          <legend>Tracks shown in the Graph</legend>
          {tracks.map((t) => (
            <label key={t}><input type="checkbox" checked={!visibleTracks || visibleTracks.has(t)} onChange={() => onToggleTrack(t, tracks)} />{t}</label>
          ))}
        </fieldset>
      )}
      {active > 0 && <button type="button" className="room-tool" data-testid="items-clear" onClick={onClear}>Clear {active === 1 ? 'the filter' : active + ' filters'}</button>}
      {(untriaged === null || untriaged > 0) && <button type="button" className="room-tool" data-testid="items-untriaged" title="View untriaged ideas" onClick={onIdeas}>{untriaged === null ? 'Ideas could not be read' : `${untriaged} untriaged ideas`}</button>}
    </div>
  );
}

// ---- 4. Screens in place of a room ----------------------------------------------------------------------------------------
/** -> 'yes' | 'unknown' | 'no' for a view that comes from an optional package; every other view is 'yes'. */
export const toolState = (view, availability) => (PACKAGE_GATED_VIEWS.includes(view) ? (availability?.[view] ?? 'unknown') : 'yes');

/** An optional tool that is being checked, or is not there: named, with a retry and a way back. The address stays. */
export function ToolGate({ view, state, wikiDisabled, onRetry, onBack }) {
  const name = SUB_LABELS[view] ?? view;
  if (state === 'unknown') {
    return <div className="room-message" role="status" data-testid="tool-checking"><p>Checking whether {name} is available…</p></div>;
  }
  return (
    <div className="room-message" role="alert" data-testid="tool-unavailable">
      <h2>{name} is unavailable</h2>
      {view === 'wiki' && wikiDisabled
        ? <p>Wiki is disabled for this workspace. After enabling it in the workspace settings file, retry to open this link.</p>
        : view === 'cadence'
          ? <p>Cadence was not found on the computer where Compose runs, so there are no plans, live work or diary to show. Everything else in Compose works without it. Once Cadence has written its first record there, Retry opens this page.</p>
          : <p>{name} is an optional tool. It is not installed with this Compose, or it is not answering right now.</p>}
      <MessageActions onRetry={onRetry} onBack={onBack} />
    </div>
  );
}

/** Between two workspaces nothing of either shows; `failed` says why the new one did not load. */
export function SwitchScreen({ name, failed = null, onRetry }) {
  if (!failed) return <div className="room-message" role="status" data-testid="workspace-loading"><p>Opening {name}…</p></div>;
  return (
    <div className="room-message" role="alert" data-testid="workspace-failed">
      <h2>{name} did not load</h2>
      <p>{failed}</p>
      <MessageActions onRetry={onRetry} />
    </div>
  );
}

function MessageActions({ onRetry, onBack }) {
  return (
    <p className="room-message-actions">
      <button type="button" data-testid="message-retry" onClick={onRetry}>Retry</button>
      {onBack && <button type="button" data-testid="message-back" onClick={onBack}>Back to {VIEW_LABELS.first}</button>}
    </p>
  );
}

// ---- 5. Back returns the place --------------------------------------------------------------------------------------------
// A room that is left unmounts. Each view remembers the last control used in it and its scroll positions, in memory, for
// the open workspace only; on Back they are found again by where they sat and what they said, retried while the room reads.
const TRY_EVERY_MS = 100;
const TRY_FOR_MS = 6000;
const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex], summary';
const words = (el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
const idOf = (el) => el.dataset?.focus ?? el.dataset?.testid ?? null;

function pathTo(root, el) {
  const path = [];
  for (let at = el; at && at !== root; at = at.parentElement) {
    if (!at.parentElement) return null;
    path.unshift([...at.parentElement.children].indexOf(at));
  }
  return path;
}
const at = (root, path) => path.reduce((el, i) => el?.children?.[i] ?? null, root);

/** The element `mark` describes: where it sat if it still says the same, else the only one like it. Null when unsure. */
function findAgain(root, mark) {
  const same = (el) => el?.tagName === mark.tag && idOf(el) === mark.id && words(el) === mark.text;
  const there = at(root, mark.path);
  if (same(there)) return there;
  const like = [...root.querySelectorAll(mark.tag)].filter(same);
  return like.length === 1 ? like[0] : null;
}

export function useRoomPlace(bodyRef, view, workspace) {
  const places = useRef(new Map());
  const now = useRef(view);
  const back = useRef(false);
  useEffect(() => { places.current.clear(); }, [workspace]);
  useEffect(() => {
    const root = bodyRef.current;
    const here = () => {
      if (!places.current.has(now.current)) places.current.set(now.current, { used: null, scroll: new Map() });
      return places.current.get(now.current);
    };
    const onUse = (e) => {
      const el = e.target instanceof Element ? (e.target.closest(FOCUSABLE) ?? e.target) : null;
      if (!el || el === root || !root.contains(el)) return;
      here().used = { path: pathTo(root, el), tag: el.tagName, id: idOf(el), text: words(el) };
    };
    const onScroll = (e) => {
      if (!(e.target instanceof Element) || !root.contains(e.target)) return;
      // The project map restores its own offsets for the exact visit and data revision.
      if (e.target.hasAttribute('data-map-position')) return;
      const path = pathTo(root, e.target);
      here().scroll.set(path.join('.'), { path, top: e.target.scrollTop, left: e.target.scrollLeft });
    };
    const onPop = () => { back.current = true; setTimeout(() => { back.current = false; }, 0); };
    const on = [[root, 'pointerdown', onUse], [root, 'focusin', onUse], [root, 'scroll', onScroll], [window, 'popstate', onPop]];
    for (const [el, name, fn] of on) el.addEventListener(name, fn, true);
    return () => { for (const [el, name, fn] of on) el.removeEventListener(name, fn, true); };
  }, [bodyRef]);
  useEffect(() => {
    const moved = now.current !== view;
    now.current = view;
    const kept = moved && back.current ? places.current.get(view) : null;
    if (kept) return restoreRoom(bodyRef, kept.used, [...kept.scroll.values()]);
    if (!moved) return undefined;
    const timer = setTimeout(() => focusArrival(view), 0);
    return () => clearTimeout(timer);
  }, [bodyRef, view]);
}

/** The pressed control went with the screen it was on: go on from the room's name, or the Overview's current page. */
function focusArrival(view) {
  const lost = () => document.activeElement === document.body || document.activeElement?.closest('[data-testid="first-screen-kept"]');
  const starts = view === 'first'
    ? ['[data-testid="first-screen"] [data-testid^="overview-nav-"][aria-current]', '[data-testid="first-screen"] .menu']
    : ['.room-place h1'];
  for (const start of starts) if (lost()) document.querySelector(start)?.focus({ preventScroll: true });
}

/** Put scroll and focus back, again and again until the room has them or the person acts. -> stop() */
function restoreRoom(bodyRef, used, scroll) {
  const until = Date.now() + TRY_FOR_MS;
  const acts = ['pointerdown', 'keydown', 'wheel'];
  let timer = null;
  const stop = () => {
    clearTimeout(timer);
    for (const name of acts) window.removeEventListener(name, stop, true);
  };
  const attempt = () => {
    const root = bodyRef.current;
    if (!root) return stop();
    let left = 0;
    for (const s of scroll) {
      const el = at(root, s.path);
      if (el?.hasAttribute('data-map-position')) continue;
      if (el) { el.scrollTop = s.top; el.scrollLeft = s.left; }
      if (!el || Math.abs(el.scrollTop - s.top) > 2) left += 1;
    }
    const target = used && findAgain(root, used);
    if (target && document.activeElement !== target) {
      if (!target.matches(FOCUSABLE)) target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    }
    if (used && !target) left += 1;
    if (left === 0 || Date.now() > until) return stop();
    timer = setTimeout(attempt, TRY_EVERY_MS);
    return undefined;
  };
  for (const name of acts) window.addEventListener(name, stop, true);
  attempt();
  return stop;
}

// ---- 6. One menu at a time ------------------------------------------------------------------------------------------------
const OPEN_MENU = '[aria-haspopup][aria-expanded="true"]';
/** True while a menu, sheet or dialog is open: Escape belongs to it, never to the room underneath. */
export const menuOpen = () => Boolean(document.querySelector(OPEN_MENU + ', [role="menu"], [role="dialog"], [role="alertdialog"], dialog[open]'));

/** Escape returns focus to the control that opened a menu, and a menu opened from the keyboard closes the others. */
export function useMenuManners() {
  useEffect(() => {
    const onKey = (e) => {
      const opener = e.key === 'Escape' ? [...document.querySelectorAll(OPEN_MENU)].at(-1) : null;
      if (!opener) return;
      setTimeout(() => {
        const lost = !document.activeElement || document.activeElement === document.body;
        if (lost && opener.isConnected && opener.getAttribute('aria-expanded') !== 'true') opener.focus();
      }, 0);
    };
    const onClick = (e) => {
      // The menus close on a press outside them; a key press on another menu's control sends none.
      const control = e.detail === 0 && e.target instanceof Element ? e.target.closest('[aria-haspopup]') : null;
      control?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('click', onClick, true);
    };
  }, []);
}
