/**
 * PipelineRunnerFacts: what the selected step will run on (COMP-ROOM-FLEET, B-RC). Runner, account, model, tools
 * and limits, where each value comes from, and when it was looked up. Reads the SAVED file through
 * GET /api/pipeline/runners, starts nothing. An edit that is not saved yet is said, never guessed.
 */
import React, { useEffect, useState } from 'react';
import { wsFetch } from '../../lib/wsFetch.js';
import { useVisionStore } from './useVisionStore.js';

const ROWS = [
  ['runner', 'Runner'], ['account', 'Account'], ['protocol', 'Started through'], ['model', 'Model'], ['effort', 'Effort'],
  ['tools', 'Tools'], ['access', 'Files'], ['network', 'Network'], ['approval', 'Approval'],
];
const words = (value) => (Array.isArray(value) ? value.join(', ') : value);
const SMALL = 'text-[10px] text-muted-foreground';

/** The agents of a step as written, one per stage of a fan-out. */
function agentsOf(step) {
  const stages = step._extra?.fanout?.steps;
  return (Array.isArray(stages) ? stages : [step]).map((stage) => stage?.agent ?? null);
}

/** One lookup per file and saved version. An answer for another version is not shown. */
function useRunnerFacts(file, hash) {
  const [answer, setAnswer] = useState(null);
  useEffect(() => {
    if (!file) return undefined;
    let open = true;
    setAnswer(null);
    wsFetch(`/api/pipeline/runners?file=${encodeURIComponent(file)}`)
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json();
      })
      .then((data) => { if (open) setAnswer(data); })
      .catch((error) => {
        console.warn(`[PipelineRunnerFacts] lookup failed: ${error?.message}`);
        if (open) setAnswer({ failed: true });
      });
    return () => { open = false; };
  }, [file, hash]);
  return answer;
}

function Fact({ label, fact }) {
  const known = fact && fact.reason === undefined;
  const note = known
    ? `${fact.from.source}${fact.default === undefined ? '' : `, otherwise ${words(fact.default)}`}`
    : fact?.reason;
  return (
    <div className="grid grid-cols-[84px_minmax(0,1fr)] gap-2 border-t border-border/50 py-1">
      <dt className={SMALL}>{label}</dt>
      <dd className="text-xs text-foreground break-words">
        {known ? words(fact.value) : 'unknown'}{fact?.without?.length ? `, without ${fact.without.join(', ')}` : ''}
        {note && <span className={`block ${SMALL}`}>{note}</span>}
      </dd>
    </div>
  );
}

function Stage({ stage, title }) {
  return (
    <div>
      {title && <p className="text-xs text-foreground pt-1">{title}</p>}
      {stage.note && <p className={`${SMALL} pb-1`}>{stage.note}</p>}
      {stage.facts && <dl>{ROWS.map(([key, label]) => <Fact key={key} label={label} fact={stage.facts[key]} />)}</dl>}
    </div>
  );
}

function body({ answer, hash, stages, step }) {
  if (!answer) return 'Looking it up.';
  if (answer.failed) return 'unknown. It could not be looked up right now.';
  if (answer.why) return `unknown. ${answer.why}`;
  if (hash && answer.hash !== hash) return 'The saved workflow changed since you opened it. Open it again to see what this step runs on.';
  if (!stages || JSON.stringify(stages.map((stage) => stage.agent)) !== JSON.stringify(agentsOf(step))) {
    return 'Save the workflow to see what this step runs on.';
  }
  return stages.map((stage) => (
    <Stage key={stage.stage} stage={stage} title={stages.length > 1 ? `Part ${stage.stage + 1} of ${stages.length}` : null} />
  ));
}

export default function PipelineRunnerFacts({ step }) {
  const file = useVisionStore((s) => s.editorSpecFile);
  const hash = useVisionStore((s) => s.editorSpecHash);
  const flow = useVisionStore((s) => s.editorSelectedFlow);
  const answer = useRunnerFacts(file, hash);
  if (!file) return null;

  const flowFacts = answer?.flows && Object.hasOwn(answer.flows, flow) ? answer.flows[flow] : {};
  const stages = Object.hasOwn(flowFacts, step.id) ? flowFacts[step.id] : null;
  const content = body({ answer, hash, stages, step });
  const shown = Array.isArray(content);
  const version = (value) => `version ${value.slice(0, 10)}`;
  return (
    <section aria-label="Runs on" data-testid="runner-facts" className="flex flex-col gap-1">
      <h4 className="text-[10px] text-muted-foreground uppercase tracking-wider">Runs on</h4>
      {shown ? content : <p className={SMALL}>{content}</p>}
      {answer?.hash && (
        <p className={SMALL}>
          Saved file {file}, {version(answer.hash)}{hash && hash !== answer.hash ? `. You opened ${version(hash)}` : ''}.
        </p>
      )}
      {shown && stages.some((stage) => stage.facts) && (
        <p className={SMALL}>Looked up {new Date(answer.lookedUpAt).toLocaleTimeString()}. No agent was started for it.</p>
      )}
    </section>
  );
}
