import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAgentStream } from '../../hooks/useAgentStream.js';
import { notLoadedWords } from '../../lib/sourceWords.js';
import { isTerminalBuildStatus } from '../../lib/pipeline-steps.js';
import { buildDisposition, buildLabel } from '../../lib/buildDisposition.js';
import { BuildCopy } from '../../components/build/BuildFolders.jsx';
import BuildStepsList from './BuildStepsList.jsx';
import ConnectionNotice from './ConnectionNotice.jsx';
import StopFailure from './StopFailure.jsx';
import { stopFailure, stopFailureText, stopWords } from './stopWords.js';

function eventLine(evt, idx) {
  if (typeof evt === 'string') return evt;
  if (evt?.type && evt?.message) {
    return `[${evt.type}] ${typeof evt.message === 'string' ? evt.message : JSON.stringify(evt.message)}`;
  }
  if (evt?.type) return `[${evt.type}] ${JSON.stringify(evt).slice(0, 240)}`;
  try { return JSON.stringify(evt); } catch { return `(unserializable #${idx})`; }
}

export default function BuildDetailView({ active, onClose, onAbort, offline = false, asOf = null }) {
  const featureCode = active?.featureCode;
  // Filter the SSE stream to events tied to this build's flow when possible.
  const { events, connected, error: streamError } = useAgentStream({ flowId: active?.flowId, enabled: Boolean(active?.flowId) });
  const bottomRef = useRef(null);
  const [aborting, setAborting] = useState(false);
  const [err, setErr] = useState(null);
  // 'steps' is the default; 'log' shows the SSE stream
  const [activeTab, setActiveTab] = useState('steps');

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [events.length, activeTab]);

  const handleAbort = useCallback(async () => {
    if (!featureCode) return;
    setAborting(true);
    setErr(null);
    try {
      await onAbort?.({ featureCode });
    } catch (ex) {
      setErr(stopFailure(ex, active));
    } finally {
      setAborting(false);
    }
  }, [active, featureCode, onAbort]);

  if (!active) return null;
  const words = stopWords(active.status || 'unknown', aborting, active.agentsLeft);
  const status = words.status;
  // Of a build that has ended the page says what History says: a finished run can still need a review.
  const ended = isTerminalBuildStatus(status);
  const label = ended ? buildLabel(active) : status;
  const mode = active.mode || 'feature';

  return (
    <div className="m-overlay m-build-detail" data-testid="mobile-build-detail" role="dialog" aria-modal="true">
      <header className="m-overlay-header">
        <div className="m-overlay-header-inner">
          <div className="m-overlay-title" title={featureCode}>{featureCode}</div>
          <span className="m-status-pill" data-status={ended ? buildDisposition(active) : status}>{offline ? `Last reading: ${label}` : label}</span>
          <span className="m-build-card-mode" data-mode={mode}>{mode}</span>
        </div>
        <div className="m-overlay-actions">
          {!ended && <button
            type="button"
            className="m-btn m-btn-danger m-btn-sm"
            disabled={aborting || offline}
            onClick={handleAbort}
            data-testid="mobile-build-detail-abort"
          >
            {words.button}
          </button>}
          <button
            type="button"
            className="m-btn m-btn-sm"
            onClick={onClose}
            data-testid="mobile-build-detail-close"
          >
            Close
          </button>
        </div>
      </header>
      {words.note && <div className="m-build-card-meta m-build-detail-note" role="status">{words.note}</div>}
      {offline && <div className="m-build-card-meta m-build-detail-note"><ConnectionNotice asOf={asOf} /></div>}
      {active.flowId && <div className="m-build-card-meta" style={{ overflowWrap: 'anywhere' }}>Run · {active.flowId}</div>}
      <BuildCopy build={active} className="m-build-copy" />

      {/* Steps / Log toggle */}
      <div className="m-build-detail-tabs">
        <button
          type="button"
          className={`m-build-detail-tab${activeTab === 'steps' ? ' is-active' : ''}`}
          data-testid="mobile-build-detail-tab-steps"
          aria-pressed={activeTab === 'steps'}
          onClick={() => setActiveTab('steps')}
        >
          Steps
        </button>
        <button
          type="button"
          className={`m-build-detail-tab${activeTab === 'log' ? ' is-active' : ''}`}
          data-testid="mobile-build-detail-tab-log"
          aria-pressed={activeTab === 'log'}
          onClick={() => setActiveTab('log')}
        >
          Log
        </button>
      </div>

      {activeTab === 'steps' ? (
        <div className="m-overlay-body">
          <BuildStepsList active={active} />
        </div>
      ) : (
        <div className="m-overlay-body m-agent-log">
          {!active.flowId && <div role="alert" className="m-agent-card-error">This build has no flow ID for its live log.</div>}
          {streamError && <div role="alert" className="m-agent-card-error">{notLoadedWords('Build log connection failed.', streamError.message, 'Close this build and open it again to try again.')}</div>}
          {active.flowId && !connected && !streamError && (
            <div role="status" className="m-empty">Connecting to build log…</div>
          )}
          {connected && events.length === 0 && <div className="m-empty">No live events yet.</div>}
          {events.map((e, i) => (
            <div key={i} className="m-agent-log-line">{eventLine(e, i)}</div>
          ))}
          <div ref={bottomRef} />
        </div>
      )}

      {stopFailureText(err, active) && <div className="m-agent-card-error"><StopFailure failure={err} build={active} /></div>}
    </div>
  );
}
