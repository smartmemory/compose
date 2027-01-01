/**
 * PlanNext.jsx — COMP-OVERVIEW-1 (plan section 4): the Plan page's draft, scoped (readiness.js). It names its scope,
 * asks for one when nothing is chosen, offers only ready steps with their recorded prerequisites done, explains the
 * rest, and keeps each scope's draft apart (the Overview holds one draft per scope key). The draft stays in this tab:
 * nothing is written or dispatched.
 */
import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { AreaFilter } from './Links.jsx';
import { outsideLine, readiness } from './readiness.js';

const STATE_WORDS = { done: 'done', moving: 'in progress', you: 'needs you', wait: 'waiting' };

/** The scope picker: any effort in the reading; '' leaves the chosen area (or nothing) as the scope. */
function ScopePicker({ data, focus, area, choose, pick }) {
  const areaName = area ? data.areas?.find((a) => a.id === area)?.name : null;
  return (
    <div className="plan-filters">
      <AreaFilter data={data} area={area} pick={(id) => { pick(id); choose(''); }} />
      <select aria-label="Plan within" data-testid="plan-scope-picker" value={focus || ''} onChange={(e) => choose(e.target.value)}>
        <option value="">{areaName ? 'The whole area: ' + areaName : 'Choose an effort…'}</option>
        {data.efforts.map((e) => (
          <option key={e.id} value={e.id}>
            {e.name}
          </option>
        ))}
      </select>
    </div>
  );
}

export function PlanNext({ data, scope, plan, toggle, open, choose, focus, area, pick }) {
  if (!scope) {
    return (
      <section className="shortlist" data-testid="plan-next">
        <h2>Plan next</h2>
        <p data-testid="plan-scope-prompt">
          Choose what to plan first: one effort here, or an area. Ready steps are offered within that one scope, never
          across the whole workspace.
        </p>
        <ScopePicker {...{ data, focus, area, choose, pick }} />
      </section>
    );
  }
  const r = readiness(scope, data);
  // A drafted step can finish or start running: readiness then lists it nowhere, but it is still in the scope's reading.
  const named = (id) => r.offer.find((o) => o.p.id === id) ?? r.not.find((o) => o.p.id === id)
    ?? scope.efforts.flatMap((e) => e.pieces).filter((p) => p.id === id).map((p) => ({ p, why: STATE_WORDS[p.state] ?? 'state unknown' }))[0];
  return (
    <section className="shortlist" data-testid="plan-next" data-scope={scope.key}>
      <h2>
        Plan next · <span data-testid="plan-scope">{scope.name}</span>
      </h2>
      <ScopePicker {...{ data, focus, area, choose, pick }} />
      <p className="muted">
        Ready steps in this {scope.kind} whose recorded prerequisites are done. Put them in priority order. This draft
        stays in this tab and never schedules jobs.
      </p>
      {plan.map((id, i) => {
        const o = named(id);
        return (
          <div className="pair" key={id} data-testid="plan-draft-row">
            <span>
              {i + 1}. {o ? o.p.name : id}
              {!o && <small className="caution"> no longer in this scope's reading</small>}
              {o?.why && <small className="caution"> no longer offered: {o.why}</small>}
            </span>
            <button className="ghost" onClick={() => toggle(id)}>
              Remove
            </button>
          </div>
        );
      })}
      {r.offer
        .filter(({ p }) => !plan.includes(p.id))
        .map(({ p, e, outside }) => (
          <div key={e.id + p.id} className="pair" data-testid="plan-offer">
            <span>
              <button className="textButton" onClick={() => open(p, e)}>
                {p.name}
                <ArrowUpRight />
              </button>
              {outside.length > 0 && <small className="muted"> {outsideLine(outside)}</small>}
            </span>
            <button className="outline" onClick={() => toggle(p.id)}>
              Add to plan
            </button>
          </div>
        ))}
      {!r.offer.length && <p>No ready steps with their prerequisites done in {scope.name}.</p>}
      {r.not.length > 0 && (
        <details data-testid="plan-not-offered">
          <summary>
            {r.not.length} {r.not.length === 1 ? 'step' : 'steps'} not offered
          </summary>
          {r.not.map(({ p, e, why, outside }) => (
            <div className="pair" key={e.id + p.id} data-testid="plan-not-offered-row">
              <button className="textButton" onClick={() => open(p, e)}>
                {p.name}
              </button>
              <small>
                {why}
                {outside.length > 0 ? '. ' + outsideLine(outside) : ''}
              </small>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

/** The step drawer's draft button: shown only when this scope offers the step (or it is already in the draft). */
export function DraftButton({ p, data, scope, plan, toggle }) {
  if (!p.reportedReady && p.state !== 'next' && !plan.includes(p.id)) return null;
  const inDraft = plan.includes(p.id);
  const r = readiness(scope, data);
  const offered = r?.offer.some((o) => o.p.id === p.id);
  if (inDraft || offered) {
    return (
      <button className="outline" onClick={() => toggle(p.id)}>
        {inDraft ? 'Remove from draft' : 'Add to draft plan'}
      </button>
    );
  }
  const why = !scope
    ? 'choose an effort or an area in the planner first'
    : r.not.find((o) => o.p.id === p.id)?.why ?? 'it is outside ' + scope.name;
  return (
    <small className="muted" data-testid="draft-not-offered">
      Not offered for the draft: {why}.
    </small>
  );
}
