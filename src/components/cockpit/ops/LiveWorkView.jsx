/**
 * LiveWorkView.jsx — Fleet > Ops > Live work (COMP-PLAN-LOOK-1): the one live-work view. One data block (lookData.js, from
 * GET /api/units/index) drawn three ways, Flow | Skyline | Board, for one day or the week. Every block opens its issue
 * (the unit in the Cadence room, and its roadmap entry when one carries the id). The look is saved with the user's UI
 * settings (`ui.liveWork.look` in /api/settings). Read-only.
 *
 * Slice 2 (COMP-PLAN-PROJECT-FOCUS-1) fills the reserved Projects column. Step states (COMP-PLAN-STEP-STATE-1) arrive
 * through each item's `stepState`, `unknown` until then.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useUnitIndex, refreshUnitIndex } from '../../../lib/useUnitIndex.js';
import { useVisionStore } from '../../vision/useVisionStore.js';
import { useNavigation } from '../../../lib/navigation.jsx';
import { itemFeatureCode } from '../focusedFeature.js';
import { buildLookData, itemsFor, zoneCounts, savedLook, lookPatch, LOOKS, hhmm } from './lookData.js';
import { LookState, FOCUS } from './looks/lookUi.jsx';
import { LookPanel, LookTip } from './looks/LookDetail.jsx';
import FlowLook from './looks/FlowLook.jsx';
import SkylineLook from './looks/SkylineLook.jsx';
import BoardLook from './looks/BoardLook.jsx';

const NO_CODES = Object.freeze([]);
const LOOK_COMPONENT = { flow: FlowLook, sky: SkylineLook, board: BoardLook };

const prefersReducedMotion = () => {
  try { return !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};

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

function Header({ items, data }) {
  const z = zoneCounts(items);
  const unlinked = items.filter((i) => !i.linked).length;
  return (
    <div className="text-xs text-muted-foreground shrink-0" data-testid="look-head">
      <b className="text-foreground">{items.length}</b> items · <span className="text-red-500">stuck {z.stuck}</span> · moving {z.moving} · <span className="text-green-600">landed {z.landed}</span>
      {' · '}<span data-testid="look-unlinked-count">{unlinked} unlinked</span>
      {' · '}hover or focus a block for detail, Enter or click opens it{data?.stale ? ' · showing the last good read' : ''}
    </div>
  );
}

function Footnote({ data, source }) {
  if (!data) return null;
  const at = data.asOf ? hhmm(Date.parse(data.asOf), data.offsetMin) : 'unknown';
  return (
    <div className="text-[11px] text-muted-foreground shrink-0 truncate" data-testid="look-foot" title={data.warnings.join(' · ')}>
      From the lane stamp files, as of {at}. One block = one unit on one day (a stamp that day, or still open today).
      {data.warnings.length > 0 && <> Not read: {data.warnings.join(' · ')}.</>}
      {source?.error && source?.stale && <> Last read failed: {source.error}.</>}
    </div>
  );
}

// 2. Interaction state --------------------------------------------------------------------------------------------------

function useLook(settings, onSaveLook) {
  const [look, setLook] = useState(() => savedLook(settings));
  const picked = useRef(false);
  useEffect(() => { if (!picked.current) setLook(savedLook(settings)); }, [settings]);
  const choose = useCallback((k) => { picked.current = true; setLook(k); onSaveLook?.(k); }, [onSaveLook]);
  return [look, choose];
}

function useFade(look, reducedMotion) {
  const reduced = reducedMotion ?? prefersReducedMotion();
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

function useBlockUi() {
  const [panel, setPanel] = useState(null);
  const [tip, setTip] = useState(null);
  const back = useRef(null);
  const ui = useMemo(() => ({
    open: (item, el) => { back.current = el; setTip(null); setPanel(item); },
    hover: (item, el) => setTip({ item, rect: el.getBoundingClientRect() }),
    unhover: () => setTip(null),
  }), []);
  const close = useCallback(() => { setPanel(null); back.current?.focus?.(); }, []);
  return { ui, panel, tip, close };
}

// 3. The view -----------------------------------------------------------------------------------------------------------

/** The view on plain props (tests drive this). `source` is a sourceState (data = the unit index body). */
export function LiveWork({ source, roadmapCodes = NO_CODES, settings, onSaveLook, onRetry, onOpenUnit, onOpenRoadmap, now, reducedMotion }) {
  const data = useMemo(
    () => (source?.data ? { ...buildLookData(source.data, { roadmapCodes, now }), stale: !!source.stale } : null),
    [source?.data, source?.stale, roadmapCodes, now],
  );
  const [look, setLook] = useLook(settings, onSaveLook);
  const [day, setDay] = useState(null);
  const { reduced, shown } = useFade(look, reducedMotion);
  const { ui, panel, tip, close } = useBlockUi();
  const today = data?.days.at(-1)?.date;
  const current = day && (day === 'week' || data?.days.some((d) => d.date === day)) ? day : today;
  const items = itemsFor(data, current);
  const Look = LOOK_COMPONENT[look];
  const dayOptions = data ? [...data.days.map((d) => [d.date, d.label]), ['week', 'Week', `${data.days[0].date.slice(5)} to ${today.slice(5)}`]] : [];
  const dayName = current === 'week' ? 'this week' : (data?.days.find((d) => d.date === current)?.label ?? '');

  let body;
  if (!data && source?.error) body = <LookState kind="error" look={look} message={source.error} onRetry={onRetry} />;
  else if (!data) body = <LookState kind="loading" look={look} />;
  else if (!items.length) body = <LookState kind="empty" look={look} message={`Nothing touched on ${dayName === 'Today' ? 'today' : dayName}.`} />;
  else body = <Look data={data} day={current} items={items} ui={ui} />;

  return (
    <div className="h-full min-h-0 flex flex-col gap-1.5" data-testid="live-work" data-look={look} data-day={current ?? ''}>
      <div className="flex flex-wrap items-center gap-3 shrink-0">
        <Toggle value={look} options={LOOKS} onChange={setLook} label="Look" testPrefix="look-btn" />
        {data && <Toggle value={current} options={dayOptions} onChange={setDay} label="Day" testPrefix="look-day" />}
      </div>
      {data && <Header items={items} data={data} />}
      <div className="flex-1 min-h-0 flex gap-2">
        <aside data-testid="look-projects-slot" aria-label="Projects" className="w-[150px] shrink-0 rounded-md border border-dashed border-border p-2 text-[11px] text-muted-foreground">
          <div className="font-semibold text-foreground text-xs mb-1">Projects</div>
          project focus comes next
        </aside>
        <div className="relative flex-1 min-w-0 min-h-0">
          <div data-testid="look-stage" data-motion={reduced ? 'reduced' : 'fade'}
            className={`h-full min-h-0 transition-opacity duration-150 ease-out motion-reduce:transition-none ${shown ? 'opacity-100' : 'opacity-0'}`}>
            {body}
          </div>
          <LookPanel item={panel} offsetMin={data?.offsetMin ?? 0} onClose={close} onOpenUnit={onOpenUnit} onOpenRoadmap={onOpenRoadmap} />
        </div>
      </div>
      <Footnote data={data} source={source} />
      <LookTip tip={tip} offsetMin={data?.offsetMin ?? 0} />
    </div>
  );
}

/** Wired to the shared unit index, the roadmap items, the user's settings and navigation. */
export default function LiveWorkView() {
  const source = useUnitIndex();
  const items = useVisionStore((s) => s.items);
  const settings = useVisionStore((s) => s.settings);
  const updateSettings = useVisionStore((s) => s.updateSettings);
  const navigation = useNavigation();
  const roadmapCodes = useMemo(() => (items ?? []).map(itemFeatureCode).filter(Boolean), [items]);
  const onSaveLook = useCallback((look) => { Promise.resolve(updateSettings?.(lookPatch(look)))
    .catch((e) => console.warn(`[live-work] WARNING the look was not saved to settings: ${e?.message ?? e}`)); }, [updateSettings]);
  const openRoom = navigation?.openRoom;
  const onOpenUnit = useMemo(() => (openRoom ? ({ id, lane }) => openRoom('cadence', { kind: 'unit', id, lane }) : null), [openRoom]);
  const onOpenRoadmap = useCallback((featureCode) => {
    globalThis.dispatchEvent?.(new CustomEvent('compose:select-feature', { detail: { featureCode } }));
  }, []);
  return (
    <LiveWork source={source} roadmapCodes={roadmapCodes} settings={settings} onSaveLook={onSaveLook}
      onRetry={refreshUnitIndex} onOpenUnit={onOpenUnit} onOpenRoadmap={onOpenRoadmap} />
  );
}
