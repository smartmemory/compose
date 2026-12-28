import EntityLink from '../shared/EntityLink.jsx';

const clock = (ms) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
/** The unit a wave step builds, as the wave file writes it: `BUILD unit=<ID> brief=<path>`. */
const unitOf = (step) => /^\s*BUILD\s+unit=([A-Za-z0-9][A-Za-z0-9._-]*)(?=\s|$)/.exec(step?.do ?? '')?.[1] ?? null;

/**
 * What a Stratum run says on its page about the other rooms (E-12): when it was read, and the units its steps build, each a link to
 * the unit's record. The step the room was opened at (`stepId`) is marked: the package's page keeps its own pick to itself.
 */
export default function StratumRunUnits({ run, stepId }) {
  const units = (run.steps ?? []).map((step) => ({ step: step.id, unit: unitOf(step) })).filter((u) => u.unit);
  return (
    <div className="basis-full flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-muted-foreground">
      {run.readAt && <time dateTime={new Date(run.readAt).toISOString()} data-testid="run-read-at">Read at {clock(run.readAt)}</time>}
      {units.length > 0 && (
        <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1" data-testid="run-units">
          Open the unit's record:
          {units.map(({ step, unit }) => (
            <span key={step} data-current={step === stepId ? '' : undefined} className={step === stepId ? 'font-semibold text-foreground' : undefined}>
              <EntityLink kind="unit" id={unit} className="text-sm" title={`built by step ${step}`} />{step === stepId && ' (this step)'}
            </span>
          ))}
        </span>
      )}
    </div>
  );
}
