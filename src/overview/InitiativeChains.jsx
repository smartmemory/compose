/**
 * InitiativeChains.jsx (COMP-INITIATIVE-PATHS): what is left to one target. A chain length is a step count, never a time.
 *
 * 1. The longest chains: length, ties, columns, common steps, every chain on demand
 * 2. What blocks the target most
 * 3. The panel, and the targets to choose from when none is picked
 * 4. Two initiatives side by side: dependencies, files, people and capacity as separate answers
 */
import React, { useState } from 'react';
import { comparisons, filesBetween, plural, targetLine, VERDICTS } from './initiativePick.js';

/** Default by comp-paths-build-opus, not owner-set. */
export const CHAINS_PER_PAGE = 10;

// ---- 1. The longest chains --------------------------------------------------------------------------------------------
const Code = ({ code, open }) => <button className="ghost codeLink" onClick={() => open(code)}>{code}</button>;

function Shape({ shape, open }) {
  return (
    <ol className="shape" data-testid="initiative-shape" aria-label="Columns of the longest chains">
      {shape.map((column, i) => (
        <li key={i}>
          {column.length > 1 && <small>{column.length} in parallel by dependency, all required</small>}
          <span className="shapeSteps">{column.map((c) => <Code key={c} code={c} open={open} />)}</span>
        </li>
      ))}
    </ol>
  );
}

function EveryChain({ chains, open }) {
  const [shown, more] = useState(CHAINS_PER_PAGE);
  return (
    <details data-testid="initiative-every-chain">
      <summary>{chains.length === 1 ? 'Show the chain in order' : 'Show all ' + chains.length + ' chains in order'}</summary>
      <ol className="chains">
        {chains.slice(0, shown).map((chain) => (
          <li key={chain.join()}>
            <ol>{chain.map((c) => <li key={c}><Code code={c} open={open} /></li>)}</ol>
          </li>
        ))}
      </ol>
      {chains.length > shown && (
        <button className="ghost" onClick={() => more(shown + CHAINS_PER_PAGE)}>
          Show {Math.min(CHAINS_PER_PAGE, chains.length - shown)} more of {chains.length}
        </button>
      )}
    </details>
  );
}

function Longest({ target, open }) {
  if (target.state === 'cycle') {
    return (
      <div className="caution block" role="note" data-testid="initiative-cycle">
        <strong>Cycle detected.</strong> The longest chain cannot be stated until the loop is fixed in its records.
        <ul>{target.cycles.map((c) => <li key={c}>{c}</li>)}</ul>
      </div>
    );
  }
  return (
    <>
      <p className="chainLength" data-testid="initiative-longest">
        <strong>{plural(target.steps, 'step')}</strong>
        {target.chains.length > 1 && <span>{target.chains.length} tied chains</span>}
      </p>
      {target.shape && target.chains.length > 1 && <Shape shape={target.shape} open={open} />}
      {target.common.length > 0 && (
        <p data-testid="initiative-common">On every longest chain: {target.common.map((c) => <Code key={c} code={c} open={open} />)}</p>
      )}
      <EveryChain chains={target.chains} open={open} />
    </>
  );
}

// ---- 2. What blocks it most -------------------------------------------------------------------------------------------
/** Default by comp-paths-build-opus, not owner-set. The rest stay one click away. */
const BLOCKERS_SHOWN = 3;

function BlockerRows({ rows, open }) {
  return (
    <ul className="blocksMost">
      {rows.map((b) => (
        <li key={b.step}>
          <Code code={b.step} open={open} />
          <span>{plural(b.count, 'open step')} {b.count === 1 ? 'waits' : 'wait'} on it</span>
        </li>
      ))}
    </ul>
  );
}

function BlocksMost({ target, open }) {
  if (!target.blocksMost.length) return null;
  const rest = target.blocksMost.slice(BLOCKERS_SHOWN);
  return (
    <div data-testid="initiative-blocks-most">
      <h3>Blocks this target most</h3>
      <BlockerRows rows={target.blocksMost.slice(0, BLOCKERS_SHOWN)} open={open} />
      {rest.length > 0 && (
        <details>
          <summary>{rest.length} more that block it</summary>
          <BlockerRows rows={rest} open={open} />
        </details>
      )}
    </div>
  );
}

function Beside({ target }) {
  const lines = [
    ...target.holds.map((h) => ['Hold on ' + h.entry, h.text, h.evidence]),
    ...target.stillOpen.map((s) => ['Still open in ' + s.entry, s.text, null]),
    ...target.noRecord.map((c) => ['No record', c, null]),
  ];
  return (
    <>
      {lines.length > 0 && (
        <ul className="beside">{lines.map(([name, text, source]) => <li key={name + text}><b>{name}:</b> {text}{source && <small>{source}</small>}</li>)}</ul>
      )}
      {target.gates.length > 0 && <p>Other targets wait on this one: {target.gates.join(', ')}.</p>}
    </>
  );
}

// ---- 3. The panel -----------------------------------------------------------------------------------------------------
export function TargetPanel({ target, open }) {
  return (
    <section className="chainPanel" aria-label={'Remaining work to ' + target.name} data-testid="initiative-target">
      <h2>{target.name}</h2>
      {target.name !== target.end && <small>{target.end}</small>}
      <h3>Longest remaining chain (steps)</h3>
      {target.state === 'complete' && <p className="done">Complete. No steps remain.</p>}
      {target.state === 'missing' && <p className="caution">{target.end} has no record, so nothing can be counted.</p>}
      {['open', 'cycle'].includes(target.state) && (
        <>
          <Longest target={target} open={open} />
          <BlocksMost target={target} open={open} />
          <Beside target={target} />
        </>
      )}
    </section>
  );
}

/** With no target picked: every configured target and its length, each one a way in. */
export function TargetIndex({ trees, choose }) {
  return (
    <section className="chainPanel" aria-label="Targets" data-testid="initiative-targets">
      <h2>Targets</h2>
      {trees.map((tree) => (
        <div key={tree.key}>
          <h3>{tree.name}</h3>
          {tree.targets.map((t) => (
            <button key={t.key} className="itemLine" data-focus={'target:' + tree.key + ':' + t.key} onClick={() => choose(tree, t)}>
              {t.name}<small>{targetLine(t)}</small>
            </button>
          ))}
        </div>
      ))}
    </section>
  );
}

// ---- 4. Two initiatives side by side ----------------------------------------------------------------------------------
const coverage = (x) => 'Files known for ' + x.known + ' of ' + x.of + ' open steps';

function Answers({ x, held }) {
  return (
    <dl className="answersApart">
      <dt>Dependencies</dt>
      <dd>{x.links.length ? plural(x.links.length, 'recorded link') + ', named above.' : 'No recorded link. A missing link is not proof that they are independent.'}</dd>
      <dt>Files</dt>
      <dd>
        {coverage(x)}. {x.files.length ? 'Both list:' : x.known ? 'No shared file in the lists that are known.' : ''}
        {x.files.map((f) => <code key={f.a + f.b + f.path}>{f.path} ({f.a} and {f.b})</code>)}
      </dd>
      <dt>People</dt>
      <dd>{x.people.length ? 'Recorded on both: ' + x.people.map((p) => p.role + ': ' + p.text).join(', ') + '.' : 'No person or decision is recorded on both.'}</dd>
      <dt>Capacity</dt>
      <dd>{held ? 'Return to live to check capacity.' : 'Not judged per pair. See Capacity at the top of the page.'}</dd>
    </dl>
  );
}

function Pairs({ x, reading, open }) {
  if (!x.pairs.length) return <p className="muted">No two clear steps to compare one by one.</p>;
  return (
    <>
      <h4>{plural(x.pairs.length, 'pair')} of clear steps, one by one</h4>
      <ul className="pairs">
        {x.pairs.map((p) => (
          <li key={p.a + p.b}>
            <Code code={p.a} open={open} /> and <Code code={p.b} open={open} />
            <small><b>{VERDICTS[p.verdict]}.</b> {p.why} Files: {filesBetween(reading, p.a, p.b)}.</small>
          </li>
        ))}
      </ul>
    </>
  );
}

/** What is recorded between each two initiatives: named links first, then why each judgment reads as it does. */
export function Between({ reading, open, held }) {
  const rows = comparisons(reading);
  if (!rows.length) return null;
  return (
    <section className="between" data-testid="initiative-between">
      <h2>Between initiatives</h2>
      {rows.map((x) => (
        <div key={x.key} data-testid={'initiative-between-' + x.a + '-' + x.b}>
          <h3>{x.name}</h3>
          <p><b>{x.links.length ? plural(x.links.length, 'recorded link') : 'No recorded link'}</b> · {coverage(x)}</p>
          <p>
            {plural(x.unique, 'distinct step')} · {x.shared.length} shared
            {x.shared.length > 0 && <> (counted once) {x.shared.map((code) => <Code key={code} code={code} open={open} />)}</>}
          </p>
          {x.links.length > 0 && (
            <ul className="pairs">
              {x.links.map((l) => <li key={l.from + l.to + l.origin}><Code code={l.from} open={open} /> before <Code code={l.to} open={open} /><small>Source: {l.origin}</small></li>)}
            </ul>
          )}
          <details>
            <summary>Why, and each pair of steps</summary>
            <Answers x={x} held={held} />
            <Pairs {...{ x, reading, open }} />
          </details>
        </div>
      ))}
    </section>
  );
}
