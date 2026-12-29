// Historical comparisons have no capacity refresh, approval or launch controls.
import React from 'react';
import { address, readPath, workName } from './proposalApi.js';
import { useWorkspaceRead } from './useReader.js';
import { stamp } from './model.js';
import { proposalForecast } from './proposalForecast.js';
import { compareWaves } from './waveScenario.js';
import { LongestPaths, WaveChange } from './WaveDetails.jsx';
import { Holds, Moves, Scenario, Schedule } from './WaveSimulation.jsx';
import './execution.css';

function Saved({ title, entry, result }) {
  const { workers, machine, target } = entry.content;
  const pending = (entry.suggestions ?? []).filter(row => row.edge.disposition === 'proposed').length;
  return <Scenario {...{ title, result }} sourceLabel="Revision">
    <p>{workName(target)} · {workers} {workers === 1 ? 'worker' : 'workers'} · {machine ?? 'No limit on'} {machine === 1 ? 'machine slot' : 'machine slots'}</p>
    <small title={entry.source}>Roadmap {entry.source.slice(0, 10)} · Saved {stamp(entry.at)}</small>
    {entry.forecastVersion !== 1 && <p className="rr-warn">This earlier save lacks priorities and shared repository details. Placements may differ.</p>}
    {pending > 0 && <small className="rr-warn">{pending} unreviewed {pending === 1 ? 'suggestion' : 'suggestions'} excluded.
      Only accepted, required suggestions affect the forecast.</small>}
    <Holds result={result} />
  </Scenario>;
}

function Results({ selected, reference }) {
  let current, proposed;
  try {
    proposed = proposalForecast(selected);
    if (reference) current = proposalForecast(reference);
  } catch (error) {
    return <p role="alert" className="rr-warn">{error.message}</p>;
  }
  return <>
    {current && <WaveChange {...{ current, proposed }} />}
    <div className="ex-versus">
      {current && <Saved title="Reference revision" entry={reference} result={current} />}
      <Saved title="Selected revision" entry={selected} result={proposed} />
    </div>
    <div className="rr-panel rr-pad">
      {current && <Moves changes={compareWaves(current, proposed)} />}
      <LongestPaths result={proposed} />
      <small>Waves include the target, new features, required handoffs and their prerequisites.
        Each wave waits for its slowest item. Estimates exclude idle time and calendar limits.</small>
    </div>
    <Schedule key={selected.revision} result={proposed} />
  </>;
}

export function ProposalForecast({ workspace, route, record, go }) {
  const { id, selected, comparison, history } = record;
  const against = comparison?.against;
  const { data, error } = useWorkspaceRead(workspace, against ? readPath(address(id, against)) : null);
  const mismatch = id !== route.proposal || (route.proposalRevision && route.proposalRevision !== selected.revision)
    || (route.against || '') !== (against || '')
    || (data && (data.workspaceId !== workspace || data.id !== id || data.selected?.revision !== against));
  return <section className="ra ex" aria-label="Saved proposal forecast">
    <div className="rr-panel rr-pad">
      <div className="rr-line rr-between">
        <h2>{selected.content.name} · Saved waves</h2>
        <button data-rm="return-proposal" onClick={() => go(address(id, selected.revision, against))}>Return to proposal</button>
      </div>
      <p>Historical simulation using saved assumptions. Live capacity and recent activity are excluded.</p>
      {history.length > 1 && <label>Compare saved waves against
        <select value={against ?? ''} onChange={e => go({ ...address(id, selected.revision, e.target.value), forecast: 'waves' })}>
          <option value="">No comparison</option>
          {history.map(({ revision, at, number }, i) => revision !== selected.revision &&
            <option key={revision} value={revision} title={stamp(at)}>Revision {number ?? i + 1} · {revision.slice(0, 10)}</option>)}
        </select></label>}
    </div>
    {mismatch || error ? <p role="alert">The saved comparison could not be verified.</p>
      : against && !data ? <p role="status">Reading comparison…</p> : <Results selected={selected} reference={data?.selected} />}
  </section>;
}
