import React from 'react';
import { seatRows } from '../../../overview/seats.js';
import { stamp } from './model.js';

function WindowReading({ value, name }) {
  const { left, issue, observedAt, resetsAt, idle, stream, source } = value;
  return (
    <div className="ex-window">
      <small>{name} left</small>
      {source && <small>{source}</small>}
      {left == null ? (
        <strong>Unavailable</strong>
      ) : (
        <>
          <span className="ex-meter">
            <meter min="0" max="100" value={left} aria-label={name + ' remaining'} /> {left}%
          </span>
          <small className={issue || !observedAt ? 'rr-warn' : ''}>
            {issue && 'Last known · ' + issue + ' · '}
            {observedAt ? 'Read ' + stamp(observedAt) : 'Sample time unknown'}
          </small>
          <small>{idle ? 'Idle' : resetsAt ? 'Resets ' + stamp(resetsAt) : 'Reset unknown'}</small>
        </>
      )}
      {stream && (
        <small className={stream.disagrees ? 'rr-warn' : ''}>
          {stream.source} · {stream.left == null ? 'Unavailable' : stream.left + '% left'} ·{' '}
          {stream.observedAt ? stamp(stream.observedAt) : 'Sample time unknown'}
          {stream.resetsAt && ' · Resets ' + stamp(stream.resetsAt)}
        </small>
      )}
    </div>
  );
}

export function QuotaDetail({ bars }) {
  const rows = seatRows(bars);
  return (
    <details className="ex-quotas">
      <summary>Seat allowances · {rows ? rows.active.length + ' listed' : 'Unavailable'}</summary>
      <p>Five-hour and weekly quotas are measured separately. The launcher chooses a seat at dispatch.</p>
      {rows?.active.map((s) => (
        <section aria-label={s.title} key={s.key}>
          <div>
            <strong>{s.title}</strong>
            {s.label && <small>{s.label}</small>}
            {s.why && <small className="rr-warn">{s.why}</small>}
          </div>
          <WindowReading name="5h" value={s.fiveH} />
          <WindowReading name="7d" value={s.sevenD} />
        </section>
      ))}
      {!!rows?.retired.length && <small>Retired · {rows.retired.map((s) => s.title).join(', ')}</small>}
    </details>
  );
}
