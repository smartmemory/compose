import ExpandVisual from '../../ExpandVisual.jsx';
/**
 * LiveWorkView.jsx — Fleet > Ops > Live work (COMP-PLAN-LOOK-1): the one live-work view. One data block (lookData.js, from
 * GET /api/units/index) drawn three ways, Flow | Skyline | Board, for one day or the week. Every block opens its issue
 * (fix r1: the unit in the Cadence room when the board shows that lane's row, else its own record in the panel; the
 * roadmap record that names it, from the roadmap screen's records). The look is saved with the server's UI
 * settings (`ui.liveWork.look` in /api/settings). Read-only.
 *
 * The Projects column (COMP-DAY-PROJECTS-LIST-1) focuses every look on one project of the project model (GET /api/projects),
 * kept in the URL (`?proj=`) across look and day changes and reloads. Step states (COMP-PLAN-STEP-STATE-1) arrive
 * through each item's `stepState`, `unknown` until then.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useUnitIndex, refreshUnitIndex } from '../../../lib/useUnitIndex.js';
import { useVisionStore } from '../../vision/useVisionStore.js';
import { useNavigation } from '../../../lib/navigation.jsx';
import { itemFeatureCode } from '../focusedFeature.js';
import { buildLookData, dayKey, itemsFor, quietFor, stateBreakdown, zoneCounts, savedLook, lookPatch, LOOKS, LOOK_STATES, hhmm, projectRows, projectView, projectsFrom, blockView } from './lookData.js';
import { WorkNames } from './looks/WorkNames.jsx';
import './looks/monitor.css';
import ProjectsList from './looks/ProjectsList.jsx';
import { motionReduced } from '../../../lib/motion.js';
import { useProjectModel } from '../../../lib/fleetProjects.js';
import { LookState, FOCUS, Block } from './looks/lookUi.jsx';
import { LookPanel, LookTip } from './looks/LookDetail.jsx';
import { ReplayDays } from '../../../overview/activity/ReplayInterval.jsx';
import FlowLook from './looks/FlowLook.jsx';
import SkylineLook from './looks/SkylineLook.jsx';
import BoardLook from './looks/BoardLook.jsx';
import { laneFaultWords, lostWords, whyWords } from '../../../lib/sourceWords.js';
import { useRoadmapUnits, useCadenceBelt } from './looks/useLookSources.js';
import { buildUrl } from '../../../../lib/url-state.js';

const NO_CODES = Object.freeze([]);
const LOOK_COMPONENT = { flow: FlowLook, sky: SkylineLook, board: BoardLook };

// 1. Small parts --------------------------------------------------------------------------------------------------------

function Toggle({ value, options, onChange, label, testPrefix }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1">
      {options.map(([k, text, sub]) => (
        <button key={k} type="button" aria-pressed={value === k} data-testid={`${testPrefix}-${k}`} onClick={() => onChange(k)}
          className={`rounded-md border px-2.5 py-0.5 text-xs ${value === k ? 'border-sky-500 bg-sky-500/20 font-semibold' : 'border-border hover:bg-muted'} ${FOCUS}`}>
          {text}{sub && <span className="ml-1 text-[10px] text-muted-foreground">{sub}</span>}
        </button>
      ))}
    </div>
  );
}

function Header({ items, quiet, data }) {
  const z = zoneCounts(items);
  const every = [...items, ...quiet]; // link counts cover the quiet group too (its blocks carry the same marks)
  const unlinked = every.filter((i) => i.linkState === 'unlinked').length;
  const unknown = every.filter((i) => i.linkState === 'unknown').length;
  const ambiguous = every.filter((i) => i.linkState === 'ambiguous').length;
  const atLeast = data.incomplete ? 'at least ' : '';
  return (
    <div className="text-xs text-muted-foreground shrink-0" data-testid="look-head">
      <b className="text-foreground">{atLeast}{items.length}</b> items · <span className="text-red-500">stuck {z.stuck}</span> · moving {z.moving} · <span className="text-green-600">landed {z.landed}</span>
      {quiet.length > 0 && <span data-testid="look-quiet-count"> · open, no stamp today {quiet.length}</span>}
      {' · '}<span data-testid="look-unlinked-count">{unlinked} unlinked</span>
      {ambiguous > 0 && <span data-testid="look-ambiguous-count"> · {ambiguous} ambiguous (several roadmap records)</span>}
      {unknown > 0 && <span data-testid="look-unknown-count"> · {unknown} not checked (roadmap lookup unavailable)</span>}
      <span className="monitor-help"> · Hover or focus for details. Press Enter to inspect.</span>
    </div>
  );
}

/**
 * COMP-PLAN-LOOK-DAY-1: every open unit with no stamp today that did not move in the window, in ONE group under the looks,
 * closed by default, with a per-state breakdown in its title (fix r1 09597f6a: hiding them was a silent drop).
 */
export function QuietGroup({ items, ui }) {
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  const parts = stateBreakdown(items).map(([s, n]) => `${LOOK_STATES[s].label} ${n}`).join(', ');
  return (
    <div className="shrink-0 rounded-md border border-border bg-card/40 px-1.5 py-1" data-testid="look-quiet">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="look-quiet-toggle"
        className={`w-full text-left text-[11px] text-muted-foreground truncate ${FOCUS}`} title={parts}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> open, no stamp today (<b className="text-foreground">{items.length}</b>)
        <span className="ml-1">· not moved in the last seven days · {parts}</span>
      </button>
      {open && (
        <div className="mt-1 max-h-[160px] overflow-auto flex flex-wrap gap-0.5" data-testid="look-quiet-blocks">
          {items.map((i) => <Block key={i.key} item={i} size={8} ui={ui} />)}
        </div>
      )}
    </div>
  );
}

/** Lane filter chips (the lane is a filter, never a sub-grouping): All plus each lane of the view with its count. */
function LaneChips({ items, quiet, lane, onLane }) {
  const n = {};
  for (const i of [...items, ...quiet]) n[i.lane] = (n[i.lane] ?? 0) + 1;
  const lanes = Object.keys(n).sort((a, b) => n[b] - n[a] || a.localeCompare(b));
  if (lanes.length < 2 && !lane) return null;
  const chip = (k, text, count) => (
    <button key={k ?? '*'} type="button" aria-pressed={lane === k} data-testid={`look-lane-${k ?? 'all'}`} onClick={() => onLane(k)}
      className={`rounded-full border px-2 py-px text-[11px] ${lane === k ? 'border-sky-500 bg-sky-500/20' : 'border-border hover:bg-muted'} ${FOCUS}`}>
      {text} <span className="text-muted-foreground">{count}</span>
    </button>
  );
  return (
    <div role="group" aria-label="Lane" className="flex flex-wrap gap-1 shrink-0" data-testid="look-lanes">
      {chip(null, 'All lanes', items.length + quiet.length)}
      {lanes.map((k) => chip(k, k, n[k]))}
    </div>
  );
}

/** The data block narrowed to one lane (null = every lane). */
export function laneView(data, lane) {
  if (!data || !lane) return data;
  return { ...data, days: data.days.map((d) => ({ ...d, items: d.items.filter((i) => i.lane === lane), quiet: d.quiet.filter((i) => i.lane === lane) })) };
}

/** Failed refresh, incomplete index, unreadable roadmap lookup: the picture stays, the counts are qualified, Retry is here. */
function Notices({ data, source, onRetry, onRetryRoadmap }) {
  const out = [];
  if (source?.error && data) out.push(['stale', `${lostWords('The live work', source.error)} Showing the last good read${data.asOf ? ` from ${hhmm(Date.parse(data.asOf), data.offsetMin)}` : ''}.`, onRetry]);
  if (data?.incomplete) out.push(['partial', `Not every lane was read, counts are a lower bound. ${[...new Set(data.warnings.map(laneFaultWords))].join(' ')}`, onRetry]);
  if (data && data.roadmapStatus === 'error') out.push(['roadmap', `${whyWords(data.roadmapError) || 'The roadmap could not be read.'} Blocks say "not checked", not "unlinked".`, data.roadmapAbsent ? null : onRetryRoadmap]);
  if (!out.length) return null;
  return (
    <div className="shrink-0 space-y-0.5" data-testid="look-notices">
      {out.map(([k, text, retry]) => (
        <div key={k} role="alert" data-testid={`look-notice-${k}`} className="flex items-center gap-2 rounded border border-amber-500/60 bg-amber-500/10 px-2 py-0.5 text-[11px]">
          <span className="min-w-0 truncate" title={text}>{text}</span>
          {retry && <button type="button" onClick={retry} className={`shrink-0 rounded border px-2 text-[11px] hover:bg-muted ${FOCUS}`}>Retry</button>}
        </div>
      ))}
    </div>
  );
}

/** The selected day's notes (fix r1, LOW 10): what this day can and cannot show. Today's note first; past days as one line. */
export function dayNotes(data, current) {
  if (!data) return [];
  const days = current === 'week' ? data.days : data.days.filter((d) => d.date === current);
  const out = [];
  const t = days.find((d) => d.isToday);
  const carried = t ? t.items.filter((i) => i.carried).length : 0;
  if (carried) out.push(`${t.label}: ${carried} still open with no stamp today but moved this week, shown with their last stamp and no hour`);
  if (t?.quiet.length) out.push(`${t.label}: ${t.quiet.length} more open units did not move this week, in the folded group below`);
  const past = days.filter((d) => !d.isToday);
  if (past.length) {
    const which = past.length === 1 ? past[0].label : `${past[0].label} to ${past.at(-1).label}`;
    out.push(`${which}: running, queued and waits are only known for today; units that moved without landing are "worked, not landed"`);
  }
  return out;
}

function Footnote({ data, current }) {
  if (!data) return null;
  const read = Date.parse(data.asOf ?? '');
  const at = Number.isFinite(read) ? hhmm(read, data.offsetMin) : 'unknown';
  const notes = dayNotes(data, current);
  const all = [...notes, ...(data.warnings.length ? [[...new Set(data.warnings.map(laneFaultWords))].join(' ')] : [])];
  return (
    <details className="text-[11px] text-muted-foreground shrink-0 max-h-[35vh] overflow-y-auto" data-testid="look-foot">
      <summary className="cursor-pointer">
      From the lane stamp files, as of {at}. Lane states can outlast a job.{current === 'week' && ' Compare days'}
      </summary>
      One block = one unit on one day (a stamp that day, or still open today).
      {current === 'week' && <>
        <p>A unit can appear on multiple days. Past days show stamps, not historical queues.
          {data.incomplete && ' Counts only include lanes we could read.'}</p>
        <table className="w-full max-w-md text-right tabular-nums" aria-label="Activity by day">
          <thead><tr><th className="text-left">Day</th><th>With stamps</th><th>Landed</th><th>Open without stamps</th></tr></thead>
          <tbody>{data.days.map(d => <tr key={d.date}>
            <th scope="row" className="text-left">{d.label}</th>
            <td>{d.items.filter(item => item.stamps.length).length}</td>
            <td>{d.items.filter(item => item.state === 'landed').length}</td>
            <td>{d.isToday ? d.quiet.length + d.items.filter(item => !item.stamps.length).length : 'Unknown'}</td>
          </tr>)}</tbody>
        </table>
      </>}
      {all.length > 0 && <span data-testid="look-day-notes"> {all.join('. ')}.</span>}
    </details>
  );
}

// 2. Interaction state --------------------------------------------------------------------------------------------------

/** `#look=board&day=week` (the sketch's fragment): the initial look and day when the page opens with one. */
export function fragmentView(hash) {
  const out = {};
  if (typeof hash !== 'string' || !hash.startsWith('#')) return out;
  for (const kv of hash.slice(1).split('&')) {
    const [k, v] = kv.split('=');
    if (k === 'look' && LOOKS.some(([key]) => key === v)) out.look = v;
    if (k === 'day' && v) out.day = decodeURIComponent(v) === 'today' ? null : decodeURIComponent(v);
    if (k === 'proj' && v) out.proj = decodeURIComponent(v);
  }
  return out;
}
/** The project pick from the query (`?proj=`, written by the view) or, for a sketch-style link, the fragment. */
export function initialViewFrom(search, hash) {
  const out = fragmentView(hash);
  try {
    const params = new URLSearchParams(typeof search === 'string' ? search : '');
    if (['day','ops'].includes(params.get('view'))) {
      const look = params.get('liveLook');
      const day = params.get('liveDay');
      if (LOOKS.some(([id]) => id === look)) out.look = look;
      if (day === 'week' || /^\d{4}-\d{2}-\d{2}$/.test(day)) out.day = day;
      if (params.get('liveLane')) out.lane = params.get('liveLane');
      if (params.get('liveList') === '1') out.names = true;
    }
    const q = params.get('proj');
    if (q) out.proj = q;
    const b = params.get('block'); // COMP-USABILITY-S6: the Map's block panel "Show on Day" (lib/url-state.js owns `block=`)
    if (b) out.block = b;
  } catch { /* no query */ }
  return out;
}
const initialFragment = () => { try { return initialViewFrom(globalThis.location?.search, globalThis.location?.hash); } catch { return {}; } };

/**
 * `search` with `proj=` set to `proj` (null removes it), every other parameter kept. The pick rides the query, not the hash:
 * the App's URL sync (lib/url-state.js `buildUrl`) keeps query parameters and drops any hash but the ribbon's.
 */
export function withProjectParam(search, proj) {
  const q = new URLSearchParams(typeof search === 'string' ? search : '');
  if (proj != null) q.set('proj', proj); else q.delete('proj');
  const s = q.toString();
  return s ? `?${s}` : '';
}
function writeProjectParam(proj) {
  try {
    const loc = globalThis.location;
    if (!loc || !globalThis.history?.replaceState) return;
    const next = withProjectParam(loc.search, proj);
    if (next === loc.search) return;
    globalThis.history.replaceState(globalThis.history.state, '', `${loc.pathname}${next}${loc.hash}`);
  } catch (err) { console.warn(`[live-work] WARNING the project pick was not written to the URL: ${err?.message ?? err}`); }
}

/** COMP-USABILITY-S6: drop `block=` from the address (Day's "all blocks" button); every other parameter and the hash kept. */
function clearBlockParam() {
  try {
    const loc = globalThis.location;
    if (!loc || !globalThis.history?.replaceState) return;
    const q = new URLSearchParams(loc.search);
    if (!q.has('block')) return;
    q.delete('block');
    const s = q.toString().replace(/%3A/gi, ':');
    globalThis.history.replaceState(globalThis.history.state, '', `${loc.pathname}${s ? `?${s}` : ''}${loc.hash}`);
  } catch (err) { console.warn(`[live-work] WARNING the block filter was not cleared from the URL: ${err?.message ?? err}`); }
}

/** The block filter line: "<n> items in block <title>" (its id only when it has no title) or that the day has none there, with a button back to every block. */
function BlockLine({ block, name, count, dayName, roadmapStatus, onClear }) {
  const when = dayName === 'Today' ? 'today' : dayName;
  const text = roadmapStatus !== 'ok'
    ? `Block ${name}: the roadmap links could not be read, so no item can be placed in it`
    : count ? `${count} item${count === 1 ? '' : 's'} in block ${name}` : `Day has no items in block ${name} ${when}`;
  return (
    <div className="flex flex-wrap items-center gap-2 shrink-0 text-[11px]" data-testid="day-block-filter" data-block={block}>
      <span className={roadmapStatus !== 'ok' ? 'text-amber-400' : 'text-muted-foreground'} data-testid="day-block-line">{text}</span>
      <button type="button" onClick={onClear} data-testid="day-block-clear" className={`rounded border border-border px-1.5 hover:bg-muted ${FOCUS}`}>all blocks</button>
    </div>
  );
}

function useLook(settings, onSaveLook, fromUrl) {
  const [look, setLook] = useState(() => fromUrl.look ?? savedLook(settings));
  const picked = useRef(!!fromUrl.look);
  useEffect(() => { if (!picked.current) setLook(savedLook(settings)); }, [settings]);
  const choose = useCallback((k) => { picked.current = true; setLook(k); onSaveLook?.(k); }, [onSaveLook]);
  return [look, choose];
}

// Amend only the current history entry. Back can restore a local choice
// without overwriting a preference or turning each filter into a new page.
function rememberLive(changes) {
  const url = new URL(window.location.href);
  const q = url.searchParams;
  if (!['day', 'ops'].includes(q.get('view'))) return;
  for (const [key, value] of Object.entries(changes)) {
    if (value) q.set(key, value); else q.delete(key);
  }
  window.history.replaceState(window.history.state, '', url);
}

function useFade(look, reducedMotion) {
  const reduced = reducedMotion ?? motionReduced();
  const [shown, setShown] = useState(true);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return undefined; }
    if (reduced) return undefined;
    setShown(false);
    const raf = globalThis.requestAnimationFrame ?? ((f) => setTimeout(f, 16));
    const id = raf(() => setShown(true));
    return () => (globalThis.cancelAnimationFrame ?? clearTimeout)(id);
  }, [look, reduced]);
  return { reduced, shown };
}

/**
 * The opened panel and the hover tip. `dismiss` (day or filter change) drops both and leaves focus where the user is; a look
 * change drops only the tip, because the same unit is still on screen (A02-N5);
 * `close` returns focus to the block that opened the panel while it is still on the page, else to the pressed look button.
 */
function useBlockUi(rootRef) {
  const [panel, setPanel] = useState(null);
  const [selected, select] = useState(null);
  const [tip, setTip] = useState(null);
  const back = useRef(null);
  const ui = useMemo(() => ({
    open: (item, el) => { back.current = el; select(item.key); setTip(null); setPanel(item); },
    hover: (item, el) => setTip({ item, rect: el.getBoundingClientRect() }),
    unhover: () => setTip(null),
  }), []);
  const dismiss = useCallback(() => { setPanel(null); setTip(null); back.current = null; }, []);
  const close = useCallback(() => {
    setPanel(null);
    const el = back.current;
    back.current = null;
    const target = el?.isConnected ? el : rootRef.current?.querySelector('[data-testid^="look-btn-"][aria-pressed="true"]');
    target?.focus?.();
  }, [rootRef]);
  return { ui: { ...ui, selected }, panel, tip, close, dismiss };
}

/**
 * COMP-USABILITY-S4-UNITS-OPEN-WHERE-YOU-ARE: the block panel writes the `unit=<id>` address. Opening a block writes it; closing
 * the panel (✕, Escape) or dropping it (a day, lane or project change) clears it. With no `onUnitAddress` (a bare render,
 * tests) the block ui is returned untouched.
 */
function useAddressedBlockUi({ ui, panel, close, dismiss }, onUnitAddress) {
  const panelRef = useRef(panel);
  panelRef.current = panel;
  return useMemo(() => {
    if (typeof onUnitAddress !== 'function') return { ui, close, dismiss };
    return {
      ui: { ...ui, open: (item, el) => { ui.open(item, el); onUnitAddress(item.id); } },
      close: () => { close(); onUnitAddress(null); },
      dismiss: () => { const had = !!panelRef.current; dismiss(); if (had) onUnitAddress(null); },
    };
  }, [ui, close, dismiss, onUnitAddress]);
}

/**
 * COMP-USABILITY-S4: the address opens the block. When `unit=` names a unit with a block on the page (load, Back, a drawer or
 * alert link), that block's panel opens; when it names one with no block here, Day's panel closes and the shell's panel shows it
 * over Day (one panel at a time). Acts on an address change, and once on the first blocks that hold the address (data loads
 * after the URL). `onHoldUnit` tells the shell which unit Day's own panel shows, so the shell does not draw a second one.
 */
function useFollowUnitAddress({ unitAddress, blocks, panel, open, drop, onHoldUnit, active }) {
  const prev = useRef(undefined);
  const applied = useRef(null);
  const panelRef = useRef(panel);
  panelRef.current = panel;
  useEffect(() => {
    if (!active) return;
    const changed = prev.current !== unitAddress;
    prev.current = unitAddress;
    const cur = panelRef.current;
    if (!unitAddress) { applied.current = null; if (changed && cur) drop(); return; }
    if (cur?.id === unitAddress) { applied.current = unitAddress; return; }
    if (!changed && applied.current === unitAddress) return;
    const hit = blocks.find((b) => b.id === unitAddress);
    // Filed in several lanes: no block is opened by guess, the unit's own record over Day asks which one is meant.
    if (hit && !inSeveralLanes(blocks, unitAddress)) { applied.current = unitAddress; open(hit, null); } else if (cur) drop();
  }, [unitAddress, blocks, active]); // eslint-disable-line react-hooks/exhaustive-deps -- open/drop are stable; the panel is read through its ref
  const held = panel?.id ?? null;
  useEffect(() => { if (typeof onHoldUnit === 'function') onHoldUnit(held); }, [held, onHoldUnit]);
  useEffect(() => () => { if (typeof onHoldUnit === 'function') onHoldUnit(null); }, [onHoldUnit]);
}

/** True when the blocks of one unit stand in more than one lane: then the address alone does not say which one is meant (F-07). */
const inSeveralLanes = (blocks, id) => new Set(blocks.filter((b) => b.id === id).map((b) => b.lane)).size > 1;

/** The day and block a jump asked for: the recorded attempt's day when the unit is on it, else the last shown day that has it. */
export function askedBlock(all, { id, at }) {
  const t = Date.parse(at ?? '');
  const wanted = Number.isFinite(t) ? dayKey(t, all.offsetMin) : null;
  const days = [...all.days].reverse();
  for (const d of [...days.filter((x) => x.date === wanted), ...days]) {
    const hit = [...d.items, ...d.quiet].find((i) => i.id === id);
    if (hit) return { date: d.date, hit };
  }
  return null;
}

/** Below this width of the Live work panel itself, the Projects list is a select (default by COMP-DAY-PROJECTS-LIST-1, not owner-set). */
export const NARROW_PX = 640;

/** True while the element is narrower than `px` (the panel's own width: the Day page's sidebar and split change it, not the viewport). */
function useNarrow(ref, px, forced) {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    const RO = globalThis.ResizeObserver;
    if (forced != null || !el || !RO) return undefined;
    const measure = () => setNarrow(el.getBoundingClientRect().width < px);
    measure();
    const ro = new RO(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, px, forced]);
  return forced ?? narrow;
}

// 3. The view -----------------------------------------------------------------------------------------------------------

/**
 * COMP-USABILITY-S2-ONE-ROADMAP-ONE-ADDRESS: Day's "Roadmap entry" lands on the Map row, not the tracker panel. One address,
 * `?view=roadmap-map&node=feature:<id>&open=feature:<id>` (the Map opens the block above it), one Back step to Day. With no
 * navigation (a bare render) it falls back to the tracker event with one WARNING. Returns true when it went to the Map.
 */
export function openRoadmapRow(featureCode, openView) {
  if (!featureCode) return false;
  if (typeof openView !== 'function' || !globalThis.history || !globalThis.location) {
    console.warn(`[live-work] WARNING no navigation to the roadmap Map: ${featureCode} opens in the tracker panel instead`);
    globalThis.dispatchEvent?.(new CustomEvent('compose:select-feature', { detail: { featureCode } }));
    return false;
  }
  const row = { level: 'feature', id: featureCode };
  const loc = globalThis.location;
  globalThis.history.pushState(globalThis.history.state, '', `${loc.pathname}${buildUrl({ view: 'roadmap-map', pane: null, ribbonHash: '', node: row, open: [row] }, loc.search)}`);
  openView('roadmap-map');
  return true;
}

/**
 * The view on plain props (tests drive this). `source` is a sourceState (data = the unit index body); `roadmap` the records
 * lookup (useRoadmapUnits); `belt` the Cadence board rows (useCadenceBelt).
 */
export function LiveWork({ source, roadmap = null, belt = null, roadmapCodes = NO_CODES, projects = null, settings, onSaveLook, onRetry, onRetryRoadmap, onOpenUnit, onOpenRoadmap, now, reducedMotion, initialView, narrow: narrowForced, unitAddress = null, onUnitAddress = null, onHoldUnit = null, asked = null, onAsked = null }) {
  // fix r1 (review MEDIUM 2): `records` goes through to the join, else a declared roadmap_id that exists reads "missing".
  const roadmapIn = useMemo(() => (roadmap ? { status: roadmap.status, units: roadmap.units, records: roadmap.records, error: roadmap.error, absent: roadmap.absent } : null),
    [roadmap?.status, roadmap?.units, roadmap?.records, roadmap?.error, roadmap?.absent]); // eslint-disable-line react-hooks/exhaustive-deps -- fields, not the reload fn
  const all = useMemo(
    () => (source?.data ? buildLookData(source.data, { roadmap: roadmapIn, roadmapCodes, projects, now }) : null),
    [source?.data, roadmapIn, roadmapCodes, projects, now],
  );
  const fromUrl = useMemo(() => initialView ?? initialFragment(), []); // eslint-disable-line react-hooks/exhaustive-deps -- first render only
  const [lane, setLaneRaw] = useState(fromUrl.lane ?? null);
  // COMP-DAY-PROJECTS-LIST-1: the project pick applies only once the model is read (an unread model gives no block a project).
  const [project, setProjectRaw] = useState(fromUrl.proj ?? null);
  const projectsOk = all?.projectsStatus === 'ok';
  const focus = projectsOk ? project : null;
  // COMP-USABILITY-S6: the roadmap-block filter (`block=`) narrows the data before the lane and project filters, which are unchanged.
  const [block, setBlockRaw] = useState(fromUrl.block ?? null);
  const blocked = useMemo(() => blockView(all, block), [all, block]);
  const blockName = roadmap?.blocks?.[block] ?? block;
  const laned = useMemo(() => laneView(blocked, lane), [blocked, lane]);
  const projected = useMemo(() => projectView(blocked, focus), [blocked, focus]);
  const data = useMemo(() => projectView(laned, focus), [laned, focus]);
  const rootRef = useRef(null);
  const [look, setLookRaw] = useLook(settings, onSaveLook, fromUrl);
  const [day, setDayRaw] = useState(fromUrl.day ?? null);
  const { reduced, shown } = useFade(look, reducedMotion);
  const narrow = useNarrow(rootRef, NARROW_PX, narrowForced);
  const blockUi = useBlockUi(rootRef);
  const { panel, tip } = blockUi;
  const { ui, close, dismiss } = useAddressedBlockUi(blockUi, onUnitAddress);
  const [names, setNames] = useState(!!fromUrl.names);
  const { unhover } = blockUi.ui;
  const setLook = useCallback((k) => { unhover(); setNames(false); setLookRaw(k); rememberLive({ liveLook:k, liveList:null, liveHour:null }); }, [unhover, setLookRaw]);
  useEffect(() => {
    // A look change keeps the open unit. Keep the exact lane, unit and date in sight.
    const frame = window.requestAnimationFrame?.(() => {
      const mark = rootRef.current?.querySelector('[data-key][aria-pressed="true"]');
      mark?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    });
    return () => window.cancelAnimationFrame?.(frame);
  }, [look, names]);
  const setDay = useCallback((k) => { dismiss(); setDayRaw(k); rememberLive({ liveDay:k, liveHour:null }); }, [dismiss]);
  const setLane = useCallback((k) => { dismiss(); setLaneRaw(k); rememberLive({ liveLane:k }); }, [dismiss]);
  const setProject = useCallback((k) => { dismiss(); setProjectRaw(k); writeProjectParam(k); }, [dismiss]);
  const clearBlock = useCallback(() => { dismiss(); setBlockRaw(null); clearBlockParam(); }, [dismiss]);
  const today = data?.days.at(-1)?.date;
  const current = day && (day === 'week' || data?.days.some((d) => d.date === day)) ? day : today;
  const items = itemsFor(data, current);
  const quiet = quietFor(data, current);
  // Each filter counts over the other one applied, so a count is what a click on it shows (note 3, COUNT = LIST).
  const allItems = itemsFor(projected, current);
  const allQuiet = quietFor(projected, current);
  const projectList = useMemo(() => projectRows(itemsFor(laned, current), quietFor(laned, current), all?.projectOrder ?? [], focus),
    [laned, current, all, focus]);
  const focusName = focus == null ? null : focus.replace('/', ' / ');
  const Look = LOOK_COMPONENT[look];
  const dayOptions = data ? [...data.days.map((d) => [d.date, d.label]), ['week', 'Week', `${data.days[0].date.slice(5)} to ${today.slice(5)}`]] : [];
  const dayName = current === 'week' ? 'this week' : (data?.days.find((d) => d.date === current)?.label ?? '');
  const onKeyDown = (e) => { if (e.key === 'Escape' && panel) { e.stopPropagation(); close(); } };
  const blocks = useMemo(() => [...items, ...quiet], [items, quiet]);
  const inspected = panel && blocks.find(item => item.key === panel.key);
  useEffect(() => {
    if (!narrow || !current) return;
    const strip = rootRef.current?.querySelector('[aria-label="Day"]');
    const button = strip?.querySelector('[aria-pressed="true"]');
    if (button) strip.scrollLeft = button.offsetLeft - strip.offsetLeft - (strip.clientWidth - button.offsetWidth) / 2;
  }, [current, narrow]);
  useFollowUnitAddress({ unitAddress, blocks, panel, open: blockUi.ui.open, drop: blockUi.dismiss, onHoldUnit, active: typeof onUnitAddress === 'function' });
  // COMP-ROOM-ROADMAP G9: a unit chosen in the Overview (DayView's room focus) is shown once, on its day. Declared after the
  // address effect, so its day wins over today's block of the same unit. Filters go only when they would hide it.
  const [absent, setAbsent] = useState(null);
  useEffect(() => {
    if (!asked || !all) return;
    const found = askedBlock(all, asked);
    setAbsent(found ? null : asked.id);
    if (found) {
      const shownDay = data.days.find((d) => d.date === found.date);
      if (![...shownDay.items, ...shownDay.quiet].some((i) => i.key === found.hit.key)) {
        setLaneRaw(null); setProjectRaw(null); setBlockRaw(null);
        rememberLive({ liveLane: null }); writeProjectParam(null); clearBlockParam();
      }
      setDayRaw(found.date);
      rememberLive({ liveDay: found.date });
      const everyDay = all.days.flatMap((d) => [...d.items, ...d.quiet]);
      if (inSeveralLanes(everyDay, asked.id)) blockUi.dismiss(); else blockUi.ui.open(found.hit, null);
    } else blockUi.dismiss();
    onUnitAddress?.(asked.id, { replace: true });
    onAsked?.();
  }, [asked, all]); // eslint-disable-line react-hooks/exhaustive-deps -- once per request, on the first data that can answer it

  let body;
  if (!data && source?.error) body = <LookState kind="error" look={look} message={source.error} onRetry={onRetry} />;
  else if (!data) body = <LookState kind="loading" look={look} />;
  else if (block != null && !items.length && !quiet.length) body = <LookState kind="empty" look={look} message={`Day has no items in block ${blockName} ${dayName === 'Today' ? 'today' : `on ${dayName}`}${focus != null ? ` for ${focusName}` : ''}${lane ? ` in lane ${lane}` : ''}. Pick all blocks to see the rest.`} />;
  else if (focus != null && !items.length && !quiet.length) body = <LookState kind="empty" look={look} message={`No blocks for ${focusName} on ${dayName === 'Today' ? 'today' : dayName}${lane ? ` in lane ${lane}` : ''}. Pick All or another project to see the rest.`} />;
  else if (!items.length && !quiet.length) body = <LookState kind="empty" look={look} message={`Nothing touched on ${dayName === 'Today' ? 'today' : dayName}${data.incomplete ? ' in the lanes that were read' : ''}.`} />;
  else if (!items.length && !names) body = <LookState kind="empty" look={look} message={`No activity recorded ${dayName === 'Today' ? 'today' : dayName}; the open units with no stamp are in the group below.`} />;
  else if (names) body = <WorkNames items={blocks} data={data} ui={ui} searchable />;
  else body = <Look key={current} data={data} day={current} items={items} ui={ui} />;

  return (
    <div ref={rootRef} onKeyDown={onKeyDown} className="h-full min-h-0 flex flex-col gap-1.5" data-visual="panel" data-testid="live-work" data-compact={narrow} data-look={look} data-day={current ?? ''}>
      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        <ExpandVisual name="Live work" />
        <Toggle value={look} options={LOOKS} onChange={setLook} label="Look" testPrefix="look-btn" />
        {data && <button type="button" aria-pressed={names} data-testid="look-names"
          onClick={() => { unhover(); setNames(!names); rememberLive({ liveList:names ? null : 1 }); }}
          className={`text-xs px-2 py-1 border border-border rounded aria-pressed:bg-sky-500/20 ${FOCUS}`}>{names ? 'Chart' : 'List'}</button>}
        {data && current && <ReplayDays data={data} day={current} />}
        {data && <Toggle value={current} options={dayOptions} onChange={setDay} label="Day" testPrefix="look-day" />}
      </div>
      {data && block != null && <BlockLine block={block} name={blockName} count={blocks.length} dayName={dayName} roadmapStatus={all?.roadmapStatus} onClear={clearBlock} />}
      {data && absent && absent === unitAddress && <p role="status" className="shrink-0 text-xs text-muted-foreground" data-testid="look-asked-absent">{data.incomplete
        ? `${absent} was not found. Not every lane could be read.` : `${absent} has no activity recorded on the days shown here.`}</p>}
      {data && <LaneChips items={allItems} quiet={allQuiet} lane={lane} onLane={setLane} />}
      {data && <Header items={items} quiet={quiet} data={data} />}
      <Notices data={data} source={source} onRetry={onRetry} onRetryRoadmap={onRetryRoadmap} />
      <div className={`monitor-content flex-1 min-h-0 flex ${narrow ? 'flex-col' : 'flex-row'} gap-2`}>
        <ProjectsList list={projectList} selected={focus} onSelect={setProject} status={all ? all.projectsStatus : 'loading'}
          error={all?.projectsError ?? null} dayName={dayName} narrow={narrow} />
        <div className="relative flex-1 min-w-0 min-h-0">
          <div data-testid="look-stage" data-motion={reduced ? 'reduced' : 'fade'}
            className={`h-full min-h-0 transition-opacity duration-150 ease-out motion-reduce:transition-none ${shown ? 'opacity-100' : 'opacity-0'}`}>
            {body}
          </div>
          <LookPanel item={inspected ?? panel} unavailable={!!panel && !inspected} data={data} belt={belt} onClose={close} onOpenUnit={onOpenUnit} onOpenRoadmap={onOpenRoadmap} />
        </div>
      </div>
      {data && !names && <QuietGroup key={`${current}|${lane ?? ''}`} items={quiet} ui={ui} />}
      <Footnote data={data} current={current} />
      <LookTip tip={tip} offsetMin={data?.offsetMin ?? 0} />
    </div>
  );
}

/** Wired to the shared unit index, the roadmap records, the Cadence board, the user's settings and navigation. */
export default function LiveWorkView({ asked = null, onAsked = null } = {}) {
  const source = useUnitIndex();
  const roadmap = useRoadmapUnits();
  const belt = useCadenceBelt();
  const model = useProjectModel();
  const projects = useMemo(() => projectsFrom(model, roadmap.root), [model, roadmap.root]);
  const items = useVisionStore((s) => s.items);
  const settings = useVisionStore((s) => s.settings);
  const updateSettings = useVisionStore((s) => s.updateSettings);
  const navigation = useNavigation();
  const roadmapCodes = useMemo(() => (items ?? []).map(itemFeatureCode).filter(Boolean), [items]);
  const onSaveLook = useCallback((look) => { Promise.resolve(updateSettings?.(lookPatch(look)))
    .catch((e) => console.warn(`[live-work] WARNING the look was not saved to settings: ${e?.message ?? e}`)); }, [updateSettings]);
  const openRoom = navigation?.openRoom;
  const onOpenUnit = useMemo(() => (openRoom ? ({ id, lane }) => openRoom('cadence', { kind: 'unit', id, lane }) : null), [openRoom]);
  const openView = navigation?.openView;
  const onOpenRoadmap = useCallback((featureCode) => openRoadmapRow(featureCode, openView), [openView]);
  const onRetry = useCallback(() => { refreshUnitIndex(); belt.reload(); }, [belt.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  // COMP-USABILITY-S4: the block panel and the shell's `unit=` address are one place (writeUnit in App.jsx)
  const openUnit = navigation?.openUnit;
  const closeUnit = navigation?.closeUnit;
  const onUnitAddress = useMemo(() => (openUnit && closeUnit ? (id, ...how) => (id ? openUnit(id, ...how) : closeUnit()) : null), [openUnit, closeUnit]);
  return (
    <LiveWork source={source} roadmap={roadmap} belt={belt} roadmapCodes={roadmapCodes} projects={projects} settings={settings} onSaveLook={onSaveLook}
      onRetry={onRetry} onRetryRoadmap={roadmap.reload} onOpenUnit={onOpenUnit} onOpenRoadmap={onOpenRoadmap}
      unitAddress={navigation?.unit ?? null} onUnitAddress={onUnitAddress} onHoldUnit={navigation?.holdUnit ?? null}
      asked={asked} onAsked={onAsked} />
  );
}
