import React from 'react';

function when(at) {
  return at ? <time dateTime={at}>{new Date(at).toLocaleString('en-US')}</time> : 'date unknown';
}

export default function IdeaHistory({ idea }) {
  return <>
    {idea.status === 'KILLED' && (
      <p>Killed · {idea.killedDate || 'date unknown'} · {idea.killedReason || 'No recorded reason'}</p>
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
