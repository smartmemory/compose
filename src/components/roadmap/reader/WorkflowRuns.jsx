// The Learning page's jobs come from Cadence. Runs of a workflow are kept by Stratum, so they are read and counted here, apart.
import React, { useEffect, useState } from 'react';
import { createStratumDataClient } from '../../../lib/clients/stratum.js';
import { ofAnotherProject, projectName } from '../../../lib/clients/stratumProject.js';
import { useNavigation } from '../../../lib/navigation.jsx';
import { useWorkspace } from '../../../contexts/WorkspaceContext.jsx';
import { stamp } from './model.js';

const kinds = {
  ended: ['complete', 'failed', 'budget_exhausted', 'killed', 'cancelled'],
  failed: ['failed', 'budget_exhausted'],
  stopped: ['killed', 'cancelled'],
  open: ['running', 'awaiting_gate'],
};
const names = { ended: 'Ended runs', failed: 'Failed runs', stopped: 'Stopped runs', open: 'Not ended yet' };
const SHOWN = 5;

/** This project's runs by result. A run that names no project may be this one's: it makes a count a lower bound, never a 0. */
export function countRuns(runs, chosen) {
  const own = runs.filter((run) => projectName(run.project) && !ofAnotherProject(run.project, chosen));
  const nameless = runs.filter((run) => !projectName(run.project));
  const known = Object.values(kinds).flat();
  const counts = Object.entries(kinds).map(([id, states]) => {
    const fits = (run) => states.includes(run.displayStatus);
    const sure = own.filter(fits).length;
    const open = nameless.some((run) => fits(run) || !known.includes(run.displayStatus));
    return { id, text: !open ? String(sure) : sure ? sure + ' or more' : 'Unknown' };
  });
  const failed = own
    .filter((run) => kinds.failed.includes(run.displayStatus))
    .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
  return { own, nameless: nameless.length, counts, failed };
}

export function WorkflowRuns({ workspace, narrowed = false, client }) {
  const active = useWorkspace()?.workspace;
  const nav = useNavigation();
  const [read, set] = useState({});
  useEffect(() => {
    let live = true;
    let timer;
    const source = client ?? createStratumDataClient();
    async function load() {
      try {
        const runs = await source.listRuns();
        if (!Array.isArray(runs)) throw Error('unexpected answer');
        if (live) set({ workspace, runs });
      } catch (err) {
        console.warn('[learning] workflow runs could not be read: ' + (err?.message ?? err));
        if (live) set({ workspace, failed: true });
      }
      if (live) timer = setTimeout(load, 60000);
    }
    load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [workspace, client]);
  const now = read.workspace === workspace ? read : {};
  const root = active?.id === workspace ? active.root : undefined;
  const result = now.runs && countRuns(now.runs, { id: workspace, root });
  return (
    <section aria-label="Workflow runs">
      <h3>Workflow runs</h3>
      {now.failed && (
        <p role="status">Workflow runs could not be read, so they are not counted on this page. How many failed is unknown.</p>
      )}
      {!now.failed && !result && <p>Reading workflow runs…</p>}
      {result && (
        <>
          <small>
            Runs of this project's workflows, counted apart from the jobs above.
            {narrowed && ' They are counted for the whole workspace, not only for the project chosen here.'}
          </small>
          <div className="ex-summary">
            {result.counts.map(({ id, text }) => (
              <div key={id}>
                <small>{names[id]}</small>
                <b>{text}</b>
              </div>
            ))}
          </div>
          {result.nameless > 0 && (
            <p>
              {result.nameless === 1
                ? '1 run does not say which project it belongs to and is not counted. It can be from this project.'
                : result.nameless + ' runs do not say which project they belong to and are not counted. They can be from this project.'}
            </p>
          )}
          {result.failed.length > 0 && (
            <ul>
              {result.failed.slice(0, SHOWN).map((run) => (
                <li key={run.id}>
                  {run.label || run.flowName || 'Run without a name'} ·{' '}
                  {run.displayStatus === 'budget_exhausted' ? 'stopped at its budget' : 'failed'} ·{' '}
                  {run.updatedAt ? stamp(run.updatedAt) : 'time unknown'}
                  {nav?.openRoom && nav.canNavigate?.('step', run.id) !== false && (
                    <>
                      {' '}
                      <button type="button" aria-label={'Open run ' + (run.label || run.flowName || 'without a name')}
                        onClick={() => nav.openRoom('stratum', { kind: 'run', id: run.id })}>Open run</button>
                    </>
                  )}
                </li>
              ))}
              {result.failed.length > SHOWN && <li>and {result.failed.length - SHOWN} more. The Stratum page lists every run.</li>}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
