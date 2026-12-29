import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { wsFetch } from '../../../lib/wsFetch.js';

const reasons = {
  'graph-only': 'Legacy graph · unconfirmed',
  'roadmap-only': 'Roadmap and record disagree',
  'record-only': 'Feature record only',
  'invalid-record': 'Unreadable record',
  retired: 'Retired prerequisite',
  duplicate: 'Duplicate ID',
};

export function LinkReview({ row, open, index }) {
  if (!row.review?.length) return null;
  return (
    <div className="rr-inset">
      <strong className="rr-warn">Needs review</strong>
      <p>These possible prerequisites are excluded from the map and path calculation.</p>
      {row.review.map(({ id, reason }) => (
        <div key={id}>
          {index.byId.has(id) ? <button onClick={() => open(id)}>{id}</button> : <b>{id}</b>} · {reasons[reason]}
          {row.prerequisites?.includes(id) && ' · Checked at start'}
        </div>
      ))}
    </div>
  );
}

export function ExportRelationships({ workspace, data }) {
  const [status, setStatus] = useState('');
  async function download() {
    setStatus('Preparing…');
    try {
      const response = await wsFetch('/api/roadmap/reader/export?cut=' + encodeURIComponent(data.cut), {
        headers: { 'X-Compose-Workspace-Id': workspace },
      });
      if (!response.ok) throw new Error();
      const file = await response.json();
      if (file.revision !== data.revision || file.workspace !== workspace) throw new Error();
      const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'roadmap-' + file.revision.slice(0, 9) + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus('');
    } catch {
      setStatus('Export unavailable. Reload the roadmap.');
    }
  }
  return (
    <>
      <button
        disabled={status === 'Preparing…'}
        title="Download project-wide dependencies and review items as JSON"
        onClick={download}
      >
        <Download />
        Export links
      </button>
      <span role="status">{status}</span>
    </>
  );
}
