/**
 * FeaturePanel.jsx — one roadmap feature, read inside Compose, beside the Map (COMP-USABILITY-S5-FEATURE-PANEL).
 *
 * Opens from a feature's id or title on the Map (address `node=feature:<id>`), in the same slot as the unit record panel.
 * Shows the feature's title, status and block; its roadmap entry's own text (read on the server from the configured
 * roadmap by the feature id, GET /api/roadmap/map/entry; capped, "entry continues in ROADMAP.md from line N"); its units
 * with their state, from the same Map route the rows use (GET /api/roadmap/map?feature=), each opening the unit record
 * panel in its place; its plan file (`docs/features/<id>/plan.md`) opened in place through the same read; the wave its
 * units are in; and its drift. Secondary row: "copy path", "open on Mac" (the old way out, unchanged).
 * Read-only: no edit, status, kill or delete control, and nothing here writes.
 */
import { markdownToPlain } from '@/lib/markdownPlain.js';
import { wsFetch } from '@/lib/wsFetch.js';
import React, { useEffect, useState } from 'react';
import { usePanelDismiss } from '../cockpit/useDismissable.js';
import EntityLink from '@/components/shared/EntityLink.jsx';
import { FLAG_SHORT } from '@/lib/roadmapMapClient.js';
import { InitiativeLinks } from './InitiativeLinks.jsx';
import { FOCUS } from '@/components/cockpit/ops/looks/lookUi.jsx';
import { statusWord } from '@/lib/statusWord.js';
import { lostWords } from '@/lib/sourceWords.js';

export const ENTRY_ROUTE = '/api/roadmap/map/entry';
const UNITS_LIMIT = 200;
const BTN = `rounded-md border px-2 py-0.5 text-xs hover:bg-muted ${FOCUS}`;
const LINK = `text-left text-sky-400 hover:underline rounded ${FOCUS}`;

// 1. Reads -------------------------------------------------------------------------------------------------------------------
async function getJson(url,cut) {
  const res = await wsFetch(url + (cut ? '&cut='+encodeURIComponent(cut) : ''));
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body };
}

/** The feature's entry, plan line, waves and drift: `{body}` or `{gone}` (not on the roadmap) or `{error}`. */
export async function fetchFeatureEntry(id,cut) {
  const r = await getJson(`${ENTRY_ROUTE}?id=${encodeURIComponent(id)}`,cut);
  if (r.ok) return { body: r.body };
  if (r.status === 404 && r.body.not_on_roadmap) return { gone: true };
  return { error: r.body.error || `entry read ${r.status}` };
}

/** The feature's tasks from the Map route (one page of up to UNITS_LIMIT). */
export async function fetchFeatureUnits(id,cut) {
  const r = await getJson(`/api/roadmap/map?feature=${encodeURIComponent(id)}&limit=${UNITS_LIMIT}`,cut);
  if (!r.ok) throw new Error(r.body.error || `units read ${r.status}`);
  if (r.body.scope?.taskEvidenceUnavailable) return { children: [], total: null, unavailable: true };
  return { children: r.body.children ?? [], total: r.body.total ?? (r.body.children ?? []).length };
}

/** The feature's plan text: `{plan}` or throws. */
export async function fetchFeaturePlan(id,cut) {
  const r = await getJson(`${ENTRY_ROUTE}?id=${encodeURIComponent(id)}&part=plan`,cut);
  if (!r.ok) throw new Error(r.body.error || `plan read ${r.status}`);
  return r.body.plan;
}

const statusText = (s) => (s ? statusWord(s).toLowerCase() : 'no status');
const fileName = (p) => String(p ?? '').replace(/:\d+$/, '').split('/').pop() || 'the roadmap';

// 2. Parts -------------------------------------------------------------------------------------------------------------------
function Section({ label, children, testId }) {
  return (
    <section className="space-y-1" data-testid={testId}>
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      {children}
    </section>
  );
}

function EntryText({ body }) {
  if (!body.entry) {
    return <div className="text-amber-400" data-testid="feature-entry-missing">{body.entry_missing ?? 'no roadmap entry text'}</div>;
  }
  const e = body.entry;
  return (
    <>
      <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-snug max-h-[40vh] overflow-auto rounded border border-border/60 p-2 select-text"
        data-testid="feature-entry-text">{e.text}</pre>
      {e.truncated && (
        <div className="text-[11px] text-muted-foreground" data-testid="feature-entry-continues">
          entry continues in {fileName(e.source ?? body.source)} from line {e.continues_from}
        </div>
      )}
    </>
  );
}

function UnitsList({ units, onUnit }) {
  if (units.error) return <div className="text-rose-400" data-testid="feature-units-error">{lostWords('The list of units', units.error)}</div>;
  if (!units.body) return <div className="text-muted-foreground">loading units…</div>;
  if (units.body.unavailable) return <div role="status">Task evidence is unavailable in this checkout.</div>;
  const rows = units.body.children;
  if (!rows.length) return <div className="text-muted-foreground" data-testid="feature-no-units">no units yet</div>;
  return (
    <ul className="space-y-0.5" data-testid="feature-units">
      {rows.map((t) => (
        <li key={t.id} className="flex items-start gap-2 min-w-0">
          <button type="button" className={`${LINK} font-mono text-[11px] shrink-0`} data-feature-unit={t.id}
            title={`show the record of ${t.id} in this panel's place`} onClick={() => onUnit?.(t)}>{t.id}</button>
          <span className="text-[11px] text-muted-foreground truncate" data-unit-state="">{t.verdict ?? statusText(t.status)}</span>
        </li>
      ))}
      {units.body.total > rows.length && <li className="text-[11px] text-muted-foreground">{rows.length} of {units.body.total} shown</li>}
    </ul>
  );
}

function PlanLine({ id, plan, cut }) {
  const [state, setState] = useState(null); // null | {loading} | {plan} | {error}
  useEffect(() => { setState(null); }, [id,cut]);
  if (!plan?.exists) return <div className="text-muted-foreground" data-testid="feature-no-plan">{plan?.why ?? 'no plan file'}</div>;
  const show = () => {
    if (state?.plan) { setState(null); return; }
    setState({ loading: true });
    fetchFeaturePlan(id,cut).then((p) => setState({ plan: p }), (e) => setState({ error: String(e.message ?? e) }));
  };
  return (
    <div className="space-y-1">
      <button type="button" className={`${LINK} font-mono text-[11px]`} data-testid="feature-plan-open" aria-expanded={Boolean(state?.plan)} onClick={show}>
        {plan.name}
      </button>
      {state?.loading && <div className="text-muted-foreground">loading plan…</div>}
      {state?.error && <div className="text-rose-400" data-testid="feature-plan-error">{lostWords('The plan', state.error)}</div>}
      {state?.plan && (
        <>
          <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-snug max-h-[40vh] overflow-auto rounded border border-border/60 p-2 select-text"
            data-testid="feature-plan-text">{state.plan.text}</pre>
          {state.plan.truncated && <div className="text-[11px] text-muted-foreground">plan continues in {plan.name} from line {state.plan.continues_from}</div>}
        </>
      )}
    </div>
  );
}

function WaveLine({ waves }) {
  if (!waves?.length) return <div className="text-muted-foreground" data-testid="feature-no-wave">no wave</div>;
  return (
    <ul data-testid="feature-waves">
      {waves.map((w) => (
        <li key={`${w.wave}:${w.unit}`} className="text-[11px]"><span className="font-mono">{w.wave}</span>
          {w.step ? <> step <span className="font-mono">{w.step}</span></> : null} <span className="text-muted-foreground">({w.unit})</span></li>
      ))}
    </ul>
  );
}

function DriftLine({ flags }) {
  if (!flags?.length) return <div className="text-muted-foreground" data-testid="feature-no-drift">no drift</div>;
  return (
    <div className="flex flex-wrap gap-1" data-testid="feature-drift">
      {flags.map((f) => <span key={f} title={f} className="rounded bg-amber-500/10 px-1 text-[10px] text-amber-300" data-drift={f}>{FLAG_SHORT[f] ?? f}</span>)}
    </div>
  );
}

// 3. The panel ---------------------------------------------------------------------------------------------------------------
/**
 * `id` the feature; `node` its Map row when the click came from one (title and status show before the read returns);
 * `onUnit(task)` opens a unit's record in this panel's place; `onClose` the ✕ and Escape.
 */
export default function FeaturePanel({ id, cut, node = null, onUnit = null, onClose = null, className = '' }) {
  const [entry, setEntry] = useState({ loading: true });
  const [units, setUnits] = useState({});
  useEffect(() => {
    let live = true;
    setEntry({ loading: true });
    setUnits({});
    fetchFeatureEntry(id,cut).then((r) => live && setEntry(r), (e) => live && setEntry({ error: String(e.message ?? e) }));
    fetchFeatureUnits(id,cut).then((b) => live && setUnits({ body: b }), (e) => live && setUnits({ error: String(e.message ?? e) }));
    return () => { live = false; };
  }, [id,cut]);
  const body = entry.body;
  const panel = usePanelDismiss(Boolean(onClose), onClose, { subject: id });
  const title = body?.title ?? node?.title ?? null;
  const status = body?.status ?? node?.status ?? null;
  const note = body?.statusNote ?? node?.statusNote ?? null;
  const copy = () => { try { navigator.clipboard?.writeText(body?.source ?? ''); } catch { /* refused clipboard: the path text is selectable */ } };
  const onKey = (e) => { if (onClose && e.key === 'Escape') { e.stopPropagation(); onClose(); } };
  return (
    <aside ref={panel} role="complementary" aria-label={`Feature ${id}`} data-testid="feature-panel" data-feature={id} onKeyDown={onKey}
      className={`flex flex-col min-h-0 text-xs bg-popover text-popover-foreground ${className}`}>
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border">
        <span className="font-mono font-semibold text-sm truncate" data-testid="feature-panel-id">{id}</span>
        {onClose && <button type="button" aria-label="Close feature" onClick={onClose} className={`text-muted-foreground px-1 rounded ${FOCUS}`}>✕</button>}
      </div>
      <div className="flex-1 min-h-0 overflow-auto p-3 space-y-3">
        {entry.gone ? (
          <div className="text-amber-400" data-testid="feature-not-on-roadmap">{id}: not on the roadmap</div>
        ) : (
          <>
            <div className="space-y-0.5">
              {title && <div className="text-sm font-medium break-words" data-testid="feature-title">{markdownToPlain(title) || title}</div>}
              <div className="flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
                <span data-testid="feature-status">{statusText(status)}</span>
                {body?.block && <span data-testid="feature-block">block {body.block.id}{body.block.title && body.block.title !== body.block.id ? ` ${body.block.title}` : ''}</span>}
              </div>
            </div>
            {note && <div className="text-amber-400" data-testid="feature-status-note">{note}</div>}
            <InitiativeLinks id={id} />
            {entry.loading && <div className="text-muted-foreground">loading the roadmap entry…</div>}
            {entry.error && <div className="text-rose-400" data-testid="feature-entry-error">{lostWords('The roadmap entry', entry.error)}</div>}
            {body && (
              <Section label="Roadmap entry" testId="feature-entry">
                {body.source && <div className="font-mono text-[10px] text-muted-foreground select-text" data-testid="feature-source">{body.source}</div>}
                <EntryText body={body} />
              </Section>
            )}
            <Section label="Units" testId="feature-units-section"><UnitsList units={units} onUnit={onUnit} /></Section>
            {body && (
              <>
                <Section label="Plan" testId="feature-plan"><PlanLine id={id} plan={body.plan} cut={cut} /></Section>
                <Section label="Wave" testId="feature-wave">{body.scope?.taskEvidenceUnavailable ? 'Unavailable' : <WaveLine waves={body.waves} />}</Section>
                <Section label="Drift" testId="feature-drift-section">{body.scope?.taskEvidenceUnavailable ? 'Unavailable' : <DriftLine flags={body.flags} />}</Section>
              </>
            )}
          </>
        )}
      </div>
      {body?.source && (
        <div className="flex flex-wrap gap-2 items-center px-3 py-2 border-t border-border" data-testid="feature-secondary">
          <button type="button" className={BTN} data-testid="feature-copy-path" onClick={copy} title={`copy ${body.source}`}>copy path</button>
          {body.source_path
            ? <EntityLink kind="localfile" id={body.source_path} label="open on Mac" className="text-[11px]" title={`opens ${body.source_path} on the Mac, outside Compose`} />
            : <span className="text-[11px] text-muted-foreground" data-no-local="">no local file</span>}
        </div>
      )}
    </aside>
  );
}
