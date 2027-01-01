/**
 * InitiativeViews.jsx (COMP-INITIATIVE-PATHS): the open steps of the initiatives shown, as lanes, an ordered list or a graph.
 * All three carry the same steps and words; the graph adds no fact the list lacks.
 *
 * 1. Words for one step
 * 2. Lanes and list
 * 3. Graph: the steps and links
 * 4. Graph: places, with every connector kept off the cards it does not belong to
 * 5. Graph: the view
 * 6. Possible groups
 */
import React from 'react';
import { CheckCircle2, CircleDashed, CircleDot, CirclePause, CircleHelp, Clock3, Hand } from 'lucide-react';
import { layout } from './model.js';
import { Diagram } from './Paths.jsx';
import { checkReason, isEntry, lanesOf, holdLines, onChains, plural, JOB_WORDS, START_WORDS, timingWords } from './initiativePick.js';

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
      ? 'Shared with in progress ' + firstAndMore([...new Set(entry.overlaps.map((o) => o.code))])
      : entry.scope.files ? plural(entry.scope.files.length, 'path') : SCOPE_GAPS[entry.scope.reason],
    people: holds.length ? firstAndMore(holds.map((p) => p.role)) : entry.people.length ? 'No start hold' : 'None recorded',
  };
}

// ---- 2. Lanes and list ------------------------------------------------------------------------------------------------
function Step({ entry, current, open, focused, chained }) {
  const words = stepWords(entry);
  const check = checkReason(entry);
  const name = entry.title ?? entry.code;
  const spoken = [name, entry.title && entry.code, START_WORDS[answerOf(entry, current)], 'Dependencies: ' + words.dependencies,
    'Files: ' + words.files, 'People: ' + words.people, entry.job && JOB_WORDS[entry.job.check], ...holdLines(entry), chained && 'On a longest chain', entry.stale && 'Record out of date', check?.slice(0, -1)].filter(Boolean);
  return (
    <li>
      <button className={'stepRow' + (focused ? ' focused' : '')} aria-label={spoken.join('. ')} aria-current={focused ? 'true' : undefined}
        data-testid={'initiative-step-' + entry.code} data-focus={'step:' + entry.code} onClick={() => open(entry.code)}>
        <span className="stepName">
          <strong>{name}</strong>
          <small>{[entry.title && entry.code, chained && 'on a longest chain', entry.stale && 'record out of date'].filter(Boolean).join(' · ')}</small>
          {check && <small data-testid={'initiative-check-' + entry.code}>{check}</small>}
          {entry.job && <small data-testid={'initiative-job-' + entry.code}>{JOB_WORDS[entry.job.check]}</small>}
          {holdLines(entry).map((line) => <small key={line} data-testid={'initiative-hold-' + entry.code}>{line}</small>)}
        </span>
        <StartState entry={entry} current={current} />
        <span data-label="Dependencies">{words.dependencies}</span>
        <span data-label="Files">{words.files}</span>
        <span data-label="People">{words.people}</span>
      </button>
    </li>
  );
}

const EMPTY_LANES = { running: 'Nothing is in progress here.', clear: 'No step is clear of dependencies.', waiting: 'Nothing is waiting.' };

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

// ---- 3. Graph: the steps and links ------------------------------------------------------------------------------------
const NODE_STATES = { running: 'moving', waiting: 'wait', blocked: 'held', not_confirmed: 'held', candidate: 'next' };

/** A graph card: a short title over the stable ID. The drawer, the tooltip and the spoken name carry the full wording. */
const cardBody = (icon, title, below, held = false) => (
  <>
    <span className="stepMarks">
      {icon}
      {held && <Hand size={15} data-hold="" aria-hidden="true" />}
    </span>
    <strong>{title}</strong>
    <small>{below}</small>
  </>
);

/** A hold is said beside the start answer and never changes it: what may start is decided by the reading alone. */
const stepNode = (e, answer) => ({
  id: e.code, name: e.title ?? e.code, state: NODE_STATES[answer] ?? 'wait', answer,
  words: (e.title ? e.code + '. ' : '') + [START_WORDS[answer], ...holdLines(e)].join('. '),
  held: !!e.holds?.length, holdGap: !!e.holdGap,
  body: cardBody(<Answer answer={answer} iconOnly />, e.title ?? e.code, e.title ? e.code : START_WORDS[answer], !!e.holds?.length),
});

/** A prerequisite with no roadmap record: what it is, and when it bites. */
function pseudoNode(name, blockers) {
  const row = blockers.find((b) => b.name === name);
  const words = row ? timingWords(row) : 'No record';
  return { id: name, name: row?.what ?? name, state: 'held', words, body: cardBody(<Answer answer="blocked" iconOnly />, row?.what ?? name, words) };
}

/** The open steps, their recorded blockers and the recorded links between them, for model.js layout. */
export function graphOf(reading, shown, current = true) {
  const members = new Set(shown.trees.flatMap((t) => t.members));
  const steps = [...members].map((c) => reading.entries[c]).filter((e) => e && e.kind !== 'out');
  const blockers = reading.blockers.filter((b) => steps.some((e) => e.code === b.dependent));
  const missing = shown.trees.flatMap((t) => t.edges).filter((x) => steps.some((e) => e.code === x.to)).map((x) => x.from).filter((c) => !isEntry(reading, c) || reading.entries[c].state === 'no record');
  const pseudo = [...new Set([...blockers.map((b) => b.name), ...missing])];
  const links = [...shown.trees.flatMap((t) => t.edges), ...blockers.map((b) => ({ from: b.name, to: b.dependent }))];
  return {
    pieces: [
      ...steps.map((e) => stepNode(e, answerOf(e, current))),
      ...pseudo.map((name) => pseudoNode(name, blockers)),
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

// ---- 4. Graph: places -------------------------------------------------------------------------------------------------
/** Default by job-28-opus, not owner-set: card size, pitches and the room a passing connector keeps (px). */
const CARD = { width: 158, height: 80 };
const PITCH = { x: 205, y: 116 };
const CLEAR = 9;
const TRACK = 5;
const MARGIN = 34;

/** The free y ranges of one column: above its cards, between them and below them. */
function gapsOf(column, y, height) {
  const centers = column.map(y).sort((a, b) => a - b);
  const reach = CARD.height / 2 + CLEAR;
  const from = [TRACK, ...centers.map((c) => c + reach)];
  const to = [...centers.map((c) => c - reach), height - TRACK];
  return from.map((start, i) => [start, to[i]]).filter(([start, end]) => end >= start);
}

/** The free track nearest to `wanted`. Links from one source may share a track, links from different sources keep apart. */
function trackIn(gaps, wanted, used, source) {
  const tracks = gaps.flatMap(([start, end]) => [Math.min(end, Math.max(start, wanted)),
    ...Array.from({ length: Math.floor((end - start) / TRACK) + 1 }, (_, i) => start + i * TRACK)]);
  const cost = (t) => Math.abs(t - wanted) + used.filter((u) => u.source !== source && Math.abs(u.y - t) < TRACK).length * 60
    - (used.some((u) => u.source === source && u.y === t) ? 2 * TRACK : 0);
  const best = tracks.reduce((a, b) => (cost(b) < cost(a) ? b : a));
  used.push({ source, y: best });
  return best;
}

/** One S curve between two points, flat at both ends. */
const curve = ([ax, ay], [bx, by]) => 'C' + (ax + bx) / 2 + ' ' + ay + ' ' + (ax + bx) / 2 + ' ' + by + ' ' + bx + ' ' + by;

/** Every link's points: out of its card, flat across each column it passes, into its own port on the last card. */
function routesOf({ levels, nodes }, { x, y, height }) {
  const used = levels.map(() => []);
  const gaps = levels.map((column) => gapsOf(column, y, height));
  const half = CARD.width / 2;
  const links = levels.flat().flatMap((n) => n.parents.map((id) => ({ from: nodes.get(id), to: n })));
  const span = (l) => l.to.depth - l.from.depth;
  const routes = links.sort((a, b) => span(a) - span(b)).map(({ from, to }) => {
    const points = [];
    for (let d = from.depth + 1; d < to.depth; d += 1) {
      const wanted = y(from) + ((y(to) - y(from)) * (d - from.depth)) / (to.depth - from.depth);
      const track = trackIn(gaps[d], wanted, used[d], from.id);
      const center = x({ depth: d });
      points.push([center - half - 4, track], [center + half + 4, track]);
    }
    return { from, to, points };
  });
  const arrivesAt = (r) => r.points.at(-1)?.[1] ?? y(r.from);
  return new Map(routes.map((r) => {
    const beside = routes.filter((o) => o.to === r.to).sort((a, b) => arrivesAt(a) - arrivesAt(b));
    const port = (beside.indexOf(r) - (beside.length - 1) / 2) * Math.min(10, (CARD.height - 24) / Math.max(1, beside.length - 1));
    return [r.from.id + ' > ' + r.to.id, [[x(r.from) + half, y(r.from)], ...r.points, [x(r.to) - half - 2, y(r.to) + port]]];
  }));
}

/** Where InitiativeGraph's cards and links go, in the shape Paths.jsx Diagram takes. */
export function placesOf(graph) {
  const { levels } = graph;
  const height = Math.max(2, ...levels.map((l) => l.length)) * PITCH.y - (PITCH.y - CARD.height) + 2 * MARGIN;
  const x = (n) => (n.depth + 0.5) * PITCH.x + 2;
  const y = (n) => height / 2 + (levels[n.depth].indexOf(n) - (levels[n.depth].length - 1) / 2) * PITCH.y;
  const routes = routesOf(graph, { x, y, height });
  const path = (id, n) => {
    const points = routes.get(id + ' > ' + n.id);
    // Odd hops are the flat runs across a column, the others bend in the space between two columns.
    return points.slice(1).reduce((d, p, i) => d + (i % 2 ? 'L' + p.join(' ') : curve(points[i], p)), 'M' + points[0].join(' '));
  };
  // Fit two columns on a phone without scaling type. Wider paths keep horizontal scrolling.
  return { width: levels.length * PITCH.x + 5, minWidth: levels.length === 2 ? 306 : undefined, height, x, y, path, card: CARD.height };
}

// ---- 5. Graph: the view -----------------------------------------------------------------------------------------------
// Scroll the canvas only. Moving the page would steal the controls and keyboard focus.
function centerStep(root, id, reveal = false) {
  const canvas = root?.querySelector('.canvas');
  if (!canvas) return;
  const nodes = [...canvas.querySelectorAll('[data-focus]')];
  const step = nodes.find((node) => node.dataset.focus === 'node:' + id);
  if (!step) return;
  canvas.scrollLeft = step.offsetLeft - canvas.clientWidth / 2;
  canvas.scrollTop = step.offsetTop - canvas.clientHeight / 2;
  if (reveal) canvas.scrollIntoView?.({ block: 'center' });
}

/** What the hold mark on a card means, and how many shown cards have a hold nobody could read. */
function GraphHolds({ graph }) {
  const cards = graph.levels.flat();
  const gaps = cards.filter((n) => n.holdGap).length;
  const held = cards.some((n) => n.held);
  if (!held && !gaps) return null;
  return (
    <p className="muted graphHolds" data-testid="initiative-graph-holds">
      {held && <span><Hand size={15} aria-hidden="true" /> Held. Open the step to see where. A hold in the work list does not change the start answer. </span>}
      {gaps > 0 && <span>Hold status unavailable for {plural(gaps, 'step')}.</span>}
    </p>
  );
}

export function InitiativeGraph({ reading, shown, current, open, scoped, setScoped }) {
  const root = React.useRef(null);
  const end = shown.target?.end;
  const only = scoped && !!shown.target?.scope.length;
  const focus = only ? end : shown.step ?? end;
  React.useLayoutEffect(() => {
    if (focus) centerStep(root.current, focus);
  }, [focus, only, shown.tree?.key]);
  const { pieces, edges, done } = graphOf(reading, shown, current);
  const answers = [...new Set(pieces.map((p) => p.answer).filter(Boolean))];
  const included = only ? new Set(shown.target.scope) : null;
  const graph = layout({ pieces: only ? pieces.filter((p) => included.has(p.id)) : pieces }, edges);
  const marks = chainMarks(shown.target);
  return (
    <div ref={root} data-testid="initiative-graph">
      {!!shown.target?.scope.length && (
        <div className="initiativeGraphActions">
          <button className="ghost" aria-pressed={only} onClick={() => setScoped(!only)}>Target and prerequisites only</button>
          {graph.levels.some((level) => level.some((node) => node.id === end)) && (
            <button className="ghost" onClick={() => centerStep(root.current, end, true)}>Center target</button>
          )}
        </div>
      )}
      {graph.levels.length > 0
        ? <Diagram graph={graph} open={(n) => open(n.id)} marks={marks} place={placesOf(graph)} />
        : <p className="muted">No recorded links between the open steps.</p>}
      <p className="graphKey answers">{answers.map((a) => <Answer key={a} answer={a} />)}</p>
      <p className="muted graphKey">
        {marks && 'Highlighted: every longest chain to ' + shown.target.name + '. '}
        {!only && done > 0 && plural(done, 'finished, parked or group entry').replace('entrys', 'entries') + ' left out. '}
        A → B means A depends on B. Columns show dependency order.
      </p>
      <GraphHolds graph={graph} />
      {graph.unresolved.length > 0 && (
        <p className="caution">Cycle detected: {graph.unresolved.map((n) => n.id).join(', ')} cannot be placed in order.</p>
      )}
      {graph.loose.length > 0 && (
        <details open={graph.loose.some((n) => n.id === shown.step)}>
          <summary>{plural(graph.loose.length, 'step')} without links</summary>
          {graph.loose.map((n) => <button className="itemLine" key={n.id} data-focus={'node:' + n.id} onClick={() => open(n.id)}>{n.name}<small>{n.words}</small></button>)}
        </details>
      )}
      <details>
        <summary>Read the graph as steps</summary>
        <StepGroups {...{ reading, shown, current, open }} as="list" />
      </details>
    </div>
  );
}

// ---- 6. Possible groups -----------------------------------------------------------------------------------------------
const NO_SETS = {
  running_scope_unknown: (t) => 'No group can be checked: in progress ' + t.runningUnknown.join(', ') + ' has an unknown file scope.',
  too_few_candidates: () => 'No group: fewer than two clear steps have a known file scope.',
  every_pair_shares_a_file: () => 'No group: every pair of clear steps shares a file.',
  no_pair_confirmed: () => 'No group: every pair of clear steps shares a file or has a link that is not ruled out.',
};

/** The members of the groups that are held, with where the hold is recorded. The groups themselves stay as computed. */
function HeldMembers({ reading, sets }) {
  const held = [...new Set(sets.flat())].map((code) => [code, reading.entries[code] ? holdLines(reading.entries[code]) : []]).filter(([, lines]) => lines.length);
  if (!held.length) return null;
  return <p data-testid="initiative-groups-held">{held.map(([code, lines]) => code + ': ' + lines.join(', ')).join('. ')}.</p>;
}

/** The groups dependencies and files allow across all work. They are possible groups, never a start claim. */
export function PossibleGroups({ reading, shown }) {
  const t = reading.together;
  return (
    <section className="groups" data-testid="initiative-groups">
      <h3>Possible groups across all work, by dependencies and files</h3>
      {shown.tree && <p className="muted">Counted over every initiative, not only {shown.target?.name ?? shown.tree.name}.</p>}
      {t.sets.length > 0
        ? <ul>{t.sets.map((set) => <li key={set.join()}>{set.join(', ')}</li>)}</ul>
        : <p>{NO_SETS[t.reason]?.(t) ?? 'No group found.'}</p>}
      <HeldMembers reading={reading} sets={t.sets} />
      <p className="muted">Not every combination is listed. People and capacity are not counted here.</p>
      {t.clashes.length > 0 && (
        <details>
          <summary>{plural(t.clashes.length, 'pair')} of clear steps share files</summary>
          <ul>{t.clashes.map((c) => <li key={c.a + c.b}>{c.a} and {c.b} share <code>{c.path}</code> (overlapping work, no order implied)</li>)}</ul>
        </details>
      )}
      {t.unconfirmed.length > 0 && (
        <details data-testid="initiative-unconfirmed-pairs">
          <summary>{plural(t.unconfirmed.length, 'pair')} not confirmed as independent</summary>
          <ul>{t.unconfirmed.map((p) => <li key={p.a + ' ' + p.b}>{p.a} and {p.b}. {p.why}</li>)}</ul>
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
