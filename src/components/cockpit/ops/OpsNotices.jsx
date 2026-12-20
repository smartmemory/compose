import React from 'react';

/** One muted line under the content. Legacy responses carry only the count. */
export default function OpsNotices({ count, lane, details }) {
  if (!count) return null;
  return (
    <details className="text-xs text-muted-foreground" data-testid="ops-notices">
      <summary className="cursor-pointer">{count} data-quality notes from the builder</summary>
      {Array.isArray(details) && details.length === count && (
        <ol className="mt-2 list-decimal space-y-1 pl-5 [overflow-wrap:anywhere]">
          {details.map((note,i) => <li key={i}>{note || 'Notice text unavailable'}</li>)}
        </ol>
      )}
      <p className="mt-1">
        For the latest {lane} plan, open the{' '}
        <a className="underline" href={`/ops-status/${encodeURIComponent(lane)}/status.html`} target="_blank" rel="noopener noreferrer">Builder page</a>.
      </p>
    </details>
  );
}
