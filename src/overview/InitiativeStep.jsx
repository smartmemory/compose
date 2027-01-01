/**
 * InitiativeStep.jsx (COMP-INITIATIVE-PATHS): one step in the Overview's drawer: why it can or cannot start, what it
 * unlocks, its cited prerequisites, its files and people, and where its record disagrees.
 *
 * 1. Facts from the reading
 * 2. Parts
 * 3. The drawer content
 */
import React from 'react';
import { localStamps, stamp } from './model.js';
import { StartState } from './InitiativeViews.jsx';
import { HOLD_WORDS, isEntry, JOB_WORDS, laterWords, pairsOf, timingWords, VERDICTS } from './initiativePick.js';

/** The drawer layer this content answers to (its heading too). */
export const INITIATIVE_STEP = 'Initiative step';

// ---- 1. Facts from the reading ----------------------------------------------------------------------------------------
const uniqueBy = (rows, id) => [...new Map(rows.map((r) => [id(r), r])).values()];

function linksOf(reading, code) {
  const edges = uniqueBy(reading.trees.flatMap((t) => t.edges), (x) => x.from + x.to + x.origin);
  return {
    before: edges.filter((x) => x.to === code),
    after: edges.filter((x) => x.from === code),
    blockers: reading.blockers.filter((b) => b.dependent === code),
    disputed: reading.disputed.filter((x) => x.from === code || x.to === code),
  };
}

const at = (iso) => (iso ? stamp(iso) : 'time unknown');
const statusOf = (reading, code) => (isEntry(reading, code) ? localStamps(reading.entries[code].state) : 'no record');

// ---- 2. Parts ---------------------------------------------------------------------------------------------------------
function Linked({ reading, code, origin, show }) {
  const name = isEntry(reading, code) ? reading.entries[code].title ?? code : code;
  return (
    <button className="itemLine" onClick={() => show(code)}>
      {name}
      <small>{[name !== code && code, statusOf(reading, code)].filter(Boolean).join(' · ')}</small>
      {origin && <small>Source: {origin}</small>}
    </button>
  );
}

function Why({ entry, current, held }) {
  const { answer, reasons } = entry.start;
  return (
    <section data-testid="initiative-step-why">
      <StartState entry={entry} current={current} />
      {answer === 'running' && <p>In progress.</p>}
      {entry.job && <p data-testid="initiative-step-job">{JOB_WORDS[entry.job.check]}: {entry.job.what} (job {entry.job.job}, started {at(entry.job.started)}).</p>}
      {(entry.holds ?? []).map((h) => <p key={h.from + h.text} data-testid="initiative-step-hold">{HOLD_WORDS[h.from]}: {h.text}</p>)}
      {entry.holdGap && <p data-testid="initiative-step-hold-gap">Hold status unavailable: {entry.holdGap}</p>}
      {answer === 'not_open' && <p>Not open: {entry.state}.</p>}
      {answer === 'candidate' && (
        <p>{held ? 'This is a held reading. Return to live to check whether this step can start.' : current ? 'Its recorded dependencies, files and people do not hold it. Free capacity is a separate answer on the page.' : 'This reading is out of date, so no start claim is made. Refresh first.'}</p>
      )}
      {reasons.length > 0 && (
        <ul className="reasons">
          {reasons.map((r) => (
            <li key={r.kind + r.text}>{r.text}{(r.source || r.at) && <small>{[r.source, r.at && at(r.at)].filter(Boolean).join(', ')}</small>}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Record({ entry }) {
  const { record, plan, local } = entry;
  return (
    <section data-testid="initiative-step-record">
      <h3>Record</h3>
      <p>{record ? 'Committed ' + (entry.status ?? 'with no status') : 'No record was found for this step.'}{entry.effective !== entry.status && record ? ', read as ' + entry.effective : ''}</p>
      {record && <code>{record.source}:{record.path} ({record.where}, {record.committedAt ? 'committed ' + at(record.committedAt) : 'edited ' + at(record.modifiedAt)})</code>}
      {local && (
        <p className="caution block" data-testid="initiative-step-local">
          A local edit that is not committed says {Object.entries(local.fields).map(([k, v]) => k + ' ' + (v ?? 'removed')).join(', ')} (edited {at(local.modifiedAt)}). The committed value is used.
        </p>
      )}
      {plan && <code>plan {plan.wave} step {plan.step}: {plan.state} ({plan.file}, {at(plan.modifiedAt)})</code>}
      {entry.stale && <p className="caution block">The plan has moved past this record. The plan step is used.</p>}
    </section>
  );
}

function Files({ reading, entry }) {
  const clashes = reading.together.clashes.filter((c) => c.a === entry.code || c.b === entry.code);
  const { files, why, source } = entry.scope;
  return (
    <section data-testid="initiative-step-files">
      <h3>Files</h3>
      {entry.overlaps.map((o) => <p className="caution block" key={o.code + o.path}>Shares {o.path} with running {o.code}.</p>)}
      {clashes.map((c) => <p key={c.a + c.b}>Shares {c.path} with {c.a === entry.code ? c.b : c.a} (overlapping work, no order implied).</p>)}
      {files ? <details><summary>{files.length} listed</summary>{files.map((f) => <code key={f}>{f}</code>)}</details> : <p>File scope unknown: {why}.</p>}
      {source && <small>Source: {source}</small>}
    </section>
  );
}

function People({ people }) {
  return (
    <section data-testid="initiative-step-people">
      <h3>People and decisions</h3>
      {!people.length && <p className="muted">None recorded.</p>}
      {people.map((p) => (
        <p key={p.kind + p.role + p.text}>
          <b>{p.role}:</b> {p.text}
          <small>{[p.blocks ? 'Holds the start' : p.later ? laterWords(p.later) : 'Does not hold the start', p.person && 'needs ' + p.person + (p.unavailable ? ' (unavailable)' : ''), p.evidence, p.observedAt && at(p.observedAt)].filter(Boolean).join(' · ')}</small>
        </p>
      ))}
    </section>
  );
}

/** Why this clear step may or may not run beside each other clear one. Dependencies and files are two answers. */
function Against({ reading, code, show }) {
  const pairs = pairsOf(reading, code);
  if (!pairs.length) return null;
  return (
    <section data-testid="initiative-step-against">
      <h3>Against other clear steps</h3>
      <details>
        <summary>{pairs.length} compared</summary>
        {pairs.map((p) => (
          <button className="itemLine" key={p.other} onClick={() => show(p.other)}>
            {p.other}
            <small>{VERDICTS[p.verdict]}. {p.why}</small>
            <small>Files: {p.files}. People and capacity are separate answers.</small>
          </button>
        ))}
      </details>
    </section>
  );
}

/** A blocker or a prerequisite that has no roadmap record. */
function NoRecord({ reading, code, show }) {
  const rows = reading.blockers.filter((b) => b.name === code);
  return (
    <div data-testid="initiative-step-blocker">
      <h2>{rows[0]?.what ?? code}</h2>
      {!rows.length && <p className="caution block">Named as a prerequisite, with no record of its own.</p>}
      {rows.map((b) => <p key={b.dependent}><b>{b.dependent}:</b> {timingWords(b)}. {b.holder && 'Held by ' + b.holder + '. '}{b.evidence && <small>Source: {b.evidence}</small>}</p>)}
      <Waiting links={linksOf(reading, code).after} {...{ reading, show }} />
    </div>
  );
}

const Waiting = ({ links, reading, show }) => links.map((x) => <Linked key={x.to + x.origin} reading={reading} code={x.to} origin={x.origin} show={show} />);

// ---- 3. The drawer content --------------------------------------------------------------------------------------------
/** `show` opens another step over this one, so the drawer's Back returns here. */
export function InitiativeStep({ code, initiatives, show }) {
  const reading = initiatives?.data;
  const next = (c) => show({ kind: INITIATIVE_STEP, code: c });
  if (!reading?.entries) return <p className="caution">The initiative reading is gone. Close this and refresh.</p>;
  if (!isEntry(reading, code)) return <NoRecord reading={reading} code={code} show={next} />;
  const entry = reading.entries[code];
  const links = linksOf(reading, code);
  return (
    <div data-testid="initiative-step">
      <h2>{entry.title ?? code}</h2>
      {entry.title && <code>{code}</code>}
      <Why entry={entry} current={initiatives.current} held={initiatives.held} />
      <h3>Prerequisites</h3>
      {!links.before.length && !links.blockers.length && <p className="muted">None recorded.</p>}
      {links.before.map((x) => <Linked key={x.from + x.origin} reading={reading} code={x.from} origin={x.origin} show={next} />)}
      {links.blockers.map((b) => <p key={b.name} data-testid={'initiative-timing-' + b.timing}>{b.what}<small>{timingWords(b)}{b.evidence ? ' · Source: ' + b.evidence : ''}</small></p>)}
      {links.disputed.map((x) => <p className="caution block" key={x.from + x.to}>Record and plan disagree on {x.from} before {x.to} ({x.origin}). It is not counted.</p>)}
      <h3>Unlocks</h3>
      {links.after.length ? <Waiting links={links.after} reading={reading} show={next} /> : <p className="muted">Nothing waits on it directly.</p>}
      <Files reading={reading} entry={entry} />
      <Against reading={reading} code={code} show={next} />
      <People people={entry.people} />
      <Record entry={entry} />
    </div>
  );
}
