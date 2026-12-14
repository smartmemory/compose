/**
 * FirstScreen.jsx — COMP-EFFORTS-UNFOLD-1: the three-tab first screen (Briefing, Map, Storylines), reached with `?view=first`.
 * The tab: a `?tab=` link wins once, else the remembered choice (`compose:firstTab`, COMP-TABS-ROOMS-1), else Briefing. This file only arranges the
 * shared pieces: the feed, the change marks and the day-chart jump go to them through EffortsContext.
 */
import { useEffect, useMemo, useState } from 'react';
import { FIRST_TAB_EVENT, FIRST_TAB_STORAGE } from '../../../lib/view-keys.js';
import { readLastVisit } from '../cockpit/what/whatRules.js';
import BriefingTab from './briefing/BriefingTab.jsx';
import MapTab from './map/MapTab.jsx';
import { EffortsContext } from './shared/EffortsContext.js';
import { FIRST_CSS } from './shared/firstCss.js';
import StorylinesTab from './storylines/StorylinesTab.jsx';
import { useEfforts } from './useEfforts.js';

export const FIRST_TABS = [
  { key: 'briefing', label: 'Briefing', Tab: BriefingTab },
  { key: 'map', label: 'Map', Tab: MapTab },
  { key: 'storylines', label: 'Storylines', Tab: StorylinesTab },
];

export function tabFromSearch(search) {
  const t = new URLSearchParams(search || '').get('tab');
  return FIRST_TABS.some((x) => x.key === t) ? t : 'briefing';
}

/** The tab to open: a `?tab=` link wins once (it is not stored), else the remembered tab, else Briefing. */
export function initialTab(search, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const q = new URLSearchParams(search || '').get('tab');
  if (FIRST_TABS.some((x) => x.key === q)) return q;
  let t = null;
  try { t = storage?.getItem(FIRST_TAB_STORAGE); } catch { console.warn('[first] WARNING the remembered tab could not be read: opening Briefing'); }
  return FIRST_TABS.some((x) => x.key === t) ? t : 'briefing';
}

function rememberTab(key) {
  try { localStorage.setItem(FIRST_TAB_STORAGE, key); } catch { console.warn('[first] WARNING the tab choice could not be saved: it will not be remembered'); }
}

export default function FirstScreen({ onOpenRoom = null, search = typeof window !== 'undefined' ? window.location.search : '', pollMs, since: sinceProp }) {
  const [tab, setTab] = useState(() => initialTab(search));
  const choose = (key) => { setTab(key); rememberTab(key); };
  useEffect(() => {
    const on = (e) => { const k = e.detail?.tab; if (FIRST_TABS.some((x) => x.key === k)) { setTab(k); rememberTab(k); } };
    window.addEventListener(FIRST_TAB_EVENT, on);
    return () => window.removeEventListener(FIRST_TAB_EVENT, on);
  }, []);
  const since = useMemo(() => {
    if (sinceProp !== undefined) return sinceProp;
    const t = readLastVisit();
    return t ? new Date(t).toISOString() : null;
  }, [sinceProp]);
  const { data, error, loading, changed, version } = useEfforts({ since, pollMs });
  const ctx = useMemo(() => ({ changed, version, openRoom: onOpenRoom }), [changed, version, onOpenRoom]);
  const Active = FIRST_TABS.find((x) => x.key === tab).Tab;
  const missing = Object.entries(data?.sources ?? {}).filter(([, v]) => v && v.ok === false);
  return (
    <EffortsContext.Provider value={ctx}>
      <style>{FIRST_CSS}</style>
      <div className="flex h-full min-h-0 flex-col" data-testid="first-screen">
        <div role="tablist" aria-label="Overview" className="flex shrink-0 gap-4 border-b border-border px-4 pt-2">
          {FIRST_TABS.map((x) => (
            <button key={x.key} role="tab" type="button" aria-selected={tab === x.key} onClick={() => choose(x.key)}
              className={'pb-1 text-[13px] ' + (tab === x.key ? 'border-b-2 border-foreground text-foreground' : 'text-muted-foreground hover:text-foreground')}>{x.label}</button>
          ))}
        </div>
        <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {loading && !data && <p className="text-[13px] text-muted-foreground">Reading what is being worked on…</p>}
          {error && <p role="alert" className="mb-2 text-[12px] text-amber-600">{data ? 'The last refresh failed (' + error + '): showing the previous reading.' : 'What is being worked on could not be read: ' + error + '.'}</p>}
          {data && <Active data={data} since={since} />}
          {missing.length > 0 && <p className="mt-3 text-[11px] text-muted-foreground">Not read: {missing.map(([k, v]) => k + ' (' + (v.why ?? 'no reason given') + ')').join('; ')}.</p>}
        </div>
      </div>
    </EffortsContext.Provider>
  );
}
