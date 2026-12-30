import React, { useState } from 'react';
import { wsFetch } from '../../../lib/wsFetch.js';

export async function post(workspace, path, body) {
  const response = await wsFetch('/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Compose-Workspace-Id': workspace },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => {
    throw Error('Unexpected server response (HTTP ' + response.status + '). Check history before retrying.');
  });
  if (data.detail) console.error('[roadmap] ' + path + ':', data.detail);
  if (!response.ok) throw Object.assign(Error(data.error || 'Could not confirm the operation. Check history before retrying.'),
    { notSubmitted: data.notSubmitted === true, status: response.status });
  return data;
}

// Keep the submitted envelope while a receipt may be outstanding. An exact retry cannot apply twice.
export function useCommand() {
  const [state, set] = useState({});
  const submitting = React.useRef(false);
  async function run(fn) {
    if (submitting.current) return;
    submitting.current = true;
    set((prev) => ({ ...prev, busy: true, error: null }));
    try {
      set(await fn());
    } catch (err) {
      set((prev) => ({ ...prev, busy: false, error: err.message }));
    } finally {
      submitting.current = false;
    }
  }
  return [state, run, () => set({})];
}
