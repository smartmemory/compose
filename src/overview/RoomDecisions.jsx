// The rail, drawer and Day share one reading. Key only the reader so a workspace
// switch never borrows a count and never remounts the work inside the frame.
import React, { createContext, useContext, useEffect, useState } from 'react';
import { useNotifySources } from '../components/cockpit/notify/useNotifySources.js';
import { waitingApprovals } from '../components/cockpit/notify/notifyLogic.js';
import { projectQuestions } from './monitor/personal.js';
import { useEfforts } from '../components/first/useEfforts.js';

const Reading = createContext(null);
export const useRoomDecisions = () => useContext(Reading);

function DecisionReader({ scope, publish }) {
  const { data, error, loading } = useEfforts();
  const notify = useNotifySources();
  const approvals = notify.loading ? null : waitingApprovals(notify.collected);
  const count = (projectQuestions(data)?.length ?? 0) + (approvals?.rows.length ?? 0);
  const partial = !!error || data?.sources?.asks?.ok === false || (!loading && data?.waiting == null) || !!approvals?.unread.length;
  useEffect(() => {
    publish({ scope, count, partial, loading });
  }, [scope, count, partial, loading, publish]);
  return null;
}

export function RoomDecisions({ scope, onPage, children }) {
  const [reading, publish] = useState(null);
  const current = scope && reading?.scope === scope ? reading : { loading: true };
  const value = scope ? { ...current, open: () => onPage('review') } : null;
  return (
    <Reading.Provider value={value}>
      {scope && <DecisionReader key={scope} scope={scope} publish={publish} />}
      {children}
    </Reading.Provider>
  );
}
