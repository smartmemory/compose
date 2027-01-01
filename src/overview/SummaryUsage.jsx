// How many automatic summary calls this project has used today on this computer, beside Monitor's work list. Read from
// the existing status route whenever the work list is read again, so there is no timer of its own.
import React, { useEffect, useState } from 'react';
import { wsFetch } from '../lib/wsFetch.js';

const STATUS_URL = '/api/efforts/summaries/status';
const WHOSE = 'Automatic summary calls for this project on this computer';
const isCount = (n) => Number.isFinite(n) && n >= 0;

/** The sentence for one status reading; null stands for a status that could not be read, which shows no number. */
export function usageText(status) {
  const { passesToday: used, cap, enabled } = status ?? {};
  if (!isCount(used) || !isCount(cap)) return WHOSE + ': not known, their status could not be read.';
  const titles = 'changed work shows its source titles';
  if (enabled === false) return `${WHOSE}: turned off, ${used} used today. Changed work shows its source titles.`;
  const count = `${WHOSE}: ${used} of ${cap} used today.`;
  if (cap === 0) return `${count} The limit is 0, so none are made. Changed work shows its source titles.`;
  if (used >= cap) return `${count} The limit is reached: ${titles} until midnight Singapore time.`;
  return `${count} At ${cap}, ${titles} until midnight Singapore time.`;
}

/** `reading` is the time of the work list's reading. Mount it with the workspace as its key: a count is one project's. */
export function SummaryUsage({ workspaceId, reading }) {
  const [read, setRead] = useState(null);
  useEffect(() => {
    if (!workspaceId) return undefined;
    let current = true;
    wsFetch(STATUS_URL, { headers: { 'X-Compose-Workspace-Id': workspaceId } })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then((status) => current && setRead({ status }))
      .catch((error) => {
        console.warn('[overview] WARNING the summary call status could not be read (' + error.message + '): no count shows');
        if (current) setRead({ status: null });
      });
    return () => { current = false; };
  }, [workspaceId, reading]);
  return read && <p className="muted" data-testid="summary-usage">{usageText(read.status)}</p>;
}
