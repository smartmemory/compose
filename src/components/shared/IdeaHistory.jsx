import React from 'react';

function when(at) {
  return at ? <time dateTime={at}>{new Date(at).toLocaleString('en-US')}</time> : 'date unknown';
}

const ended = { reopened: 'Reopened', killed: 'Killed' };

export default function IdeaHistory({ idea }) {
  return <>
    {idea.status === 'KILLED' && (
      <p>Killed · {idea.killedDate || 'date unknown'} · {idea.killedReason || 'No recorded reason'}</p>
    )}
    {idea.setAside && (
      <p>Set aside · {idea.setAside.date || 'date unknown'} · {idea.setAside.reason || 'reason unknown'}</p>
    )}
    {!!idea.setAsideHistory?.length && (
      <details style={{ fontSize: '0.8rem', overflowWrap: 'anywhere' }}>
        <summary style={{ cursor: 'pointer', paddingBlock: 6 }}>Set aside before ({idea.setAsideHistory.length})</summary>
        <ol>
          {idea.setAsideHistory.slice().reverse().map((entry, index) => (
            <li key={index} style={{ marginBottom: 8 }}>
              <div>{ended[entry.outcome] ?? 'Changed'} · {when(entry.endedAt)}</div>
              <div>Set aside · {when(entry.at)} · {entry.reason || 'reason unknown'}</div>
            </li>
          ))}
        </ol>
      </details>
    )}
    {!!idea.restorations?.length && (
      <details style={{ fontSize: '0.8rem', overflowWrap: 'anywhere' }}>
        <summary style={{ cursor: 'pointer', paddingBlock: 6 }}>Restoration history ({idea.restorations.length})</summary>
        <ol>
          {idea.restorations.slice().reverse().map((entry, index) => (
            <li key={index} style={{ marginBottom: 8 }}>
              <div>Restored · {when(entry.restoredAt)}</div>
              <div>Killed · {when(entry.killedAt)}</div>
              <div>{entry.reason || 'No recorded reason'}</div>
            </li>
          ))}
        </ol>
      </details>
    )}
  </>;
}
