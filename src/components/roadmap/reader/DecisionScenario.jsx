// Try a decision: the recorded plan beside the same plan with one open decision assumed clear. The assumption lives in the page
// address. Nothing is answered, approved, saved or started here.
import React, { useMemo, useState } from 'react';
import { ArrowRight, X } from 'lucide-react';
import { NAMES, amount, lengthWords, sumWords } from './pathPair.js';
import { affectedBy, canSettle, decisionProject, holdsOf, readHeld, settle } from './decisionPaths.js';
import { ordering, isOpen } from './schedule.js';
import { useOpenDecisions } from './useOpenDecisions.js';
import { nameOf } from './PathPair.jsx';

const SHOWN = 4;
const place = ({ rows: [row, ...more] }) => nameOf(row) + (more.length ? ' and ' + amount(more.length, 'more item') : '');
const change = (before, after) => (after == null ? before : before + ' → ' + after);

function Holds({ title, holds, open }) {
  return (
    <div>
      <small className="rr-warn">{title}</small>
      {holds.map(({ row, text }) => (
        <button key={row.id + text} data-item={row.id} data-rm={'ds-hold-' + row.id} onClick={() => open(row.id)}>{nameOf(row)} · {text}</button>
      ))}
    </div>
  );
}

function Length({ title, measure, before, after }) {
  const [was, is] = [before, after].map((reading) => reading && (measure === 'sum' ? sumWords(reading.path.sum) : lengthWords(reading.path, measure)));
  const last = after ?? before;
  const why = (is ?? was).why;
  return (
    <p>
      <small>{title}</small>
      <strong>{change(was.text, is?.text)}</strong>
      {why && <small className="rr-warn">{why}</small>}
      {last.path[measure].tied && <small>Several longest paths of the same length</small>}
    </p>
  );
}

function Outcome({ row, before, after, open, uncertainty }) {
  const now = after ?? before;
  const count = (reading) => (reading.waiting.size ? reading.waiting.size + ' of ' + reading.path.ids.length + ' items' : 'none');
  return (
    <div className="rr-inset ds-target" role="group" aria-label={'Path to ' + nameOf(row)}>
      <button className="ds-name" data-item={row.id} data-rm={'ds-' + row.id} onClick={() => open(row.id)}>{nameOf(row)}</button>
      <small>{row.title}</small>
      <div className="ds-lengths">
        <Length title={NAMES.steps} measure="steps" {...{ before, after }} />
        <Length title={NAMES.effort} measure="effort" {...{ before, after }} />
        <Length title={NAMES.sum} measure="sum" {...{ before, after }} />
      </div>
      <p>
        {after
          ? before.waiting.size + ' of ' + before.path.ids.length + ' items wait → ' + (!after.waiting.size && uncertainty ? 'unknown' : count(after))
          : count(before) + (before.waiting.size === 1 ? ' waits' : ' wait') + ' for a decision or a hold'}
      </p>
      {after && uncertainty && <small className="rr-warn">{uncertainty}</small>}
      {after && !after.waiting.size && !uncertainty && <span className="rr-status" data-status="COMPLETE">Assumed clear</span>}
      {now.holds.length > 0 && <Holds title={after ? 'Still waits for' : 'Waits for'} holds={now.holds} open={open} />}
    </div>
  );
}

function Affected({ index, ids, after, open, uncertainty }) {
  const [all, setAll] = useState(false);
  const rows = ids.map((id) => index.byId.get(id));
  const says = (id) => (!after ? 'Waits for this decision' : after.has(id) ? 'Still waits for something else' : uncertainty(id) || 'Assumed clear');
  if (!rows.length) return <p>No other item waits for this decision.</p>;
  return (
    <section className="ds-affected" aria-label="Affected work">
      <h3>Work behind it <span>{rows.length}</span></h3>
      {rows.slice(0, all ? undefined : SHOWN * 2).map((row) => (
        <button key={row.id} data-item={row.id} data-rm={'ds-item-' + row.id} onClick={() => open(row.id)}>
          <span><b>{nameOf(row)}</b> {row.title}</span>
          <small>{says(row.id)}</small>
        </button>
      ))}
      {!all && rows.length > SHOWN * 2 && <button onClick={() => setAll(true)}>Show {rows.length - SHOWN * 2} more</button>}
    </section>
  );
}

// Everything behind a hold, over the whole plan: an affected item may be held by something outside the shown targets.
function heldAnywhere(index, holds) {
  const held = new Set(holds.keys());
  for (const id of held) for (const next of index.next.get(id) ?? []) if (isOpen(index.byId.get(next))) held.add(next);
  return held;
}

function Comparison({ index, route, go, open, decision, decisions, incomplete }) {
  const [all, setAll] = useState(false);
  const assumed = route.assumed === 'yes';
  const possible = useMemo(() => !incomplete && canSettle(index, decision, decisions), [index, decision, decisions, incomplete]);
  const settled = assumed && possible && route.settled === 'yes';
  const [row] = decision.rows;
  const affected = useMemo(() => affectedBy(index, decision.rows.map(({ id }) => id), route.target), [index, decision, route.target]);
  const shown = affected.targets.slice(0, all ? undefined : SHOWN);
  const count = shown.length;
  const { results, held, check } = useMemo(() => {
    const recorded = holdsOf(index, decisions);
    const what = assumed && { index: settled ? settle(index, row.id) : index, holds: holdsOf(index, decisions, decision.key) };
    return {
      held: what && heldAnywhere(what.index, what.holds),
      // Use the same ordering as Parallel paths. An estimate is optional, the prerequisite itself is not.
      check: new Set(what ? ordering(what.index).check.map(item => item.id) : []),
      results: affected.targets.slice(0, count).map((id) => ({
        row: index.byId.get(id),
        before: readHeld(index, id, recorded),
        after: what ? readHeld(what.index, id, what.holds) : null,
      })),
    };
  }, [index, decisions, decision, row, affected, count, assumed, settled]);
  const uncertainty = (id) => check.has(id) ? 'Check prerequisites' : incomplete ? 'Decision list incomplete' : '';
  return (
    <>
      <div className="rr-highlight">
        <b>{decision.text}</b>
        {decision.rows.map((item) => <small key={item.id}>{nameOf(item)} · {item.title}</small>)}
        <small>
          {assumed ? 'Assumed as decided on this page only. The decision itself stays open.' : 'Open. Below is the plan as it is recorded.'}
        </small>
      </div>
      <div className="rr-line">
        <button className="rr-primary" data-rm="ds-assume" aria-pressed={assumed}
          onClick={() => go(assumed ? { assumed: '', settled: '' } : { assumed: 'yes', settled: '' })}>
          {assumed ? 'Return to the recorded plan' : <>Assume it is decided <ArrowRight /></>}
        </button>
        {assumed && possible && (
          <label className="pp-check">
            <input type="checkbox" checked={settled} onChange={() => go({ settled: settled ? '' : 'yes' }, true)} />
            No work of its own is left in {nameOf(row)} after the decision
          </label>
        )}
      </div>
      <div className="ds-targets">
        {results.map((result) => <Outcome key={result.row.id} {...result} open={open} uncertainty={uncertainty(result.row.id)} />)}
      </div>
      {affected.targets.length > shown.length && (
        <button onClick={() => setAll(true)}>Show {amount(affected.targets.length - shown.length, 'more target')}</button>
      )}
      <Affected index={index} ids={affected.ids} after={held} open={open} uncertainty={uncertainty} />
      <small>
        {assumed && !settled && 'This preview removes one hold. It does not shorten the work or authorize a start. '}
        Effort leaves out waiting time. Seats, files and approvals are still checked before a start.
      </small>
    </>
  );
}

export function DecisionScenario({ workspace, data, index, route, go, open }) {
  const { list, unplaced, unclear, loading, unread } = useOpenDecisions({ workspace, index, project: decisionProject(data) });
  const decision = list.find((d) => d.key === route.decision);
  const missing = unread.join(' and ');
  return (
    <section className="rr-panel rr-pad pp ds" aria-label="If a decision were taken">
      <div className="rr-line rr-between">
        <h2>If a decision were taken</h2>
        <button onClick={() => go({ panel: '', decision: '', assumed: '', settled: '' })}><X />Close</button>
      </div>
      <label>
        Open decision
        <select data-rm="ds-choose" value={decision?.key ?? ''} onChange={(e) => go({ decision: e.target.value, assumed: '', settled: '' })}>
          <option value="">Choose a decision</option>
          {list.map((d) => <option key={d.key} value={d.key}>{place(d)} · {d.text}</option>)}
        </select>
      </label>
      {loading && <p role="status">Reading open decisions…</p>}
      {missing && (
        <p role="status" className="rr-warn">
          {missing[0].toUpperCase() + missing.slice(1)} could not be read, so the list may be incomplete.
        </p>
      )}
      {!loading && !missing && !unclear && !list.length && <p>No open decision is recorded on an open item of this plan.</p>}
      {unplaced > 0 && <small>{amount(unplaced, 'more open decision names', 'more open decisions name')} no open item of this plan.</small>}
      {unclear > 0 && (
        <p role="status" className="rr-warn">
          {amount(unclear, 'design review', 'design reviews')} could not be tied to one feature, so the list may be incomplete.
        </p>
      )}
      {decision ? (
        <Comparison key={decision.key} {...{ index, route, go, open, decision }} decisions={list} incomplete={loading || !!missing || unclear > 0} />
      ) : (
        route.decision && !loading && <p role="status">This decision is no longer open or could not be read. Nothing is assumed.</p>
      )}
    </section>
  );
}
