// Flow's time-scoped, read-only activity view. The map, list and attempt
// details all take their evidence from the same selected prefix.
import React, { useEffect, useState } from 'react';
import { Radio, TriangleAlert } from 'lucide-react';
import ExpandVisual from '../components/ExpandVisual.jsx';
import { usePlayback } from './activity/usePlayback.js';
import { useActivity, useVisible } from './activity/useActivity.js';
import { returnToMap, updateFlow, visitFlow, recent } from './activity/visit.js';
import { ActivityMap } from './activity/ActivityMap.jsx';
import { Controls } from './activity/Controls.jsx';
import { Evidence, EventList, AttemptLane, Waiting } from './activity/ActivityEvents.jsx';
import { Timeline, stamp } from './activity/Timeline.jsx';
import './activity/activity.css';

export default function ActivityReplay({ visit, hidden, handoffs, show }) {
  const { workspace } = visit;
  const [{ from, until }] = useState(() => ({ from: visit.from, until: visit.until }));
  const [live, setLive] = useState(() => !!history.state?.flowView?.startLive);
  const [search, filter] = useState(() => history.state?.flowView?.search || '');
  const visible = useVisible() && !hidden;
  const read = useActivity(workspace, from, until, live, visible);
  const index = read.data?.index;
  const freeze = () => setLive(false);
  useEffect(() => { updateFlow({ startLive: false }); }, []);
  useEffect(() => { updateFlow({ search }); }, [search]);
  useEffect(() => { if (!visible) freeze(); }, [visible]);
  return <section className="activity-replay" aria-label="Activity Replay" data-visual="panel">
    <ExpandVisual name="Activity map" />
    {!visit.inspect && <Controls {...read} range={index ?? visit} workspace={workspace} live={live} freeze={freeze}
      follow={() => !live && visitFlow(workspace, recent(until - from), { live: true })} search={search} filter={filter} />}
    {read.fault && <p role="alert" className="caution">{read.fault} {index && 'Showing the last reading from ' + stamp(read.data.readAt) + '.'}
      <button disabled={read.busy} onClick={() => read.refresh()}>Retry</button></p>}
    {visit.inspect && !index && <button onClick={() => returnToMap(visit)}>Back to Activity</button>}
    {!index && read.busy && <p role="status">Reading activity and checking receipts…</p>}
    {index && <ActivityBody {...{ index, visit, search, filter, visible, live, freeze, show, handoffs }} data={read.data} />}
  </section>;
}

function ActivityBody({ index, visit, search, filter, visible, live, freeze, data, show, handoffs }) {
  const { frame, selected, transfer, missing, cursor, last, position, playing, speed, changeSpeed, toggle, seek, select, inspect } =
    usePlayback({ index, visit, visible, live, freeze, search });
  if (visit.inspect) return <AttemptLane {...{ index, position, show, handoffs }} row={selected}
    close={() => returnToMap(visit)} />;
  return <>
    <div className="activity-health">
      <span><Radio /> Workspace · {visit.workspace} · {live ? 'Live' : 'Replay'} · Read {stamp(data.readAt)}</span>
      {data.status === 'stale' && <span className="held">Last launch reading is stale</span>}
      {data.coverage !== 'complete' && <span><TriangleAlert /> Partial coverage{data.unverified > 0 &&
        ' · ' + data.unverified.toLocaleString() + ' unverified observations excluded'}</span>}
      <b>{frame.waits} waiting{search ? ' in results' : data.coverage !== 'complete' || data.status === 'stale' ? ' in this reading' : ''}</b>
    </div>
    {((cursor && position < 0) || missing) && <p className="caution" role="alert">The selected event is unavailable in this reading.
      <button onClick={() => seek(Math.max(0, position))}>Return to interval</button></p>}
    <Timeline {...{ index, position, seek, speed, changeSpeed, playing, live }}
      play={toggle} />
    {last < 0 ? <div className="activity-empty">
      <h2>{data.coverage === 'complete' ? 'No recorded events in this interval' : 'No confirmed events in the available sources'}</h2>
      <button onClick={() => visitFlow(visit.workspace, recent(30 * 86_400_000))}>Look back 30 days</button>
    </div> : <div className="activity-columns">
      <div>
        <ActivityMap frame={frame} selected={selected} choose={select} pulse={live || playing} filtered={!!search} />
        {search && !frame.events.length && <button onClick={() => filter('')}>Clear filter</button>}
        <Waiting rows={frame.waiting} chosen={selected} choose={select} />
        <TransferList transfers={frame.transfers} choose={select} />
      </div>
      <div className="activity-side">
        <Evidence row={selected} inspect={inspect} transfer={transfer} />
        <EventList index={index} events={frame.events} chosen={selected} choose={select} />
      </div>
    </div>}
  </>;
}

function TransferList({ transfers, choose }) {
  if (!transfers.length) return null;
  return <div className="activity-transfers">
    <h3>Handoffs</h3>
    {transfers.map(t => <button key={t.key} onClick={() => choose(t.last.id)}>
      <span>{t.last.sender} → {t.last.recipient}</span>
      <strong>{t.last.work.work}</strong>
      <span data-kind={t.kind}>{t.accepted ? 'Accepted' : t.delivered ? 'Delivered · acceptance unconfirmed' : 'Sent · delivery unconfirmed'}</span>
    </button>)}
  </div>;
}
