// A temporary view for the one attempt chosen in Monitor. The regular history's
// filters and page size must neither hide it nor silently select a newer build.
import React from 'react';
import { useWorkspaceRead } from '../roadmap/reader/useReader.js';
import { getWorkspaceId } from '../../lib/wsFetch.js';
import { selectedAttempt } from './retryAttempt.js';

export function RetryHandoff({ target, close, children }) {
  const workspace = getWorkspaceId();
  const here = workspace && workspace === target.workspaceId;
  const query = new URLSearchParams({ featureCode: target.featureCode });
  const source = useWorkspaceRead(workspace, here ? '/api/builds?' + query : null);
  const row = selectedAttempt(workspace, target, source.data);
  return <section className="flex-1 min-h-0 overflow-y-auto" aria-label="Attempt from Monitor">
    <div className="flex flex-wrap items-center justify-between border-b border-border px-3 py-1 text-sm">
      {here && <button type="button" className="underline py-2" onClick={() => window.history.back()}>Back to Monitor</button>}
      <button type="button" className="underline py-2" onClick={close}>All builds</button>
    </div>
    {row ? children(row) : here && !source.error && !source.none && !source.data
      ? <p role="status" className="p-3">Checking this attempt…</p>
      : <p role="alert" className="p-3">The selected attempt could not be verified as the latest in this project. Nothing was started.</p>}
  </section>;
}
