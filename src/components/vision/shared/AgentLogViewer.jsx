import React, { useState, useEffect, useRef, useCallback } from 'react';
import { wsFetch } from '../../../lib/wsFetch.js';

/**
 * AgentLogViewer — polls GET /api/agent/:id and displays output + stderr.
 * Auto-scrolls unless user has scrolled up.
 */
function AgentLogViewer({ agentId, attemptId, status }) {
  const [problem, setProblem] = useState(null);
  const [output, setOutput] = useState('');
  const [stderr, setStderr] = useState('');
  const containerRef = useRef(null);
  const userScrolledUp = useRef(false);

  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    userScrolledUp.current = el.scrollTop + el.clientHeight < el.scrollHeight - 20;
  }, []);

  // Auto-scroll to bottom on output change unless user scrolled up
  useEffect(() => {
    const el = containerRef.current;
    if (el && !userScrolledUp.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [output, stderr]);

  // Poll agent output
  useEffect(() => {
    if (!agentId) return;

    let active = true;
    let timer;
    const doFetch = async () => {
      try {
        const res = await wsFetch('/api/agent/' + encodeURIComponent(agentId));
        if (!res.ok) throw new Error('Output unavailable');
        const data = await res.json();
        if (!active) return;
        if (data.agentId !== agentId || data.attemptId !== attemptId) {
          setProblem('Output belongs to a different attempt.');
          return;
        }
        setProblem(null);
        setOutput(data.output ?? '');
        setStderr(data.stderr ?? '');
      } catch {
        if (active) setProblem('Output unavailable for this attempt.');
      }
      if (active && status === 'running') timer = setTimeout(doFetch, 2000);
    };
    doFetch();
    return () => { active = false; clearTimeout(timer); };
  }, [agentId, attemptId, status]);

  if (problem) return <p role="status" className="text-xs">{problem}</p>;
  const isEmpty = !output && !stderr;
  const isRunning = status === 'running';

  return (
    <div>
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="overflow-auto max-h-[300px] rounded bg-muted/30 p-2"
      >
        {isEmpty ? (
          <p className="text-[10px] font-mono text-muted-foreground italic">
            {isRunning ? 'Waiting for output...' : 'No output'}
          </p>
        ) : (
          <>
            {output && (
              <pre className="text-[10px] font-mono text-muted-foreground whitespace-pre-wrap break-all m-0">
                {output}
              </pre>
            )}
            {stderr && (
              <div className="mt-2">
                <span className="text-[10px] font-mono font-medium text-destructive">stderr</span>
                <pre className="text-[10px] font-mono text-destructive whitespace-pre-wrap break-all m-0 mt-0.5">
                  {stderr}
                </pre>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default React.memo(AgentLogViewer);
