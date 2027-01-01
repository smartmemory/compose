import ExpandVisual from '../components/ExpandVisual.jsx';
/**
 * Initiatives.jsx (COMP-INITIATIVE-PATHS): the Initiatives mode of Dependencies, its scope choice and the home line.
 *
 * Read-only. The graph reading comes from useInitiativePaths, capacity from the Overview's own seat and fleet readings. The
 * initiative, target and focused step ride the URL (lib/view-keys.js), the drawer does not.
 *
 * 1. Scope choice and controls
 * 2. Notices: what could not be read, and what a link asked for that is not here
 * 3. The lead: next work, the group answer, capacity
 * 4. Records to check, sources and times
 * 5. The page
 * 6. The home line
 */
import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { ALL_INITIATIVES, searchWithInitiative } from '../../lib/view-keys.js';
import { localStamps, stamp } from './model.js';
import { availability, capacityLine, CURRENT_MS, shortReason, unconfirmedWords } from './initiativeAvailability.js';
import { lanesOf, plural, resolvePick, START_WORDS, targetLine } from './initiativePick.js';
import { InitiativeGraph, PossibleGroups, StartState, StepGroups } from './InitiativeViews.jsx';
import { Between, TargetIndex, TargetPanel } from './InitiativeChains.jsx';
import { INITIATIVE_STEP } from './InitiativeStep.jsx';
import { notLoadedWords } from '../lib/sourceWords.js';

// ---- 1. Scope choice and controls -------------------------------------------------------------------------------------
function Choice({ label, options, value, choose, testId }) {
  return (
    <div className="choice" role="group" aria-label={label} data-testid={testId}>
      {options.map(([key, name]) => (
        <button key={key} aria-pressed={key === value} data-focus={testId + ':' + key} onClick={() => key !== value && choose(key)}>{name}</button>
      ))}
    </div>
  );
}

/** Initiatives or Effort: the one choice at the top of Dependencies. */
export function ScopeChoice({ initiative, setInitiative }) {
  return (
    <Choice label="Show dependencies by" testId="dependency-scope" value={initiative ? 'initiatives' : 'effort'}
      options={[['initiatives', 'Initiatives'], ['effort', 'Effort']]}
      choose={(key) => setInitiative(key === 'effort' ? null : { initiative: ALL_INITIATIVES, target: null, step: null })} />
  );
}

const targetId = (tree, target) => JSON.stringify([tree.key, target.key]);

function Controls({ reading, shown, view, setView, setInitiative }) {
  const pick = (initiative, target = null) => setInitiative({ initiative, target, step: null });
  const onTarget = (id) => {
    const [tree, target] = JSON.parse(id);
    const repeated = reading.trees.filter((t) => t.targets.some((item) => item.key === target)).length > 1;
    pick(repeated ? tree : shown.tree?.key ?? ALL_INITIATIVES, target);
  };
  return (
    <div className="initiativeControls">
      <select aria-label="Initiative" data-focus="initiative-select" value={shown.tree?.key ?? ALL_INITIATIVES} onChange={(e) => pick(e.target.value)}>
        <option value={ALL_INITIATIVES}>All initiatives</option>
        {reading.trees.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
      </select>
      <select aria-label="Target" data-focus="target-select" value={shown.target ? targetId(shown.targetTree, shown.target) : ''} onChange={(e) => onTarget(e.target.value)}>
        {!shown.target && <option value="" disabled>Choose a target</option>}
        {shown.trees.map((t) => (
          <optgroup key={t.key} label={t.name}>
            {t.targets.map((x) => <option key={x.key} value={targetId(t, x)}>{x.name}</option>)}
          </optgroup>
        ))}
      </select>
      <Choice label="View" testId="initiative-view" value={view} choose={setView} options={[['lanes', 'Lanes'], ['graph', 'Graph'], ['list', 'List']]} />
    </div>
  );
}

// ---- 2. Notices -------------------------------------------------------------------------------------------------------
const Retry = ({ initiatives }) => <button className="ghost" onClick={initiatives.refresh}>Retry</button>;

/** A reading with no tree to draw, in words. Null when there is one. */
function NoGraph({ initiatives }) {
  const { data, error, loading } = initiatives;
  if (!data) {
    if (loading && !error) return <p role="status" data-testid="initiatives-loading">Reading the initiatives…</p>;
    return <p className="caution block" role="alert" data-testid="initiatives-unavailable">{notLoadedWords('The initiatives could not be read.', error)} <Retry initiatives={initiatives} /></p>;
  }
  if (data.state === 'unconfigured') {
    return <p data-testid="initiatives-unconfigured">No initiatives are set up for this workspace. {data.config.setup}</p>;
  }
  if (data.state === 'empty') return <p data-testid="initiatives-empty">{data.config.label} lists no initiatives.</p>;
  if (data.state === 'ready') return null;
  return (
    <p className="caution block" role="alert" data-testid="initiatives-invalid">
      {data.config.label ?? 'The initiative setup'} {data.state === 'invalid' ? 'is not valid' : 'could not be read'}: {data.config.error}. <Retry initiatives={initiatives} />
    </p>
  );
}

function Warnings({ warnings }) {
  if (!warnings.length) return null;
  return (
    <details className="warnings" data-testid="initiative-warnings">
      <summary>{plural(warnings.length, 'source note')}</summary>
      <ul>{warnings.map((w, i) => <li key={i}><b>{w.source}:</b> {w.what}<small>{w.lost}</small></li>)}</ul>
    </details>
  );
}

function Notices({ initiatives, shown, setInitiative }) {
  const { data, error } = initiatives;
  const back = () => setInitiative({ initiative: shown.tree?.key ?? ALL_INITIATIVES, target: null, step: null });
  return (
    <>
      {shown.mismatch.length > 0 && (
        <p className="caution block" role="alert" data-testid="initiative-link-mismatch">
          {shown.mismatch.join(' ')} The link may be old. <button className="ghost" onClick={back}>Show {shown.tree?.name ?? 'all initiatives'}</button>
        </p>
      )}
      {error && (
        <p className="caution block" role="alert" data-testid="initiatives-stale">
          {notLoadedWords('The last refresh failed.', error)} Showing the reading from {stamp(data.observedAt)}, with no start claim. <Retry initiatives={initiatives} />
        </p>
      )}
      {!initiatives.held && !error && !initiatives.current && (
        <p className="caution block" data-testid="initiatives-old">This reading is from {stamp(data.observedAt)}, so it makes no start claim. <Retry initiatives={initiatives} /></p>
      )}
      {!data.complete && <p className="caution block" data-testid="initiatives-incomplete">Some sources could not be read, so this graph is not complete. The notes below name them.</p>}
      <Warnings warnings={data.warnings} />
    </>
  );
}

// ---- 3. The lead ------------------------------------------------------------------------------------------------------
const NEXT_SHOWN = 3;

/** The clear steps, the ready ones first, then those the target waits behind most. */
function nextSteps(reading, shown) {
  const { lanes } = lanesOf(reading, shown.trees, shown.target);
  const weight = new Map((shown.target?.blocksMost ?? []).map((b) => [b.step, b.count]));
  const rank = (e) => (e.start.answer === 'candidate' ? 1000 : 0) + (weight.get(e.code) ?? 0);
  return lanes.find((l) => l.key === 'clear').steps.slice().sort((a, b) => rank(b) - rank(a));
}

function Next({ reading, shown, current, open }) {
  const steps = nextSteps(reading, shown);
  if (!steps.length) return <p>No step here is clear of dependencies.</p>;
  return (
    <ul className="next" data-testid="initiative-next">
      {steps.slice(0, NEXT_SHOWN).map((e) => (
        <li key={e.code}>
          <button className="ghost" onClick={() => open(e.code)}>{e.title ?? e.code}{e.title && <small>{e.code}</small>}</button>
          <span>{e.start.answer === 'candidate'
            ? current ? START_WORDS.candidate : 'No start claim from an old reading'
            : [...new Set(e.start.reasons.map((r) => shortReason(r, e)))].join(', ')}</span>
        </li>
      ))}
      {steps.length > NEXT_SHOWN && <li className="muted">and {steps.length - NEXT_SHOWN} more clear of dependencies</li>}
    </ul>
  );
}

function Lead({ reading, shown, answer, current, open, held }) {
  return (
    <section className="lead" data-testid="initiative-lead">
      <h2>{held ? 'At the time of this reading' : answer.confirmed ? answer.group.length + ' steps can start together now' : 'None confirmed to start together now'}</h2>
      {answer.confirmed
        ? <p>{answer.group.join(', ')}. Nothing is launched from here.</p>
        : <p>{unconfirmedWords(answer)}{answer.group.length > 0 && ' Ready by their records: ' + answer.group.join(', ') + '.'}</p>}
      <h3>Next work</h3>
      <Next {...{ reading, shown, current, open }} />
    </section>
  );
}

// ---- 4. Records to check, sources and times ---------------------------------------------------------------------------
function Reconcile({ reading }) {
  // The first two lists are written by the server with machine stamps. The others carry people's own words, left as written.
  const groups = [
    ['Records the plan has passed', reading.stale.map(localStamps)],
    ['Local edits that are not committed', reading.localEdits.map(localStamps)],
    ['Record and plan disagree', reading.disputed.map((x) => x.from + ' before ' + x.to + ' (' + x.origin + '). Not counted.')],
    ['Record problems', reading.problems],
    ['Links with no proof, not counted', reading.unproven.map((u) => u.from + ' before ' + u.to + ': ' + u.why)],
    ['Notes', reading.notes],
  ].filter(([, rows]) => rows.length);
  const count = groups.filter(([name]) => name !== 'Notes').reduce((n, [, rows]) => n + rows.length, 0);
  if (!groups.length) return null;
  return (
    <details data-testid="initiative-reconcile">
      <summary>{count ? plural(count, 'record') + ' to check' : 'Notes'}</summary>
      {groups.map(([name, rows]) => <div key={name}><h3>{name}</h3><ul>{rows.map((r) => <li key={r}>{r}</li>)}</ul></div>)}
    </details>
  );
}

const capacityTime = (t) => (t?.error ? 'unavailable' : t?.at ? stamp(t.at) + (t.stale ? ' (last known)' : '') : 'time unknown');

function Capacity({ answer, data }) {
  return (
    <p className="capacityLine" data-testid="initiative-capacity">
      <b>Capacity:</b> {capacityLine(answer.capacity)}
      <small>Seats read {capacityTime(data.times?.seats)}. Slots read {capacityTime(data.times?.slots)}.</small>
    </p>
  );
}

function Sources({ reading }) {
  return (
    <details data-testid="initiative-sources">
      <summary>Sources, read {stamp(reading.observedAt)}</summary>
      <code>{reading.config.label} (edited {stamp(reading.config.modifiedAt)})</code>
      {reading.sources.map((s) => (
        <div key={s.name}>
          <h3>{s.name}</h3>
          {s.refs.map((r) => <code key={r.ref}>{r.ref}: {r.error ?? r.sha?.slice(0, 10) + ' committed ' + stamp(r.committedAt)}</code>)}
          <code>local files: {s.workingTree.error ?? (s.workingTree.read ? 'read' : 'not read')}, {plural(s.records, 'record')}</code>
        </div>
      ))}
    </details>
  );
}

// ---- 5. The page ------------------------------------------------------------------------------------------------------
const onPhone = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(max-width: 620px)')?.matches);

/** A step named by the link comes into view with focus, once per link. */
function useFocusedStep(step, ready) {
  const root = useRef(null);
  useEffect(() => {
    if (!step || !ready) return;
    // A view not on screen (such as the collapsed step list) cannot take focus, so the next place is tried.
    const places = [...(root.current?.querySelectorAll('[data-focus]') ?? [])].filter((el) => ['step:' + step, 'node:' + step].includes(el.dataset.focus));
    const landed = places.find((el) => {
      el.focus({ preventScroll: true });
      return document.activeElement === el;
    });
    landed?.scrollIntoView?.({ block: 'center' });
  }, [step, ready]);
  return root;
}

/** A link's entry that is finished, parked or a group: shown to read, outside the start lanes, so the link still lands. */
function Selected({ reading, shown, current, open }) {
  const entry = shown.step && reading.entries[shown.step];
  if (!entry || entry.kind !== 'out') return null;
  const { record } = entry;
  return (
    <section className="selected" aria-label="Selected entry" data-testid="initiative-selected">
      <button className="stepRow focused" aria-current="true" data-focus={'step:' + entry.code} onClick={() => open(entry.code)}>
        <span className="stepName">
          <strong>{entry.title ?? entry.code}</strong>
          {entry.title && <small>{entry.code}</small>}
        </span>
        <StartState entry={entry} current={current} />
        <span data-label="State">{entry.state}</span>
        <span data-label="Source">{record ? record.source + ':' + record.path : 'No record was found'}</span>
      </button>
      <p className="muted">Read only. It is not open work, so it is in none of the start lanes below.</p>
    </section>
  );
}

function Graphs({ initiatives, data, show, setInitiative, initiative, initiativeView, setInitiativeView }) {
  const reading = initiatives.data;
  const [usual] = useState(() => (onPhone() ? 'list' : 'lanes'));
  const view = initiative.layout ?? initiativeView ?? usual;
  const shown = resolvePick(reading, initiative);
  const root = useFocusedStep(shown.step, true);
  const { current } = initiatives;
  const open = (code) => show({ kind: INITIATIVE_STEP, code });
  const codes = shown.target?.scope ?? shown.trees.flatMap((t) => t.members);
  const answer = initiatives.held
    ? { confirmed: false, group: [], reason: 'Live capacity and start decisions are excluded' }
    : availability(reading, data, { codes, error: initiatives.error });
  const select = (next) => setInitiative(initiatives.held ? { ...next, revision: initiative.revision, layout: view } : next);
  const switchView = (layout) => {
    setInitiativeView(layout);
    if (initiatives.held || initiative.scoped) setInitiative({ ...initiative, layout });
  };
  const setScoped = (scoped) => {
    setInitiativeView('graph');
    setInitiative({ ...initiative, scoped, layout: scoped || initiatives.held ? 'graph' : undefined });
  };
  const common = { reading, shown, current, open };
  // The target list is replaced by the target's panel, so focus goes to the target choice that stays.
  const chooseTarget = (tree, t) => {
    select({ initiative: tree.key, target: t.key, step: null });
    root.current?.querySelector('[data-focus="target-select"]')?.focus();
  };
  return (
    <div ref={root}>
      <Controls {...{ reading, shown, view }} setInitiative={select} setView={switchView} />
      <Notices {...{ initiatives, shown }} setInitiative={select} />
      <Selected {...common} />
      {view === 'graph' && <InitiativeGraph {...common} scoped={!!initiative.scoped} setScoped={setScoped} />}
      <div className="initiativeTop">
        <div>
          <Lead {...common} answer={answer} held={initiatives.held} />
          {!initiatives.held && <Capacity answer={answer} data={data} />}
        </div>
        {shown.target
          ? <TargetPanel key={shown.targetTree.key + shown.target.key} target={shown.target} open={open} />
          : <TargetIndex trees={shown.trees} choose={chooseTarget} />}
      </div>
      {view !== 'graph' && <StepGroups {...common} as={view} />}
      {!shown.tree && !shown.target && <Between reading={reading} open={open} held={initiatives.held} />}
      <PossibleGroups reading={reading} shown={shown} />
      <Reconcile reading={reading} />
      <Sources reading={reading} />
    </div>
  );
}

function ReadingBar({ workspaceId, initiatives, initiative, setInitiative, initiativeView, setInitiativeView }) {
  const { held, data, id } = initiatives;
  if (!held && !id) return null;
  const layout = initiative.layout ?? initiativeView ?? (onPhone() ? 'list' : 'lanes');
  const change = () => {
    if (held) setInitiativeView(layout);
    setInitiative({ ...initiative, revision: held ? undefined : id, layout: held && !initiative.scoped ? undefined : layout });
  };
  return (
    <div className="initiativeReading" data-testid="initiative-reading">
      <span role="status">
        <strong>{held ? 'Held reading' : 'Live reading'}</strong>
        {data && <> · <time dateTime={data.observedAt}>{stamp(data.observedAt)}</time></>}
        {held && <> · Temporary snapshot. Refresh keeps this reading.</>}
      </span>
      {held && !initiatives.error && workspaceId && data?.state === 'ready' && id === initiative.revision && id && (
        <a className="ghost" href={'?' + new URLSearchParams({
          view: 'roadmap-map', rm: workspaceId, rm_tab: 'portfolio',
          rm_fromInitiative: searchWithInitiative('?view=first', { ...initiative, layout }),
        })}>Review in Portfolio</a>
      )}
      <button className="ghost" onClick={change}>{held ? 'Return to live' : 'Hold reading'}</button>
    </div>
  );
}

export function Initiatives(props) {
  const { initiatives } = props;
  return (
    <section data-visual="panel" className="paths initiatives" data-testid="initiatives">
      <ReadingBar {...props} />
      <NoGraph initiatives={initiatives} />
      {initiatives.data?.state === 'ready' && <ExpandVisual name="Initiatives" />}
      {initiatives.data?.state === 'ready' && <Graphs {...props} />}
    </section>
  );
}

/** The hook's state with its one derived fact: may this reading back a start claim right now? */
export const withCurrent = (initiatives, now = Date.now()) => ({
  ...initiatives,
  current: !initiatives.held && !initiatives.error && Boolean(initiatives.data)
    && Date.parse(initiatives.data.observedAt) <= now && now - Date.parse(initiatives.data.observedAt) <= CURRENT_MS,
});

// ---- 6. The home line -------------------------------------------------------------------------------------------------
export function HomeInitiative({ initiatives, data, setInitiative }) {
  if (!initiatives) return null;
  const reading = initiatives.data;
  const openPage = (pick) => setInitiative(pick ?? { initiative: ALL_INITIATIVES, target: null, step: null });
  const line = (text, pick) => (
    <button className="initiativeLine" data-testid="home-initiative" data-focus="home-initiative" onClick={() => openPage(pick)}>
      <span>{text}</span> <ArrowRight aria-hidden="true" />
    </button>
  );
  if (!reading) return initiatives.error ? line('Initiatives could not be read') : null;
  if (['unconfigured', 'empty'].includes(reading.state)) return null;
  if (reading.state !== 'ready') return line('Initiative setup needs attention');
  const tree = reading.trees[0];
  const { target } = resolvePick(reading, { initiative: tree.key });
  if (!target) return line(tree.name + ' · No target set', { initiative: tree.key, target: null, step: null });
  const answer = availability(reading, data, { codes: target.scope, error: initiatives.error });
  const last = target.state === 'complete' ? null : answer.confirmed ? answer.group.length + ' can start together' : unconfirmedWords(answer).slice(0, -1);
  return line([target.name, targetLine(target), last].filter(Boolean).join(' · '), { initiative: tree.key, target: target.key, step: null });
}
