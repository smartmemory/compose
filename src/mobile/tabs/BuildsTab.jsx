import { buildOutcome } from '../../components/build/BuildReview.jsx';
import React, { useCallback, useState } from 'react';
import { StartReceipts } from '../../components/LaunchRecovery.jsx';
import { useStartReceipts } from '../../lib/startReceipts.js';
import { isTerminalBuildStatus } from '../../lib/pipeline-steps.js';
import BuildCard from '../components/BuildCard.jsx';
import BuildDetailView from '../components/BuildDetailView.jsx';
import BuildHistoryList from '../components/BuildHistoryList.jsx';
import StartBuildSheet from '../components/StartBuildSheet.jsx';
import { stopFailure, stopFailureText } from '../components/stopWords.js';
import Toast from '../components/Toast.jsx';
import ConnectionNotice from '../components/ConnectionNotice.jsx';
import { useBuildHistory } from '../hooks/useBuildHistory.js';
import { notLoadedWords } from '../../lib/sourceWords.js';

/**
 * BuildsTab — receives active/loading/error/offline/asOf/startBuild/abortBuild from the shell (MobileApp).
 * Uses isTerminalBuildStatus from shared lib (covers both 'complete' and 'completed').
 */
export default function BuildsTab({ active, loading, error, offline = false, asOf = null, startBuild, abortBuild }) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [aborting, setAborting] = useState(false);
  const [toast, setToast] = useState(null);
  const { rows: starts } = useStartReceipts();

  const { builds, loading: histLoading, error: histError } = useBuildHistory({ active, offline });

  const hasActive = !!(active && active.featureCode && !isTerminalBuildStatus(active.status));

  const handleStart = useCallback(async ({ featureCode, mode, description }) => {
    try {
      const result = await startBuild({ featureCode, mode, description });
      const outcome = buildOutcome(result, featureCode, 'Build started for ' + featureCode);
      setToast({ kind: outcome.failed ? 'error' : 'ok', message: outcome.message });
    } catch (err) {
      // A lost answer is said in the sheet, beside the receipt of that start.
      if (!err?.lost) setToast({ kind: 'error', message: err?.message || 'Failed to start build' });
      throw err;
    }
  }, [startBuild]);

  const handleAbort = useCallback(async ({ featureCode }) => {
    setAborting(true);
    try {
      const attempt = { flowId: active.flowId ?? null, pid: active.pid ?? null, startedAt: active.startedAt ?? null };
      const result = await abortBuild({ featureCode, attempt });
      if (result?.ok !== true && !(result?.ok === undefined && result?.aborted === true)) {
        throw Object.assign(new Error(result?.message || result?.reason || 'Stop was not confirmed'), { data: result });
      }
      setToast({ kind: 'ok', message: `Aborted ${featureCode}` });
      setDetailOpen(false);
    } catch (err) {
      const message = `Could not confirm stop for ${featureCode}. ${err?.message || 'Refresh and check the build.'}`;
      setToast({ kind: 'error', message, stop: stopFailure(err, active, message) });
      throw err;
    } finally {
      setAborting(false);
    }
  }, [abortBuild, active]);

  return (
    <section data-testid="mobile-tab-builds" className="m-builds-tab">
      <div className="m-section">
        <h2 className="m-section-title">Current build</h2>
        {offline && <ConnectionNotice asOf={asOf} />}
        {loading ? (
          <div className="m-empty" data-testid="mobile-build-loading">Loading…</div>
        ) : offline && !asOf ? null : error && !offline ? (
          <div role="alert" className="m-empty" data-testid="mobile-build-error">{notLoadedWords('Could not load the current build.', error)}</div>
        ) : hasActive ? (
          <BuildCard
            active={active}
            onOpen={() => setDetailOpen(true)}
            onAbort={handleAbort}
            aborting={aborting}
            offline={offline}
          />
        ) : (
          <div className="m-empty-state" data-testid="mobile-build-empty">
            <div className="m-empty-title">{offline ? 'No active build at that time' : 'No active build'}</div>
            <div className="m-empty-body">
              {active && isTerminalBuildStatus(active.status)
                ? `Last build: ${active.featureCode} (${active.status})`
                : 'Start a build to track progress here.'}
            </div>
            <button
              type="button"
              className="m-btn m-btn-primary"
              data-testid="mobile-build-start"
              disabled={offline}
              onClick={() => setSheetOpen(true)}
            >Start build</button>
          </div>
        )}

      </div>

      {hasActive && !loading && !error && !offline && (
        <div className="m-section">
          <button
            type="button"
            className="m-btn m-btn-sm"
            data-testid="mobile-build-start-secondary"
            onClick={() => setSheetOpen(true)}
          >Start another build</button>
        </div>
      )}

      {!sheetOpen && <StartReceipts rows={starts} className="m-section" />}

      <div className="m-section" data-testid="mobile-build-history-section">
        <h2 className="m-section-title">History</h2>
        <BuildHistoryList builds={builds} loading={histLoading} error={histError} offline={offline} />
      </div>

      {(offline || !error) && <StartBuildSheet
        open={sheetOpen}
        offline={offline}
        onClose={() => setSheetOpen(false)}
        onSubmit={handleStart}
      />}

      {detailOpen && (offline || !error) && active && (
        <BuildDetailView
          active={active}
          offline={offline}
          onClose={() => setDetailOpen(false)}
          onAbort={handleAbort}
        />
      )}

      <Toast
        message={toast?.stop ? stopFailureText(toast.stop, active) : toast?.message}
        kind={toast?.kind}
        onDismiss={() => setToast(null)}
      />
    </section>
  );
}
