/**
 * BlockPanel.jsx — one roadmap block beside the Map (COMP-USABILITY-S6-BLOCK-PANEL).
 *
 * Opens from a block's id or title on the Map (address `node=block:<id>`), in the same side slot as the feature panel and the
 * unit record panel (one panel at a time). Shows the block's features by status and its open count from the Map's own block
 * row (GET /api/roadmap/map), and today's units of the block from Day's look data (lookData.js `blockLook`, joined by the
 * roadmap link; the unit index and the roadmap records lookup Day already reads, no read of its own): moving today, held or
 * stuck (the reason in words and since when, from the recorded state start only, else "since: not recorded"), and waiting on
 * you. Each unit opens its record panel. Drift kinds are links that set the Map's drift filter; "Show on Day" opens Day with
 * `block=<id>`. Read-only: nothing here writes.
 */
import React, { useMemo } from 'react';
import { usePanelDismiss } from '../cockpit/useDismissable.js';
import { FLAG_SHORT, FLAG_KEYS, countWord } from '@/lib/roadmapMapClient.js';
import { FOCUS } from '@/components/cockpit/ops/looks/lookUi.jsx';
import { buildLookData, blockLook, dayKey, hhmm, fmtAge } from '@/components/cockpit/ops/lookData.js';
import { useUnitIndex } from '@/lib/useUnitIndex.js';
import { useRoadmapUnits } from '@/components/cockpit/ops/looks/useLookSources.js';
import { statusWord } from '@/lib/statusWord.js';
import { lostWords, whyWords } from '@/lib/sourceWords.js';
import { buildUrl } from '../../../lib/url-state.js';

const BTN = `rounded-md border px-2 py-0.5 text-xs hover:bg-muted ${FOCUS}`;
const LINK = `text-left text-sky-400 hover:underline rounded ${FOCUS}`;
const STATUS_ORDER = ['IN_PROGRESS', 'PARTIAL', 'BLOCKED', 'PLANNED', 'COMPLETE', 'PARKED', 'SUPERSEDED', 'KILLED'];
const statusText = (s) => (s ? statusWord(s).toLowerCase() : 'no status');
const MIN = 60_000;

// 1. Navigation ----------------------------------------------------------------------------------------------------------------
/**
 * Day filtered to block `id`: one address change (`?view=day&block=<id>`, every other parameter kept, `proj=` included), one
 * Back step to the Map. Returns false (and warns once) with no navigation.
 */
export function showBlockOnDay(id, openView) {
  if (typeof openView !== 'function' || !globalThis.history || !globalThis.location) {
    console.warn(`[roadmap-map] WARNING no navigation to Day: block ${id} cannot be shown there from here`);
    return false;
  }
  const loc = globalThis.location;
  globalThis.history.pushState(globalThis.history.state, '', `${loc.pathname}${buildUrl({ view: 'day', pane: null, ribbonHash: '', block: String(id), unit: null }, loc.search)}`);
  openView('day');
  return true;
}

// 2. Parts ---------------------------------------------------------------------------------------------------------------------
/** "since 2026-12-07 08:00 (2d 9h)" from a recorded start, or "since: not recorded" (never today's date). */
export function sinceText(since, now, offsetMin) {
  if (since == null) return 'since: not recorded';
  return `since ${dayKey(since, offsetMin)} ${hhmm(since, offsetMin)} (${fmtAge(Math.max(0, Math.round((now - since) / MIN)))})`;
}

function Section({ label, children, testId }) {
  return (
    <section className="space-y-1" data-testid={testId}>
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      {children}
    </section>
  );
}

function UnitRows({ rows, empty, onUnit, detail, testId }) {
  if (!rows.length) return <div className="text-muted-foreground" data-testid={`${testId}-empty`}>{empty}</div>;
  return (
    <ul className="space-y-1" data-testid={testId}>
      {rows.map((r) => (
        <li key={`${r.lane}:${r.id}`} className="min-w-0" data-block-unit={r.id}>
          <div className="flex items-start gap-2 min-w-0">
            <button type="button" className={`${LINK} font-mono text-[11px] shrink-0`} data-block-unit-open={r.id}
              title={`show the record of ${r.id}`} onClick={() => onUnit?.(r)}>{r.id}</button>
            <span className="text-[11px] truncate" title={r.name}>{r.name !== r.id ? r.name : ''}</span>
          </div>
          <div className="pl-1 text-[10px] text-muted-foreground" data-unit-detail="">{detail(r)}</div>
        </li>
      ))}
    </ul>
  );
}

function DriftLinks({ flags, onDrift }) {
  const kinds = FLAG_KEYS.filter((f) => flags?.[f]);
  if (!kinds.length) return <div className="text-muted-foreground" data-testid="block-no-drift">no drift</div>;
  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5" data-testid="block-drift">
      {kinds.map((f, i) => (
        <React.Fragment key={f}>
          {i > 0 && <span className="text-muted-foreground">|</span>}
          {onDrift
            ? <button type="button" className={`${LINK} text-[11px]`} data-block-drift={f} title={`filter the Map to ${FLAG_SHORT[f] ?? f}`}
                onClick={() => onDrift(f)}>{FLAG_SHORT[f] ?? f} {flags[f]}</button>
            : <span className="text-[11px]" data-block-drift={f}>{FLAG_SHORT[f] ?? f} {flags[f]}</span>}
        </React.Fragment>
      ))}
    </div>
  );
}

// 3. The panel -----------------------------------------------------------------------------------------------------------------
/**
 * The panel on plain props (tests drive this). `node` the block's Map row (null while the blocks load); `look` = `blockLook`;
 * `now`, `offsetMin` for the since text; `onUnit(row)` opens a unit's record; `onDrift(flag)` sets the Map's drift filter;
 * `onShowDay()` opens Day on the block; `onClose` the ✕ and Escape.
 */
export function BlockPanelView({ id, node = null, look, now, offsetMin, onUnit = null, onDrift = null, onShowDay = null, onClose = null, className = '' }) {
  const panel = usePanelDismiss(Boolean(onClose), onClose, { subject: id });
  const byStatus = Object.entries(node?.by_status ?? {}).sort((a, b) => STATUS_ORDER.indexOf(a[0]) - STATUS_ORDER.indexOf(b[0]));
  const onKey = (e) => { if (onClose && e.key === 'Escape') { e.stopPropagation(); onClose(); } };
  const lists = look?.status === 'ok';
  return (
    <aside ref={panel} role="complementary" aria-label={`Block ${id}`} data-testid="block-panel" data-block={id} onKeyDown={onKey}
      className={`flex flex-col min-h-0 text-xs bg-popover text-popover-foreground ${className}`}>
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border">
        <span className="font-mono font-semibold text-sm truncate" data-testid="block-panel-id">block {id}</span>
        {onClose && <button type="button" aria-label="Close block" onClick={onClose} className={`text-muted-foreground px-1 rounded ${FOCUS}`}>✕</button>}
      </div>
      <div className="flex-1 min-h-0 overflow-auto p-3 space-y-3">
        {!node ? <div className="text-muted-foreground">loading the block…</div> : (
          <>
            <div className="space-y-0.5">
              <div className="text-sm font-medium break-words" data-testid="block-title">{node.title}</div>
              <div className="flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
                <span data-testid="block-status">{statusText(node.status)}</span>
                <span data-testid="block-feature-count">{countWord(node.children ?? 0, 'features')}</span>
                <span data-testid="block-open">{node.taskEvidenceUnavailable ? 'Task evidence unavailable' : (node.open_tasks ?? 0) + ' open'}</span>
              </div>
            </div>
            <Section label="Features by status" testId="block-by-status">
              {byStatus.length
                ? <div className="flex flex-wrap gap-x-3 text-[11px]">{byStatus.map(([s, n]) => <span key={s} data-block-status={s}>{statusText(s)} {n}</span>)}</div>
                : <div className="text-muted-foreground">0 features</div>}
            </Section>
          </>
        )}
        {look?.status === 'loading' && <div className="text-muted-foreground" data-testid="block-look-loading">reading today's units…</div>}
        {look && look.status !== 'ok' && look.status !== 'loading' && (
          <div className="text-amber-400" data-testid="block-look-unknown">
            today's units cannot be placed in blocks: {look.status === 'unknown' ? (whyWords(look.error) || 'The roadmap could not be read.') : (look.error ?? 'nothing to join yet')}
          </div>
        )}
        {lists && (
          <>
            <Section label="Moving today" testId="block-moving-section">
              <UnitRows rows={look.moving} empty="nothing moving today" onUnit={onUnit} testId="block-moving"
                detail={(r) => `${r.reason}${r.since != null ? ` at ${hhmm(r.since, offsetMin)}` : ''}${r.feature ? ` · ${r.feature}` : ''}`} />
            </Section>
            <Section label="Held or stuck" testId="block-stuck-section">
              <UnitRows rows={look.stuck} empty="nothing held or stuck" onUnit={onUnit} testId="block-stuck"
                detail={(r) => `${r.reason} · ${sinceText(r.since, now, offsetMin)}`} />
            </Section>
            <Section label="Waiting on you" testId="block-waiting-section">
              <UnitRows rows={look.waiting} empty="nothing waiting on you here" onUnit={onUnit} testId="block-waiting"
                detail={(r) => `${r.reason} · ${sinceText(r.since, now, offsetMin)}`} />
            </Section>
          </>
        )}
        {node && <Section label="Drift" testId="block-drift-section">{node.taskEvidenceUnavailable ? 'Unavailable' : <DriftLinks flags={node.flags} onDrift={onDrift} />}</Section>}
      </div>
      <div className="flex flex-wrap gap-2 items-center px-3 py-2 border-t border-border" data-testid="block-secondary">
        {onShowDay
          ? <button type="button" className={BTN} data-testid="block-show-on-day" onClick={onShowDay} title={`open Day filtered to block ${id}`}>Show on Day</button>
          : <span className="text-[11px] text-muted-foreground">no navigation to Day here</span>}
        {lists && <span className="text-[11px] text-muted-foreground" data-testid="block-today-total">{look.total} on Day today</span>}
      </div>
    </aside>
  );
}

/** Wired to the unit index and the roadmap records lookup Day reads (the shared hooks), joined by `blockLook`. */
export default function BlockPanel({ id, ...rest }) {
  const source = useUnitIndex();
  const roadmap = useRoadmapUnits();
  const now = useMemo(() => Date.now(), [source?.data]); // eslint-disable-line react-hooks/exhaustive-deps -- one "now" per index read
  const roadmapIn = useMemo(() => ({ status: roadmap.status, units: roadmap.units, records: roadmap.records, error: roadmap.error }),
    [roadmap.status, roadmap.units, roadmap.records, roadmap.error]);
  const data = useMemo(() => (source?.data ? buildLookData(source.data, { roadmap: roadmapIn, now }) : null), [source?.data, roadmapIn, now]);
  const look = useMemo(() => {
    if (!data && source?.error) return { status: 'error-index', moving: [], stuck: [], waiting: [], total: 0, error: lostWords('The unit index', source.error) };
    return blockLook(data, id);
  }, [data, id, source?.error]);
  return <BlockPanelView id={id} look={look} now={now} offsetMin={data?.offsetMin ?? -new Date(now).getTimezoneOffset()} {...rest} />;
}
