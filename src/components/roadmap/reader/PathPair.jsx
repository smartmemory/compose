// Two targets of the same reading of the plan: what only one needs, what both need, in steps or in estimated effort.
import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { graphStatus } from './model.js';
import { isOpen } from './schedule.js';
import { NAMES, amount, joinPaths, lengthWords, readPath, sumWords, workSum } from './pathPair.js';
import './pathPair.css';

const SHOWN = 6;
const MORE = 12;
export const nameOf = (row) => row.code ?? row.id;

/** Remaining steps or estimated effort. The same choice as in the path of one feature. */
export function Measure({ route, go }) {
  return (
    <div className="rr-line" role="group" aria-label="Measure">
      {[['', 'Remaining steps'], ['effort', 'Estimated effort']].map(([value, title]) => (
        <button key={title} data-rm={'pp-measure-' + value} aria-pressed={(route.measure || '') === value} onClick={() => go({ measure: value }, true)}>
          {title}
        </button>
      ))}
    </div>
  );
}

// A name is taken on Enter, on leaving the field, or when it is chosen from the list, not while it is being typed.
function Choose({ label, value, refuse, take, index }) {
  const [text, setText] = useState(value);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    setText(value);
    setProblem('');
  }, [value]);
  const settle = (next) => {
    const name = next.trim();
    if (!name || name === value) return setProblem('');
    const row = index.resolve(name);
    if (!row) return setProblem(name + ' is not in this plan.');
    if (row.id === refuse) return setProblem('Choose two different targets. The last comparison is still shown.');
    setProblem('');
    setText(row.id);
    take(row.id);
  };
  return (
    <div className="pp-choose">
      <label>
        {label}
        <input
          list="pp-targets"
          placeholder="ID of an item"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (!e.nativeEvent.inputType || e.nativeEvent.inputType === 'insertReplacementText') settle(e.target.value);
          }}
          onBlur={() => settle(text)}
          onKeyDown={(e) => e.key === 'Enter' && settle(text)}
        />
      </label>
      {problem && <small role="alert" className="rr-warn">{problem}</small>}
    </div>
  );
}

function End({ path, measure }) {
  const length = lengthWords(path, measure);
  const sum = sumWords(path.sum);
  return (
    <div className="rr-inset pp-end" role="group" aria-label={'Path to ' + nameOf(path.row)}>
      <b>{nameOf(path.row)}</b>
      <small>{path.row.title}</small>
      <strong>{length.text}</strong>
      <small className={length.why ? 'rr-warn' : ''}>
        {length.why || NAMES[measure]}
        {path[measure].tied && ' · Several longest paths of the same length'}
      </small>
      {measure === 'effort' && (
        <>
          <strong>{sum.text}</strong>
          <small className={sum.why ? 'rr-warn' : ''}>{[NAMES.sum, sum.why].filter(Boolean).join(' · ')}</small>
        </>
      )}
    </div>
  );
}

function Items({ title, side, ids, paths, measure, index, open }) {
  const [shown, setShown] = useState(SHOWN);
  const on = (id) => paths.filter((p) => p[measure].on.has(id)).map((p) => nameOf(p.row));
  return (
    <section role="group" aria-label={title} data-side={side}>
      <h3>{title} <span>{ids.length}</span></h3>
      {!ids.length && <p>No item</p>}
      {ids.slice(0, shown).map((id) => {
        const row = index.byId.get(id);
        const minutes = row.planningFactors?.remainingMinutes;
        const longest = on(id);
        return (
          <button key={id} data-item={id} data-rm={'pp-' + id} onClick={() => open(id)}>
            <span><b>{nameOf(row)}</b> {row.title}</span>
            <small>
              {graphStatus(row)}
              {row.planningFactors?.release === 'hold' && ' · Release hold'}
              {measure === 'effort' && ' · ' + (Number.isSafeInteger(minutes) ? minutes + ' min' : 'No estimate')}
              {longest.length > 0 && ' · On the longest path to ' + longest.join(' and ')}
            </small>
          </button>
        );
      })}
      {ids.length > shown && (
        <button onClick={() => setShown(shown + MORE)}>Show {Math.min(MORE, ids.length - shown)} more</button>
      )}
    </section>
  );
}

function Sets({ paths, measure, index, open }) {
  const sets = joinPaths(...paths);
  const [a, b] = paths.map((p) => nameOf(p.row));
  const total = sets.left.length + sets.both.length + sets.right.length;
  return (
    <>
      <div className="pp-ends">{paths.map((path) => <End key={path.row.id} {...{ path, measure }} />)}</div>
      <div className="pp-meter" role="img"
        aria-label={sets.left.length + ' only in ' + a + ', ' + sets.both.length + ' shared, ' + sets.right.length + ' only in ' + b}>
        {['left', 'both', 'right'].map((side) => <i key={side} data-side={side} style={{ flexGrow: sets[side].length }} />)}
      </div>
      <small>
        {amount(total, 'different item remains', 'different items remain')}
        {sets.finished > 0 && ' · ' + amount(sets.finished, 'finished prerequisite') + ' not counted'}
        {measure === 'effort' && ' · Both targets, one after another: ' + sumWords(workSum(index, paths.flatMap((p) => p.members))).text + '. Waiting time is not included.'}
      </small>
      <div className="pp-sets">
        {[['left', 'Only ' + a], ['both', 'Shared, counted once'], ['right', 'Only ' + b]].map(([side, title]) => (
          <Items key={side + title} ids={sets[side]} {...{ side, title, paths, measure, index, open }} />
        ))}
      </div>
    </>
  );
}

export function PathPair({ index, route, go, open }) {
  const [left, right] = [route.left, route.right].map((id) => (id ? index.resolve(id)?.id ?? id : ''));
  const whole = route.family === 'yes';
  const measure = route.measure === 'effort' ? 'effort' : 'steps';
  const known = [left, right].every((id) => index.byId.has(id)) && left !== right;
  const paths = useMemo(() => (known ? [left, right].map((id) => readPath(index, id, whole)) : null), [index, left, right, whole, known]);
  const gone = [left, right].filter((id) => id && !index.byId.has(id));
  const choices = useMemo(() => [...index.byId.values()].filter(isOpen), [index]);
  return (
    <section className="rr-panel rr-pad pp" aria-label="Compare two targets">
      <div className="rr-line rr-between">
        <h2>Compare two targets</h2>
        <button onClick={() => go({ panel: '' })}><X />Close comparison</button>
      </div>
      <datalist id="pp-targets">{choices.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}</datalist>
      <div className="rr-line pp-tools">
        <Choose label="First target" value={left} refuse={right} take={(id) => go({ left: id })} index={index} />
        <Choose label="Second target" value={right} refuse={left} take={(id) => go({ right: id })} index={index} />
        <Measure {...{ route, go }} />
        <label className="pp-check">
          <input type="checkbox" checked={whole} onChange={() => go({ family: whole ? '' : 'yes' }, true)} />
          Include the items under each target
        </label>
      </div>
      {gone.length > 0 && <p role="status">{gone.join(' and ')} {gone.length > 1 ? 'are' : 'is'} not in this plan any more.</p>}
      {paths ? <Sets {...{ paths, measure, index, open }} /> : !gone.length && <p>Choose two targets to see what they share.</p>}
      {whole && <small>An item under a target belongs to it. That alone does not make it a prerequisite.</small>}
    </section>
  );
}
