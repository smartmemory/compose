/**
 * InitiativeChains.jsx (COMP-INITIATIVE-PATHS): what is left to one target. A chain length is a step count, never a time.
 *
 * 1. The longest chains: length, ties, columns, common steps, every chain on demand
 * 2. What blocks the target most
 * 3. The panel, and the targets to choose from when none is picked
 */
import React, { useState } from 'react';
import { plural, targetLine } from './initiativePick.js';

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
