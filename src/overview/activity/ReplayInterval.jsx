// Open the receipts for an interval without claiming that a unit's last
// timestamp is a handoff. The original chart owns its lane and project filter.
import React, { useEffect, useRef } from 'react';
import { History } from 'lucide-react';
import { useWorkspace } from '../../contexts/WorkspaceContext.jsx';
import { isRemoteMode } from '../../lib/wsUrl.js';
import { visitFlow } from './visit.js';
import { hourRange } from '../../../lib/flow-location.js';

export function ReplayInterval({ origin, from, until, children }) {
  const { workspace } = useWorkspace();
  const ref = useRef(null);
  const id = workspace?.id;
  const available = id && !isRemoteMode() && Number.isFinite(from) && Number.isFinite(until) && from < until;
  useEffect(() => {
    const marker = history.state?.replayReturn;
    if (!available || marker?.workspace !== id || marker?.origin !== origin) return;
    const { replayReturn, ...rest } = history.state;
    history.replaceState(rest, '');
    ref.current?.focus();
  }, [available, id, origin]);
  if (!available) return null;
  const open = () => {
    history.replaceState({ ...history.state, replayReturn: { workspace: id, origin } }, '');
    visitFlow(id, { from, until }, { origin });
  };
  return <button type="button" ref={ref} className="inline-flex items-center gap-1 text-xs rounded-md px-2 py-1 border border-border hover:bg-muted focus-visible:ring-2 focus-visible:ring-sky-400"
    title={'Open recorded workspace activity for ' + id + ' in this interval'} onClick={open}>
    <History size={14} aria-hidden="true" />{children}
  </button>;
}

export function ReplayDays({ data, day }) {
  const week = day === 'week';
  const start = { date: week ? data.days[0].date : day, start: '00:00' };
  const { from } = hourRange(start, data.offsetMin);
  return <ReplayInterval origin="Live work" from={from} until={from + (week ? data.days.length : 1) * 86_400_000}>
    {week ? 'Replay week' : 'Replay day'}
  </ReplayInterval>;
}
