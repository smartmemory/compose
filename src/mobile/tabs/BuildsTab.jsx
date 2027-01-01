import { buildOutcome } from '../../components/build/BuildReview.jsx';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StartReceipts } from '../../components/LaunchRecovery.jsx';
import { useStartReceipts } from '../../lib/startReceipts.js';
import { isTerminalBuildStatus } from '../../lib/pipeline-steps.js';
import BuildCard from '../components/BuildCard.jsx';
import BuildDetailView from '../components/BuildDetailView.jsx';
import BuildHistoryList from '../components/BuildHistoryList.jsx';
import StartBuildSheet from '../components/StartBuildSheet.jsx';
import StopFailure from '../components/StopFailure.jsx';
import { stopFailure, stopFailureText, TOO_LATE } from '../components/stopWords.js';
import Toast from '../components/Toast.jsx';
import ConnectionNotice from '../components/ConnectionNotice.jsx';
import { useBuildHistory } from '../hooks/useBuildHistory.js';
import { attemptOfBuild, sameBuild, stopQuestion } from '../../lib/stopBuild.js';
import { useConfirm } from '../../components/ui/DialogProvider.jsx';
import { notLoadedWords } from '../../lib/sourceWords.js';
import BuildFolders from '../../components/build/BuildFolders.jsx';
import { withWork } from '../../lib/buildWork.js';
import { buildLabel } from '../../lib/buildDisposition.js';
import { useBuildWork } from '../../lib/useBuildWork.js';

const NONE = [];

/**
 * BuildsTab — receives active/loading/error/offline/asOf/startBuild/abortBuild from the shell (MobileApp).
 * Uses isTerminalBuildStatus from shared lib (covers both 'complete' and 'completed').
 */
export default function BuildsTab({ active, others = NONE, loading, error, offline = false, asOf = null, startBuild, abortBuild }) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheet, setSheet] = useState(0); // a closed sheet is done: the next one is a new one, whatever the first still waits for
  const sent = useRef(null); // the start this sheet sent, until its build is shown
  const [detail, setDetail] = useState(null); // the build whose page is open
  const [aborting, setAborting] = useState(null); // the build that is being stopped
  const [toast, setToast] = useState(null);
  const confirm = useConfirm();
  const { rows: starts } = useStartReceipts();

  const { builds, damaged, loading: histLoading, error: histError } = useBuildHistory({ active, others, offline });

  const { work } = useBuildWork();

  const hasActive = !!(active && active.featureCode && !isTerminalBuildStatus(active.status));

  const running = [...(hasActive ? [active] : []), ...others.filter((build) => !sameBuild(build, active))];
  const asItIsNow = (build) => [active, ...others].find((other) => sameBuild(other, build)) ?? null;
  const opened = withWork(asItIsNow(detail), work);

  const closeSheet = useCallback(() => {
    sent.current = null;
    setSheetOpen(false);
    setSheet((n) => n + 1);
  }, []);

  // The answer to a start comes when the build has ended. The sheet must not stand before the build that long.
  useEffect(() => {
    const start = sent.current;
    if (start && hasActive && active.featureCode === start.featureCode && active.startedAt !== start.before) closeSheet();
  }, [active, hasActive, closeSheet]);

  const handleStart = useCallback(async (request) => {
    const { featureCode } = request;
    const start = { featureCode, before: hasActive && active.featureCode === featureCode ? active.startedAt : null };
    sent.current = start;
    try {
      const result = await startBuild(request);
      const outcome = buildOutcome(result, featureCode, 'Build started for ' + featureCode);
      setToast({ kind: outcome.failed ? 'error' : 'ok', message: outcome.message });
    } catch (err) {
      // A lost answer is said in the sheet, beside the receipt of that start.
      if (!err?.lost) setToast({ kind: 'error', message: err?.message || 'Failed to start build' });
      throw err;
    } finally {
      if (sent.current === start) sent.current = null;
    }
  }, [startBuild, active, hasActive]);

  const handleAbort = useCallback(async (build) => {
    const { featureCode } = build;
    const attempt = attemptOfBuild(build); // the one the question was about, whatever is shown when it is answered
    if (!await confirm(stopQuestion(featureCode))) return;
    setAborting(build);
    try {
      const result = await abortBuild({ featureCode, attempt });
      if (result?.ok !== true && !(result?.ok === undefined && result?.aborted === true)) {
        throw Object.assign(new Error(result?.message || result?.reason || 'Stop was not confirmed'), { data: result });
      }
      setToast({ kind: 'ok', message: `Aborted ${featureCode}` });
      setDetail(null);
    } catch (err) {
      const message = TOO_LATE.has(err?.data?.reason) ? `${featureCode} was not stopped. ${err.message}` : `Could not confirm stop for ${featureCode}. ${err?.message || 'Refresh and check the build.'}`;
      setToast({ kind: 'error', message, build, stop: stopFailure(err, build, message) });
      throw err;
    } finally {
      setAborting(null);
    }
  }, [abortBuild, confirm]);

  return (
    <section data-testid="mobile-tab-builds" className="m-builds-tab">
      <div className="m-section">
        <h2 className="m-section-title">{running.length > 1 ? 'Current builds' : 'Current build'}</h2>
        {offline && <ConnectionNotice asOf={asOf} />}
        {loading ? (
          <div className="m-empty" data-testid="mobile-build-loading">Loading…</div>
        ) : offline && !asOf ? null : error && !offline ? (
          <div role="alert" className="m-empty" data-testid="mobile-build-error">{notLoadedWords('Could not load the current build.', error)}</div>
        ) : running.length ? running.map((build) => (
          <BuildCard
            key={build.flowId ?? `${build.featureCode} ${build.startedAt}`}
            active={build}
            onOpen={() => setDetail(build)}
            onAbort={() => handleAbort(build)}
            aborting={sameBuild(aborting, build)}
            offline={offline}
          />
        )) : (
          <div className="m-empty-state" data-testid="mobile-build-empty">
            <div className="m-empty-title">{offline ? 'No active build at that time' : 'No active build'}</div>
            <div className="m-empty-body">
              {active && isTerminalBuildStatus(active.status)
                ? `Last build: ${active.featureCode} (${buildLabel(withWork(active, work))})`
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

      {running.length > 0 && !loading && !error && !offline && (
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

      {!offline && <BuildFolders phone className="m-section" after={builds.length + ' ' + builds[0]?.completedAt} />}

      <div className="m-section" data-testid="mobile-build-history-section">
        <h2 className="m-section-title">History</h2>
        <BuildHistoryList builds={builds.map((build) => withWork(build, work))} damaged={damaged} loading={histLoading} error={histError} offline={offline} />
      </div>

      {(offline || !error) && <StartBuildSheet
        key={sheet}
        open={sheetOpen}
        offline={offline}
        onClose={closeSheet}
        onSubmit={handleStart}
      />}

      {opened && (offline || !error) && (
        <BuildDetailView
          active={opened}
          offline={offline}
          asOf={asOf}
          onClose={() => setDetail(null)}
          onAbort={() => handleAbort(opened)}
        />
      )}

      <Toast
        message={toast?.stop ? stopFailureText(toast.stop, asItIsNow(toast.build) ?? active) && <StopFailure failure={toast.stop} build={asItIsNow(toast.build) ?? active} /> : toast?.message}
        kind={toast?.kind}
        onDismiss={() => setToast(null)}
      />
    </section>
  );
}
