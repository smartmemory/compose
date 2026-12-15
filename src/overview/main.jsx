// Separate local preview. The normal Compose entry point stays untouched.
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { wsFetch, setWorkspaceId } from '../lib/wsFetch.js';
import { model } from './model.js';
import { Overview } from './Overview.jsx';
import './overview.css';
import './details.css';

async function read(path) {
  const response = await wsFetch('/api/' + path, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(path + ' returned ' + response.status);
  return response.json();
}

function Preview() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  async function refresh() {
    setBusy(true);
    try {
      const { id } = await read('workspace');
      if (!id) throw new Error('Workspace unavailable');
      setWorkspaceId(id);
      const [a, f] = await Promise.allSettled([read('efforts'), read('fleet')]);
      if (a.status === 'rejected') throw a.reason;
      setData(model(id, a.value, f.value));
      setError(f.status === 'rejected' ? 'Fleet unavailable. Refresh to retry.' : '');
    } catch (e) {
      setError(
        e.name === 'TimeoutError' ? 'Compose did not respond in 15 seconds.' : 'Refresh failed. ' + e.message,
      );
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    refresh();
  }, []);
  if (!data)
    return (
      <main className="loading" role="status">
        {busy ? (
          'Reading the local Compose workspace…'
        ) : (
          <>
            {error} <button onClick={refresh}>Retry</button>
          </>
        )}
      </main>
    );
  return <Overview key={data.workspace} data={data} busy={busy} refresh={refresh} error={error} />;
}
createRoot(document.getElementById('root')).render(<Preview />);
