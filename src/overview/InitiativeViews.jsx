/**
 * InitiativeViews.jsx (COMP-INITIATIVE-PATHS): the open steps of the initiatives shown, as lanes, an ordered list or a graph.
 * All three carry the same steps and words; the graph adds no fact the list lacks.
 *
 * 1. Words for one step
 * 2. Lanes and list
 * 3. Graph
 * 4. Possible groups
 */
import React from 'react';
import { CheckCircle2, CircleDashed, CircleDot, CirclePause, CircleHelp, Clock3 } from 'lucide-react';
import { layout } from './model.js';
import { Diagram } from './Paths.jsx';
import { isEntry, lanesOf, onChains, plural, START_WORDS } from './initiativePick.js';

// ---- 1. Words for one step --------------------------------------------------------------------------------------------
const ICONS = { running: CircleDot, waiting: Clock3, blocked: CirclePause, not_confirmed: CircleHelp, candidate: CircleDashed, not_open: CheckCircle2 };
const TONES = { running: 'moving', waiting: 'wait', blocked: 'held', not_confirmed: 'held', candidate: 'next', not_open: 'done' };

/** A reading that is not current makes no start claim, so a ready step reads as not confirmed. */
const answerOf = (entry, current) => (entry.start.answer === 'candidate' && !current ? 'not_confirmed' : entry.start.answer);

function Answer({ answer, iconOnly = false }) {
  const Icon = ICONS[answer];
  return (
    <span className={'state ' + TONES[answer]}>
      <Icon size={15} aria-hidden="true" />
      {!iconOnly && START_WORDS[answer]}
    </span>
  );
}

export const StartState = ({ entry, current }) => <Answer answer={answerOf(entry, current)} />;

const firstAndMore = (codes) => codes[0] + (codes.length > 1 ? ' and ' + (codes.length - 1) + ' more' : '');
const SCOPE_GAPS = { no_brief: 'Unknown: no brief', no_list: 'Unknown: no usable file list', unqualified: 'Unknown: paths name no repository' };

export function stepWords(entry) {
  const holds = entry.people.filter((p) => p.blocks);
  return {
    dependencies: entry.waits.length ? 'Waits on ' + firstAndMore(entry.waits) : 'Clear',
    files: entry.overlaps.length
      ? 'Shared with running ' + firstAndMore([...new Set(entry.overlaps.map((o) => o.code))])
      : entry.scope.files ? plural(entry.scope.files.length, 'path') : SCOPE_GAPS[entry.scope.reason],
    people: holds.length ? firstAndMore(holds.map((p) => p.role)) : entry.people.length ? 'No start hold' : 'None recorded',
  };
}

// ---- 2. Lanes and list ------------------------------------------------------------------------------------------------
function Step({ entry, current, open, focused, chained }) {
  const words = stepWords(entry);
  const name = entry.title ?? entry.code;
  const spoken = [name, entry.title && entry.code, START_WORDS[answerOf(entry, current)], 'Dependencies: ' + words.dependencies,
    'Files: ' + words.files, 'People: ' + words.people, chained && 'On a longest chain', entry.stale && 'Record out of date'].filter(Boolean);
  return (
    <li>
      <button className={'stepRow' + (focused ? ' focused' : '')} aria-label={spoken.join('. ')} aria-current={focused ? 'true' : undefined}
        data-testid={'initiative-step-' + entry.code} data-focus={'step:' + entry.code} onClick={() => open(entry.code)}>
        <span className="stepName">
          <strong>{name}</strong>
          <small>{[entry.title && entry.code, chained && 'on a longest chain', entry.stale && 'record out of date'].filter(Boolean).join(' · ')}</small>
        </span>
        <StartState entry={entry} current={current} />
        <span data-label="Dependencies">{words.dependencies}</span>
        <span data-label="Files">{words.files}</span>
        <span data-label="People">{words.people}</span>
      </button>
    </li>
  );
}

const EMPTY_LANES = { running: 'Nothing is running here.', clear: 'No step is clear of dependencies.', waiting: 'Nothing is waiting.' };

/** `as`: 'lanes' aligns the four answers in columns, 'list' stacks them in one ordered list per group. */
export function StepGroups({ reading, shown, current, open, as }) {
  const { lanes, other } = lanesOf(reading, shown.trees, shown.target);
  const chain = onChains(shown.target);
  const rows = (steps) => (
    <ol>
      {steps.map((e) => <Step key={e.code} entry={e} {...{ current, open }} focused={shown.step === e.code} chained={chain.has(e.code)} />)}
    </ol>
  );
  return (
    <div className={'stepGroups ' + as} data-testid={'initiative-' + as}>
      <div className="stepHead" aria-hidden="true">
        <span>Step</span><span>Start</span><span>Dependencies</span><span>Files</span><span>People</span>
      </div>
      {lanes.filter((l) => l.steps.length || EMPTY_LANES[l.key]).map((l) => (
        <section key={l.key} data-testid={'initiative-lane-' + l.key}>
          <h3>{l.name} <span className="number">{l.steps.length}</span></h3>
          {l.steps.length ? rows(l.steps) : <p className="muted">{EMPTY_LANES[l.key]}</p>}
        </section>
      ))}
      {other.length > 0 && (
        <details open={other.some((e) => e.code === shown.step)} data-testid="initiative-other">
          <summary>{plural(other.length, 'open step')} outside {shown.target ? 'this target' : 'these initiatives'}</summary>
          {rows(other)}
        </details>
      )}
    </div>
  );
}

// ---- 3. Graph ---------------------------------------------------------------------------------------------------------
const NODE_STATES = { running: 'moving', waiting: 'wait', blocked: 'held', not_confirmed: 'held', candidate: 'next' };

const stepNode = (e, answer) => ({
  id: e.code, name: e.title ?? e.code, state: NODE_STATES[answer] ?? 'wait', answer, icon: <Answer answer={answer} iconOnly />,
  words: (e.title ? e.code + '. ' : '') + START_WORDS[answer],
});

/** The open steps, their recorded blockers and the recorded links between them, for model.js layout. */
export function graphOf(reading, shown, current = true) {
  const members = new Set(shown.trees.flatMap((t) => t.members));
  const steps = [...members].map((c) => reading.entries[c]).filter((e) => e && e.kind !== 'out');
  const blockers = reading.blockers.filter((b) => steps.some((e) => e.code === b.dependent));
  const missing = shown.trees.flatMap((t) => t.edges).map((x) => x.from).filter((c) => !isEntry(reading, c) || reading.entries[c].state === 'no record');
  const pseudo = [...new Set([...blockers.map((b) => b.name), ...missing])];
  const links = [...shown.trees.flatMap((t) => t.edges), ...blockers.map((b) => ({ from: b.name, to: b.dependent }))];
  return {
    pieces: [
      ...steps.map((e) => stepNode(e, answerOf(e, current))),
      ...pseudo.map((name) => ({ id: name, name, state: 'held', words: isEntry(reading, name) ? 'No record' : 'Blocker' })),
    ],
    edges: [...new Map(links.map((x) => [x.from + ' > ' + x.to, x])).values()],
    done: [...members].length - steps.length,
  };
}

function chainMarks(target) {
  if (!target || target.state !== 'open') return null;
  const links = target.chains.flatMap((chain) => chain.slice(1).map((to, i) => chain[i] + ' > ' + to));
  return { nodes: onChains(target), links: new Set(links) };
}

export function InitiativeGraph({ reading, shown, current, open }) {
  const { pieces, edges, done } = graphOf(reading, shown, current);
  const answers = [...new Set(pieces.map((p) => p.answer).filter(Boolean))];
  const graph = layout({ pieces }, edges);
  const marks = chainMarks(shown.target);
  return (
    <div data-testid="initiative-graph">
      {graph.levels.length > 0
        ? <Diagram graph={graph} open={(n) => open(n.id)} marks={marks} />
        : <p className="muted">No recorded links between the open steps.</p>}
      <p className="graphKey answers">{answers.map((a) => <Answer key={a} answer={a} />)}</p>
      <p className="muted graphKey">
        {marks && 'Highlighted: every longest chain to ' + shown.target.name + '. '}
        {done > 0 && plural(done, 'finished, parked or group entry').replace('entrys', 'entries') + ' left out. '}
        Columns follow recorded links, not dates.
      </p>
      {graph.unresolved.length > 0 && (
        <p className="caution">Cycle detected: {graph.unresolved.map((n) => n.id).join(', ')} cannot be placed in order.</p>
      )}
      {graph.loose.length > 0 && (
        <details>
          <summary>{plural(graph.loose.length, 'step')} without links</summary>
          {graph.loose.map((n) => <button className="itemLine" key={n.id} onClick={() => open(n.id)}>{n.name}<small>{n.words}</small></button>)}
        </details>
      )}
      <div className="smallPath">
        <StepGroups {...{ reading, shown, current, open }} as="list" />
      </div>
    </div>
  );
}

// ---- 4. Possible groups -----------------------------------------------------------------------------------------------
const NO_SETS = {
  running_scope_unknown: (t) => 'No group can be checked: running ' + t.runningUnknown.join(', ') + ' has an unknown file scope.',
  too_few_candidates: () => 'No group: fewer than two clear steps have a known file scope.',
  every_pair_shares_a_file: () => 'No group: every pair of clear steps shares a file.',
};

/** The groups dependencies and files allow across all work. They are possible groups, never a start claim. */
export function PossibleGroups({ reading }) {
  const t = reading.together;
  return (
    <section className="groups" data-testid="initiative-groups">
      <h3>Possible groups by dependencies and files</h3>
      {t.sets.length > 0
        ? <ul>{t.sets.map((set) => <li key={set.join()}>{set.join(', ')}</li>)}</ul>
        : <p>{NO_SETS[t.reason]?.(t) ?? 'No group found.'}</p>}
      <p className="muted">Not every combination is listed. People and capacity are not counted here.</p>
      {t.clashes.length > 0 && (
        <details>
          <summary>{plural(t.clashes.length, 'pair')} of clear steps share files</summary>
          <ul>{t.clashes.map((c) => <li key={c.a + c.b}>{c.a} and {c.b} share <code>{c.path}</code> (overlapping work, no order implied)</li>)}</ul>
        </details>
      )}
      {t.unknownScope.length > 0 && (
        <details>
          <summary>{plural(t.unknownScope.length, 'clear step')} with unknown files</summary>
          <ul>{t.unknownScope.map((c) => <li key={c}>{c}: {reading.entries[c].scope.why}</li>)}</ul>
        </details>
      )}
    </section>
  );
}
