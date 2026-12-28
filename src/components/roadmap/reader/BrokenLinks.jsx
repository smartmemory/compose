import React from 'react';
import { post, useCommand } from './useRoadmapCommand.js';

/** One button per link that does not fit, where the person can take it out at once: in a plain project. */
export function RemoveLinks({ row, workspace, refresh }) {
  const [state, run] = useCommand();
  if (!row.removableLinks?.length) return null;
  const links = row.removableLinks.filter((a, i, all) => all.findIndex((b) => b.kind === a.kind && b.to_code === a.to_code) === i);
  const remove = (link) => run(async () => {
    await post(workspace, 'roadmap/links/remove', { code: row.id, ...link });
    refresh();
    return {};
  });
  return (
    <>
      {links.map((link) => (
        <button key={link.kind + link.to_code} disabled={state.busy} onClick={() => remove(link)}
          aria-label={'Remove the link from ' + row.id + ' to ' + link.to_code}>
          {links.length > 1 ? 'Remove the link to ' + link.to_code : 'Remove this link'}
        </button>
      ))}
      {state.error && <span role="alert">{state.error}</span>}
    </>
  );
}

/** One record that does not fit is named with what to do; the rest of the roadmap stays readable (C6-D-1). */
export function BrokenRecords({ index, go }) {
  const rows = [...index.byId.values()].filter((row) => row.recordFault);
  if (!rows.length) return null;
  return (
    <div className="rr-warn" role="status">
      {rows.length === 1 ? 'One item cannot be planned until its record is put right.' : rows.length + ' items cannot be planned until their records are put right.'}{' '}
      The rest of the roadmap is shown and can be used.
      <ul>
        {rows.slice(0, 5).map((row) => (
          <li key={row.id}>
            {row.recordFault}{' '}
            <button onClick={() => go({ tab: 'list', item: row.id, target: '' })}>Open {row.title ?? row.code}</button>
          </li>
        ))}
      </ul>
      {rows.length > 5 && <p>And {rows.length - 5} more.</p>}
    </div>
  );
}

/** Shown above every view that plans from this roadmap: links that lead nowhere. The rest of the roadmap stays readable (F-15). */
export function BrokenLinks({ index, go, workspace, refresh }) {
  const rows = [...index.byId.values()].filter((row) => row.linkFaults?.length);
  if (!rows.length) return null;
  return (
    <div className="rr-warn" role="status">
      {rows.length === 1 ? 'One item has a link that does not fit.' : rows.length + ' items have links that do not fit.'}{' '}
      The rest of the roadmap is shown and can be used.
      <ul>
        {rows.slice(0, 5).map((row) => (
          <li key={row.id}>{row.linkFaults.join(' ')}{' '}
            <RemoveLinks {...{ row, workspace, refresh }} />{' '}
            <button onClick={() => go({ tab: 'list', item: row.id, target: '' })}>Open {row.code ?? row.id}</button></li>
        ))}
      </ul>
      {rows.length > 5 && <p>And {rows.length - 5} more. Each one says so when it is opened.</p>}
    </div>
  );
}
