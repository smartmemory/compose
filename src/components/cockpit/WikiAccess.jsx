import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createWikiDataClient } from '../../lib/clients/wiki.js';

// Each boundary lives for one Compose project, Wiki grant and frame origin.
// A refusal unmounts cached results, suggestions, selected excerpts and the frame together.
export default function WikiAccess({ workspace, projectId, client, children }) {
  const [failure, setFailure] = useState(null);
  const [checking, setChecking] = useState(false);
  const generation = useRef(0);
  const denied = useCallback(() => {
    generation.current++;
    setChecking(false);
    setFailure('Wiki access is unavailable for this project.');
  }, []);
  const data = useMemo(() => client ?? createWikiDataClient({ onDenied: denied, projectId }), [client, denied, projectId]);
  const recheck = useCallback(async () => {
    if (!workspace) return;
    const attempt = ++generation.current;
    setChecking(true);
    try {
      const identity = await data.identity();
      if (generation.current !== attempt) return;
      if (!identity?.workspaces?.includes(workspace)) return denied();
      setFailure(null);
    } catch {
      if (generation.current === attempt) setFailure('Could not confirm Wiki access. Check the connection and try again.');
    } finally {
      if (generation.current === attempt) setChecking(false);
    }
  }, [data, denied, workspace]);

  useEffect(() => {
    if (!workspace) return;
    const visible = () => { if (document.visibilityState === 'visible') recheck(); };
    document.addEventListener('visibilitychange', visible);
    return () => {
      generation.current++;
      document.removeEventListener('visibilitychange', visible);
    };
  }, [workspace, recheck]);

  if (failure) return <div className="p-4 text-sm" data-testid="wiki-access">
    <p role="alert">{failure}</p>
    <button type="button" className="mt-3 underline" onClick={recheck} disabled={checking}>
      {checking ? 'Checking Wiki…' : 'Retry Wiki'}
    </button>
  </div>;
  return <div className="h-full min-h-0">
    {checking && <p role="status" className="p-3 text-sm">Checking Wiki access…</p>}
    <div className="h-full min-h-0" hidden={checking}>{children(data)}</div>
  </div>;
}
