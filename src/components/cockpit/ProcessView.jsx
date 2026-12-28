import { useSuiteSearch } from '../../overview/destinations.js';
import { useRoomFocus } from './roomFocus.js';
import { TrendReading } from '../ribbon/dayReading.jsx';
import React, { useCallback, useRef, useState } from 'react';
import { useProcess } from '../../lib/processPoller.js';
import { useFleet } from '../../lib/fleetPoller.js';
import SourceNote from './SourceNote.jsx';
import { effectiveOrder, laneTarget, openProjectGraph, orderLanes, pickLane, setPickedLane, useFleetProjects } from '../../lib/fleetProjects.js';
import { OwnerQueueCard, FleetSkeleton } from './FleetPanels.jsx';
import { pageMarker } from './processLogic.js';
import { specFor, tileTone } from './process/processTones.js';
import ProcessHeader from './process/ProcessHeader.jsx';
import KpiTiles from './process/KpiTiles.jsx';
import RollupGrid from './process/RollupGrid.jsx';
import TimeSplitBars from './process/TimeSplitBars.jsx';
import DetailsDrawer from './process/DetailsDrawer.jsx';
import FlowDag from './process/FlowDag.jsx';
import LessonHistory from './process/LessonHistory.jsx';
import PlanChanges from './process/PlanChanges.jsx';
import ProductFeedback from './process/ProductFeedback.jsx';
import LaneLessons, { useLessonsPlace } from './process/LaneLessons.jsx';
import { isRemoteMode } from '../../lib/wsUrl.js';
import LaneComparison from './process/LaneComparison.jsx';
import HandoffComparison from './process/HandoffComparison.jsx';
import ModelComparisons, { ComparisonsEntry, useComparisonsPlace } from './process/ModelComparisons.jsx';
import { countFailedWords, lostWords, sourceWords } from '../../lib/sourceWords.js';

/**
 * ProcessView — the read-only Process tab (COMP-COCKPIT-13 U2, layout COMP-COCKPIT-13-POLISH): how unit work has
 * been flowing, per lane. Top to bottom: header (freshness badges, Publish), KPI tiles for the selected page
 * (P1-P5, verbatim from its `summary.json`), the heat-coded rollup grid (P8, cells verbatim from `process.json`,
 * expand to the verbatim table), then the P6 stamps time split beside P7 the owner queue (the Fleet card). Basis
 * notes, last 5 lands and the feed breakdown sit in a details drawer. Every figure comes from GET /api/process or
 * GET /api/fleet; nothing here computes a builder figure and no unknown is rendered as 0.
 * U5: the tiles carry a sparkline and delta from the recorded daily history (`sources.history`), and the Flow of
 * work DAG sits between the tiles and the comparison, as in the mockup.
 * COMP-COCKPIT-FLEET-PROJECTS-1: the Fleet left bar's PROJECTS list (`fleet.projects`, null = every lane) orders and
 * filters the comparison columns and the time-split rows; the selected lane is shared with that list.
 * COMP-COCKPIT-PROJECT-MODEL-1: the selected lane's heading carries its project chip (`fleet.laneIndex` from GET /api/process,
 * no extra read); a click opens that project's graph focused on the lane. No chip when projects.roots is unset.
 */

const NO_RECORDS = [];
const NOTE = 'text-[11px] text-muted-foreground';
const warn = { color: 'hsl(var(--warning))' };
const bad = { color: 'hsl(var(--destructive))' };
const PANEL_IDS = ['waiting_share', 'first_pass_clean', 'review_rounds', 'gate_minutes', 'standard'];

function Card({ id, title, children }) {
  return (
    <section className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-card p-3" data-testid={`process-${id}`}>
      <h3 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Unavailable({ id, title, reason }) {
  return (
    <Card id={id} title={title}>
      <div className={NOTE} style={warn} data-testid={`process-unavailable-${id}`}>{reason}</div>
    </Card>
  );
}

/** The selected page's verbatim "Measured pace" rollup cell, for the drawer; null when no such row. */
function paceCell(table, column) {
  const row = (table?.rows ?? []).find((r) => specFor(r.measure)?.id === 'pace');
  return row && column >= 0 ? (row.cells?.[column] ?? null) : null;
}

export default function ProcessView() {
  const { data, error, loading } = useProcess();
  const fleet = useFleet();
  const lanes = useFleetProjects();
  const [reading, setReading] = useState(null);
  useRoomFocus('process', focus => setReading(focus.day ?? null));
  const picked = lanes.picked;
  const [drawer, setDrawer] = useState({ open: false, focus: null });
  const openDrawer = useCallback((focus) => setDrawer({ open: true, focus }), []);
  const closeDrawer = useCallback(() => setDrawer((d) => ({ ...d, open: false })), []);
  const surface = useRef(null);
  const loop = new URLSearchParams(useSuiteSearch()).get('learnSection') === 'lessons';
  const lessons = useLessonsPlace(surface);
  const comparisons = useComparisonsPlace(surface);
  if (loading && !data) return <div className="p-4 text-xs text-muted-foreground" data-testid="process-loading">Loading process metrics…</div>;

  const builder = data?.sources?.builder;
  const stamps = data?.sources?.stamps;
  const bv = builder?.value ?? null;
  const pages = bv?.pages ?? {};
  const table = bv?.table ?? null;
  const names = table ? (table.projects ?? []).map((p) => p.name) : Object.keys(pages);
  const order = effectiveOrder(data?.fleet, lanes);
  const shown = orderLanes(names, order);
  const selected = reading ? (shown.includes(reading.lane) ? reading.lane : null) : pickLane(shown, picked);
  // A08 F11: only the work area filter hides a lane. One the rollup does not list (or no rollup at all) keeps its daily record.
  const readingLane = reading && (!order || order.includes(reading.lane)) ? reading.lane : null;
  const page = selected ? pages[selected] : null;
  const column = names.indexOf(selected);
  const label = page?.value?.label ?? (table?.projects ?? []).find((p) => p.name === selected)?.label ?? selected;
  const tones = Object.fromEntries(PANEL_IDS.map((k) => [k, tileTone(table, k, column)?.tone ?? null]));
  const history = (selected && data?.sources?.history?.value?.lanes?.[selected]) || NO_RECORDS;
  const hist = data?.sources?.history;
  const historyNotes = [
    hist?.error ? lostWords('The history of the figures', hist.error) : null,
    hist?.stale ? 'The history of the figures is an older copy.' : null,
    ...new Set((hist?.value?.warnings ?? []).map((w) => sourceWords(w, 'history'))),
  ].filter(Boolean);
  const chip = selected ? laneTarget(data?.fleet?.laneIndex, selected) : null;

  // The lessons and runs of a lane may not be read from a remote page (as LessonHistory): no way there, and a link shows Process.
  const lessonsAt = isRemoteMode() ? null : lessons.place;
  const comparing = !lessonsAt && !isRemoteMode() && comparisons.open;
  const labelOf = (lane) => pages[lane]?.value?.label ?? (table?.projects ?? []).find((p) => p.name === lane)?.label ?? lane;

  return (<>
    {lessonsAt && <LaneLessons key={lessonsAt.lane} place={lessonsAt} label={labelOf(lessonsAt.lane)} stamps={stamps} onBack={lessons.back} />}
    {comparing && <ModelComparisons onBack={comparisons.back} />}
    <div ref={surface} className={`process-surface ${lessonsAt || comparing ? 'hidden' : 'flex'} min-h-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden p-3`} data-testid="process-view">
      {loop && <section aria-label="Learning loop" className="grid gap-3">
        <h2 className="text-lg font-semibold">Learning loop</h2>
        {isRemoteMode() ? <p>Open Compose locally to read lesson history and linked runs.</p> : <>
          {shown.length > 0 && <div className="flex flex-wrap items-center gap-2">
            <label>Work area <select value={selected ?? ''} onChange={e => { setReading(null); setPickedLane(e.target.value); }}>
              {!selected && <option value="" disabled>Choose an area</option>}
              {shown.map(lane => <option key={lane} value={lane}>{labelOf(lane)}</option>)}
            </select></label>
            <button type="button" className="rounded-md border px-3 py-1" disabled={!selected}
              data-lessons="" onClick={() => lessons.go(selected, null)}>View lessons and runs</button>
          </div>}
          <LessonHistory />
        </>}
        <ProductFeedback />
      </section>}
      {!loop && <>
      <ProcessHeader data={data} error={error} builder={builder} stamps={stamps} />
      <TrendReading reading={reading} selected={readingLane} history={(readingLane && hist?.value?.lanes?.[readingLane]) || []} trends={!!selected} clear={() => setReading(null)} />
      {!isRemoteMode() && <PlanChanges records={reading ? (readingLane && hist?.value?.lanes?.[readingLane]) || NO_RECORDS : history} label={reading ? readingLane && labelOf(readingLane) : selected && label} readingDate={reading?.date ?? null} />}
      {!bv ? (
        <Unavailable id="builder" title="Rollup and per-page figures" reason={builder?.error || error ? lostWords('The status report', builder?.error ?? error) : 'There is no status report for this project.'} />
      ) : (<>
        {selected && (
          page?.value ? (
            <section className="flex flex-col gap-2" data-testid={`process-page-${selected}`}>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold">{label}</h3>
                {chip ? (
                  <button type="button" onClick={() => openProjectGraph(chip.project, chip.lane)} data-testid={`process-project-chip-${selected}`}
                    title={`Open the ${chip.label} graph, focused on ${selected}`}
                    className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent/40">{chip.label}</button>
                ) : null}
                <span className="font-mono text-[11px] text-muted-foreground">as of {page.asOf ?? 'unknown'}</span>
                {pageMarker(page) ? <span className="text-[11px]" style={page.failed ? bad : warn}>({pageMarker(page)})</span> : null}
                <span className={NOTE}>· pick another lane in the comparison below</span>
              </div>
              {page.failed ? <div className={NOTE} style={bad} data-testid="process-page-failed">The last update of these figures failed at {page.failed.time}. {countFailedWords(page.failed.reason)} The figures shown are from the last update that worked.</div> : null}
              {historyNotes.length ? <div className={NOTE} style={warn} data-testid="process-history-note">{historyNotes.join(' · ')}</div> : null}
              <KpiTiles name={selected} summary={page.value} tones={tones} onDetails={openDrawer} history={history}
                onLessons={isRemoteMode() ? undefined : (trend) => lessons.go(selected, trend)} />
              <FlowDag name={selected} label={label} summary={page.value} pace={paceCell(table, column)} />
            </section>
          ) : <Unavailable id={`page-${selected}`} title={selected} reason={page?.error ? lostWords('The figures of this lane', page.error) : 'There are no figures for this lane.'} />
        )}
        {table ? (
          <RollupGrid table={table} names={names} order={order ? shown : null} pages={pages} selected={selected} onSelect={lane => { setReading(null); setPickedLane(lane); }} onBasis={(ri) => openDrawer(`rollup-${ri}`)} />
        ) : (
          <Card id="rollup-missing" title="Rollup">
            <div className={NOTE} style={warn} data-testid="process-rollup-missing-text">
              {lostWords('The table of all lanes', bv.tableError)}
            </div>
          </Card>
        )}
      </>)}
      <LaneComparison stamps={stamps} order={order} selected={selected} stale={!!error}/>
      <HandoffComparison />
      {!isRemoteMode() && <ComparisonsEntry onOpen={comparisons.go} />}
      <LessonHistory />
      <ProductFeedback />
      <div className="process-bottom grid items-start gap-3">
        {!stamps || stamps.value == null
          ? <Unavailable id="p6" title="Time split" reason={stamps?.error ? lostWords('The list of work', stamps.error) : 'There is no list of work for this project.'} />
          : <TimeSplitBars stamps={stamps} order={order} stale={!!error} />}
        <div className="flex min-w-0 flex-col gap-2" data-testid="process-owner">
          {fleet.loading && !fleet.data ? <FleetSkeleton variant="desktop" count={1} /> : <OwnerQueueCard data={fleet.data} variant="desktop" />}
          <SourceNote source="Fleet" state={fleet} />
        </div>
      </div>
      </>}
      {!loop && bv ? (
        <DetailsDrawer open={drawer.open} focus={drawer.focus} onClose={closeDrawer} name={selected} label={label}
          summary={page?.value ?? null} pace={paceCell(table, column)} table={table} />
      ) : null}
    </div>
  </>);
}
