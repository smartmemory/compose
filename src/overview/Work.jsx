import ExpandVisual from '../components/ExpandVisual.jsx';
import React from 'react';
import { ArrowRight, ChevronRight, CircleCheck, CirclePause, Search } from 'lucide-react';
import { count, matches, stamp, statuses } from './model.js';
import { State } from './Paths.jsx';
import { AreaFilter, EffortLinks, StepLinks } from './Links.jsx';
import { FOCUS_ORDER_NOTE, rank, areaName, byArea, focusEfforts, inArea, stepCounts, withoutAnswerable } from './links.js';
import SourceCite from '../components/first/shared/SourceCite.jsx';
import EntityLink from '../components/shared/EntityLink.jsx';
import { EffortHistory, StepDayLink } from './History.jsx';
import { AlertCount, heldSteps } from './Alerts.jsx';
import { TaskExecution } from './TaskExecution.jsx';
import { TaskQuestions } from './TaskDecision.jsx';
import { DraftButton } from './PlanNext.jsx';
import { approvalsCount } from './Approvals.jsx';
import { followUpCount, otherCount, hasSeparateWork, unreadWords } from '../components/cockpit/notify/notifyLogic.js';
import useKeptFilter from '../lib/useKeptFilter.js';

/** "No decisions waiting" is said only when every place they are recorded was read. */
export function decisionsText({ decisions, asksUnread, asksAbsent }, approvals = { rows: [], unread: [] }) {
  const n = decisions?.length;
  const open = approvals?.rows.length ?? 0;
  const elsewhere = approvals?.other?.length ?? 0;
  const reviews = approvals?.followUps?.length ?? 0;
  const unread = approvals ? unreadWords([...approvals.unread, ...approvals.followUpsUnread ?? []]) : 'still reading approvals';
  // A08-F4: open approvals and reviews are said here too, and one that could not be read is named.
  const more = [open ? approvalsCount(open) : '', reviews ? followUpCount(reviews) : '', elsewhere ? otherCount(elsewhere) : '', unread].filter(Boolean);
  const say = (first) => [first, ...more].join(', ');
  if (n == null) return say('Decisions could not be read');
  if (asksUnread) return say(n + ' awaiting your decision, others could not be read');
  if (n) return say(n + ' awaiting your decision');
  if (open || reviews || elsewhere) return more.join(', ');
  return say(asksAbsent ? 'No decisions recorded yet' : unread ? 'No questions waiting' : 'No decisions waiting');
}

// COMP-OVERVIEW-1 (plan section 4): decisions, open alerts, held efforts and held steps are four separate numbers.
export function Attention({ data, filter, go, alerts = null, approvals }) {
  const n = data.decisions?.length;
  const clear = n === 0 && !data.asksAbsent && (approvals === undefined || (approvals && !approvals.rows.length && !approvals.unread.length && !hasSeparateWork(approvals)));
  const held = count(data.efforts, 'held');
  const steps = heldSteps(data.efforts);
  return (
    <div className="attention">
      <button onClick={() => go('review')}>
        <CircleCheck size={18} className={clear ? 'done' : 'next'} />
        {decisionsText(data, approvals)}
        <ChevronRight />
      </button>
      <button onClick={() => filter('held')}>
        <CirclePause className="held" />
        {data.effortsUnread && !held ? 'Held efforts unknown' : held + ' held ' + (held === 1 ? 'effort' : 'efforts')}
        <ChevronRight />
      </button>
      <AlertCount alerts={alerts} />
      <span className="number" data-testid="overview-held-steps">
        {data.effortsUnread && !steps ? 'Held steps unknown' : steps + ' held ' + (steps === 1 ? 'step' : 'steps')}
      </span>
    </div>
  );
}

const states = ['done', 'moving', 'next', 'held', 'you', 'wait', 'unknown'];
export function Efforts({ data, compact = false, open, filter, state, area = '', pick }) {
  const [query, search] = useKeptFilter(['overview', 'efforts']);
  const listed = withoutAnswerable(data.efforts, data.asks);
  const unread = data.effortsUnread && !listed.length; // nothing to list because it could not be read, which is not "none"
  const scoped = inArea(listed, area);
  const results = compact ? scoped : scoped.filter((e) => (state === 'all' || e.state === state) && matches(query, e.name, e.id));
  const where = area ? areaName(data.areas, area) ?? area : null;
  const groups = byArea(results, data.areas).filter((g) => !area || g.id === area);
  return (
    <section data-visual="panel" className="efforts">
      <div className="sectionHead">
        <h2>
          {compact ? 'Work in focus' : 'All work'}
          {where ? ' · ' + where : ''}{' '}
          <span className="number">
            {unread ? 'unknown' : (compact ? Math.min(5, results.length) + ' of ' : '') + results.length}
          </span>
        </h2>
        <ExpandVisual name="Work" />
        <AreaFilter {...{ data, area, pick }} />
        {compact ? (
          <button className="ghost" onClick={() => filter('all')}>
            All work <ArrowRight />
          </button>
        ) : (
          <>
            <label className="field">
              <Search />
              <input
                value={query}
                onChange={(e) => search(e.target.value)}
                placeholder="Find an effort"
                aria-label="Find an effort"
              />
            </label>
            <select value={state} onChange={(e) => filter(e.target.value)} aria-label="Effort status">
              <option value="all">All states</option>
              {states
                .filter((s) => count(data.efforts, s))
                .map((s) => (
                  <option key={s} value={s}>
                    {statuses[s]}
                  </option>
                ))}
            </select>
          </>
        )}
      </div>
      <div className="legend">
        {states
          .filter((k) => results.some((e) => count(e.pieces, k)))
          .map((key) => (
            <span key={key}>
              <i className={key} />
              {statuses[key]}
            </span>
          ))}
      </div>
      {compact && (
        // fix r2 (Astra Q4): one short line; the long sorting explanation sits behind a labelled help disclosure
        <div className="muted focusOrder" data-testid="overview-focus-order">
          <span>{where ? 'Up to five efforts in ' + where + '.' : 'Up to five efforts across the workspace. Pick an area to narrow it.'}</span>{' '}
          <details className="sortHelp">
            <summary aria-label="How this list is sorted">How it is sorted</summary>
            <p>{FOCUS_ORDER_NOTE}</p>
          </details>
        </div>
      )}
      {compact &&
        (() => {
          const shown = focusEfforts(listed, area);
          const tw = twins(shown);
          return shown.map((e) => <EffortRow key={e.id} e={e} open={open} twin={tw.has(e.id)} />);
        })()}
      {!compact && area && pick && (
        <button className="ghost" onClick={() => pick('')}>
          Show all areas
        </button>
      )}
      {!compact &&
        groups.map((g) => (
          <div key={g.id ?? 'none'} className="areaGroup" data-testid={'overview-group-' + (g.id ?? 'none')}>
            <h3>
              {g.name} <span className="number">{data.effortsUnread && !g.efforts.length ? 'unknown' : g.efforts.length}</span>
            </h3>
            {g.unavailable && <p className="caution">Work map unavailable: work is not grouped by area.</p>}
            {!g.efforts.length && !unread && <p className="muted">{data.effortsUnread ? 'No work could be read for this area.' : 'No active work in this area.'}</p>}
            {(() => {
              const tw = twins(g.efforts);
              return g.efforts.map((e) => <EffortRow key={e.id} e={e} open={open} twin={tw.has(e.id)} />);
            })()}
          </div>
        ))}
      {!results.length && (
        <p>
          {unread ? 'Current efforts are unknown, their records could not be read.' : 'No matching efforts.'}{' '}
          <button
            className="ghost"
            onClick={() => {
              search('');
              filter('all');
            }}
          >
            Clear filters
          </button>
        </p>
      )}
    </section>
  );
}

/**
 * fix r2 (Astra Q4): efforts whose names read the same once cut to one line ("Codex-built backlog batch of core product
 * bugs (2…") are told apart: each such row shows its recorded id under the name. Ids of the twins in `list`.
 */
export const TWIN_PREFIX = 40;
export function twins(list) {
  const by = new Map();
  for (const e of list) {
    const k = String(e.name ?? '').slice(0, TWIN_PREFIX).toLowerCase();
    by.set(k, [...(by.get(k) ?? []), e.id]);
  }
  return new Set([...by.values()].filter((ids) => ids.length > 1).flat());
}

function EffortRow({ e, open, twin = false }) {
  const total = e.pieces.length;
  const c = stepCounts(e);
  const parts = [total + ' step' + (total === 1 ? '' : 's')];
  if (c.you) parts.push(c.you + ' need you');
  if (c.held) parts.push(c.held + ' held');
  if (c.wait) parts.push(c.wait + ' waiting');
  if (c.moving) parts.push(c.moving + ' in progress');
  const unknown = count(e.pieces, 'unknown');
  if (unknown) parts.push(unknown + ' unknown');
  const groups = states.map((k) => ({ k, n: count(e.pieces, k) })).filter((g) => g.n);
  const keys = groups.map((g) => g.n + ' ' + statuses[g.k].toLowerCase()).join(', ');
  return (
    <button className="effort" onClick={() => open(e)} title={e.name + ' · ' + keys} data-testid={'overview-effort-' + e.id}>
      <span className="effortTitle">
        <strong>{e.name}</strong>
        {twin && <small className="effortId" data-testid="overview-effort-id">{e.id.replace(/^(feature|unit|wave|release):/, '')}</small>}
        <small data-testid="overview-step-counts">{parts.join(' · ')}</small>
        {e.areaWhy && <small className="muted">Unassigned: {e.areaWhy}</small>}
      </span>
      <span className="progress">
        <span className="bar" role="img" aria-label={keys}>
          {groups.map(({ k, n }) => (
            <i className={k} key={k} style={{ flex: n }} />
          ))}
        </span>
        <small>
          {unknown === total && total ? 'Progress unknown' : c.done + ' of ' + total + ' done' + (unknown ? ', ' + unknown + ' unknown' : '')}
        </small>
      </span>
      <ChevronRight />
    </button>
  );
}

export function EffortDetail({ e, open, choose, data, onNavigate }) {
  const [query, search] = useKeptFilter(['overview', 'steps', e.id]);
  const [state, setState] = useKeptFilter(['overview', 'step status', e.id], 'all');
  const pieces = e.pieces
    .filter((p) => (state === 'all' || p.state === state) && matches(query, p.name, p.text, p.id, p.unit))
    .sort((a, b) => rank(a.state) - rank(b.state));
  const linked = data.edges.some((x) => x.kind !== 'owner' && e.pieces.some((p) => p.id === x.from));
  return (
    <>
      <h2>{e.name}</h2>
      <div className="pair">
        <State state={e.state} />
        {linked && (
          <button className="ghost" onClick={() => choose(e.id)}>
            See dependencies <ArrowRight />
          </button>
        )}
      </div>
      {/* COMP-OVERVIEW-1 (plan section 2): the effort's cited line, its source one hover away (the retired pages' evidence). */}
      {e.text && (
        <p className="ov-plain" data-testid="overview-effort-line">
          <SourceCite text={e.text} cites={e.cites} />
        </p>
      )}
      <div className="tools">
        <label className="field">
          <Search />
          <input
            value={query}
            aria-label="Find step"
            placeholder="Find step"
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <select aria-label="Step status" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="all">All steps ({e.pieces.length})</option>
          {states
            .filter((k) => count(e.pieces, k))
            .map((k) => (
              <option key={k} value={k}>
                {statuses[k]} ({count(e.pieces, k)})
              </option>
            ))}
        </select>
      </div>
      {pieces.map((p) => (
        <button className="itemLine" key={p.id} onClick={() => open(p, e)}>
          <State state={p.state} />
          <span>
            {p.name}
            <small>{p.decisionNote ?? p.text}</small>
          </span>
        </button>
      ))}
      {!pieces.length && <p>No matching steps.</p>}
      {e.areaWhy && <p className="muted">Unassigned: {e.areaWhy}</p>}
      <EffortLinks e={e} data={data} open={open} />
      <EffortHistory e={e} onNavigate={onNavigate} />
    </>
  );
}

export function Detail({ p, e, open, data, plan, toggle, scope, ...options }) {
  return (
    <>
      <State state={p.state} />
      <h2>{p.name}</h2>
      <TaskQuestions {...options} {...{ p, e, data }} />
      {p.reportedReady && <p className="caution">The workflow reports ready. Check the open decision before starting.</p>}
      {/* COMP-OVERVIEW-1: the step's line shows its source on hover, focus or click (the Briefing's own citation reader). */}
      <p className="ov-plain">
        <SourceCite text={p.text} cites={p.cites} />
      </p>
      <DraftButton {...{ p, data, scope, plan, toggle }} />
      <p className="muted">{e.name}</p>
      <StepLinks p={p} e={e} data={data} open={open} />
      <StepDayLink p={p} />
      {!data.workElsewhere && <TaskExecution task={p} effort={e} workspace={options.workspaceId} />}
      {p.recorded && <section aria-label="Last recorded attempt">
        <h3>Last recorded attempt</h3>
        <p>Attempt {p.recorded.number} · <time dateTime={p.recorded.at}>{stamp(p.recorded.at)}</time></p>
        <code>Step {p.recorded.step}</code>
        <code>Run {p.recorded.run}</code>
        <p className="ov-plain"><EntityLink kind="step" id={p.recorded.run + '#' + p.recorded.step} label="Open this step in Stratum" className="text-sm" /></p>
        {p.state === 'moving' && <p className="muted">Work is underway. This record may be from an earlier try.</p>}
      </section>}
      {/* A02-N3, N4: what the record of a finished step lacks is said, not left out. */}
      {!p.recorded && p.doneAt && <p className="muted">Finished · {stamp(p.doneAt)}</p>}
      {p.doneAt === null && <p className="muted">The finish time is not recorded.</p>}
      {p.gone && <p className="muted">The record folder of this step is missing, so its brief and report cannot be shown.</p>}
      <h3>Source references</h3>
      <code>{p.unit || p.id}</code>
      {p.cites.map((x) => (
        <code key={x}>{x}</code>
      ))}
    </>
  );
}
