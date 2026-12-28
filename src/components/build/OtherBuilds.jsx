import React, { useMemo, useState } from 'react';
import { isTerminalBuildStatus, LIMIT_REACHED } from '../../lib/pipeline-steps.js';
import { sameBuild, stopBuild, stopQuestion } from '../../lib/stopBuild.js';
import { pairLinkBackTo } from '../../lib/wsFetch.js';
import { useConfirm } from '../ui/DialogProvider.jsx';
import { useVisionStore } from '../vision/useVisionStore.js';

const NONE = [];

/** The builds at work beside the one that started last, which the page shows itself. */
export function useOtherBuilds() {
  const others = useVisionStore((s) => s.otherBuilds) ?? NONE;
  const shown = useVisionStore((s) => s.activeBuild);
  return useMemo(() => others.filter((build) => !isTerminalBuildStatus(build.status) && !sameBuild(build, shown)), [others, shown]);
}

function stateWords(build, waiting) {
  if (build.status === 'stopping') return 'stopping';
  if (waiting) return 'waiting for your approval';
  return build.status === LIMIT_REACHED ? 'stopped at its limit' : build.status;
}

function OtherBuild({ build, waiting }) {
  const confirm = useConfirm();
  const refresh = useVisionStore((s) => s.refreshBuilds);
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState(null); // { text, notPaired } of a stop that failed

  const stop = async () => {
    if (!await confirm(stopQuestion(build.featureCode))) return;
    setAsking(true);
    setRefused(null);
    const answer = await stopBuild(build);
    setAsking(false);
    if (!answer.ok) setRefused(answer);
    refresh?.();
  };

  return (
    <li data-testid="other-build" data-feature={build.featureCode} className="px-3 py-2 rounded-lg border border-blue-500/20 bg-blue-500/5 text-[11px]">
      <div className="flex items-center gap-2">
        <span className="flex-1 min-w-0">
          <span className="text-blue-400 font-medium break-all">Also running: {build.featureCode}</span>
          <span className="text-muted-foreground ml-2">
            {stateWords(build, waiting)}
            {Number.isFinite(build.stepNum) && Number.isFinite(build.totalSteps) && ` · step ${build.stepNum}/${build.totalSteps}`}
            {build.currentStepId && ` · ${build.currentStepId}`}
          </span>
        </span>
        <button
          type="button"
          onClick={stop}
          disabled={asking}
          aria-label={`Stop the build of ${build.featureCode}`}
          className="shrink-0 px-2 py-0.5 rounded border border-red-500/30 text-[10px] text-red-400 hover:bg-red-500/10 disabled:opacity-60"
        >
          {asking ? 'Stopping…' : build.status === 'stopping' ? 'Stop again' : 'Stop build'}
        </button>
      </div>
      {refused && (
        <p role="alert" className="mt-1 text-destructive">{refused.text}{refused.notPaired && (
          <> <a className="underline" href={pairLinkBackTo(window.location.pathname + window.location.search)}>Pair this browser</a></>
        )}</p>
      )}
    </li>
  );
}

/** One row with a Stop for each of them; nothing when there is none. */
export default function OtherBuilds({ className = '' }) {
  const builds = useOtherBuilds();
  const gates = useVisionStore((s) => s.gates) ?? NONE;
  if (!builds.length) return null;
  return (
    <ul aria-label="Other builds at work" className={`space-y-1 ${className}`}>
      {builds.map((build) => (
        <OtherBuild
          key={build.flowId ?? `${build.featureCode} ${build.startedAt}`}
          build={build}
          waiting={gates.some((gate) => gate.status === 'pending' && gate.flowId && gate.flowId === build.flowId)}
        />
      ))}
    </ul>
  );
}
