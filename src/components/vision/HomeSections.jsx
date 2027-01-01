import React from 'react';
import { buildDisposition, buildLabel } from '../../lib/buildDisposition.js';
import { Lightbulb, Zap, CircleDot } from 'lucide-react';
import { cn } from '@/lib/utils.js';
import { Button } from '@/components/ui/button.jsx';
import { useNavigation } from '@/lib/navigation.jsx';
import OtherBuilds, { useOtherBuilds } from '../build/OtherBuilds.jsx';
import { useVisionStore } from './useVisionStore.js';
import { damagedBuildsWords, notLoadedWords } from '../../lib/sourceWords.js';

/**
 * HomeSections — the project-wide sections of Home (COMP-AUDIT-18, design §4.2).
 * COMP-UI-DROP-FIRST-1 item 1: "Needs you", "In progress" and "Recently edited (done)" are gone. They listed Compose's
 * own roadmap items (and a fake "edited 1 minute ago" after the startup scan); the Roadmap view's filters list them.
 * Each section is hidden when empty. Data arrives through `sections`
 * (homeSectionsState.deriveHomeSections) and `copies` (one line about the build copies that need a person); nothing here fetches.
 */

function Section({ id, title, count, children }) {
  return (
    <section data-testid={`home-${id}`} className="space-y-2">
      <div className="flex items-center gap-2">
        <h3 className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">{title}</h3>
        {count > 0 && (
          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-400/15 text-amber-400 font-medium">{count}</span>
        )}
      </div>
      {children}
    </section>
  );
}

// COMP-UI-LINKS-2: a Row with no `onClick` is plain text, and `title` says why (a row that looks dead explains itself).
function Row({ icon, children, onClick, testId, trailing, title }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      data-testid={testId}
      title={title}
      className={cn(
        'flex w-full items-center gap-2 px-2 py-1.5 rounded text-left text-[11px] text-foreground',
        onClick && 'hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline focus-visible:outline-1 focus-visible:outline-blue-400 cursor-pointer transition-colors',
      )}
    >
      {icon}
      <span className="truncate flex-1 min-w-0">{children}</span>
      {trailing}
    </Tag>
  );
}

const NONE = [];

/** How an interrupted run goes on: a fix has a Resume of its own, a feature build goes on when it is started again. */
const GO_ON = {
  bug: 'To go on, open Launch in the header and choose Resume.',
  feature: 'To go on, start the build of this feature again.',
};

export default function HomeSections({
  sections, buildHistoryLoading, buildHistoryError, buildHistoryDamaged = 0, untriagedIdeas = 0,
  onSelect, onJumpToGate, onStopAgent, onNavigate, copies = null,
}) {
  const { running, interrupted = NONE, recentBuilds } = sections;
  const nav = useNavigation();
  const others = useOtherBuilds();
  const beside = useVisionStore((s) => s.otherBuilds) ?? NONE;
  // A build's feature code opens its feature when Compose holds it, else the Past builds list it came from.
  const openBuild = (code) => (nav?.canNavigate?.('feature', code) && nav.openFeature ? () => nav.openFeature(code) : (onNavigate ? () => onNavigate('build-history') : undefined));

  return (
    <div className="space-y-5" data-testid="home-sections">
      {interrupted.length > 0 && (
        <Section id="interrupted" title="Interrupted">
          {interrupted.map((build) => {
            // The Pipeline shows the latest build only.
            const open = beside.includes(build) ? openBuild(build.featureCode) : onNavigate && (() => onNavigate('pipeline'));
            return (
              <div key={build.flowId ?? build.featureCode}>
                <Row
                  testId="home-interrupted-row"
                  onClick={open || undefined}
                  title={open ? 'See how far it came' : undefined}
                  icon={<CircleDot className="w-3 h-3 shrink-0 text-amber-400" />}
                >
                  {build.mode === 'bug' ? 'Fix' : 'Build'} {build.featureCode}{build.task && build.task !== build.featureCode && `: ${build.task.split('\n')[0]}`}
                </Row>
                <p className="px-2 text-[11px] text-muted-foreground">Compose was closed while this ran. The finished steps are kept. {GO_ON[build.mode ?? 'feature']}</p>
              </div>
            );
          })}
        </Section>
      )}

      {(running.build || others.length > 0 || running.agents.length > 0) && (
        <Section id="running" title="Running now">
          <div className="space-y-0.5">
            {running.build && (
              <Row
                testId="home-build-row"
                onClick={onNavigate ? () => onNavigate('pipeline') : undefined}
                title={onNavigate ? 'Open the Pipeline' : 'No Pipeline view is available here'}
                icon={<Zap className="w-3 h-3 shrink-0 text-blue-400" />}
                trailing={(
                  <span className="text-[10px] text-muted-foreground tabular-nums shrink-0">
                    {running.waiting ? 'waiting for your approval' : running.build.currentStepId || running.build.currentStep || running.build.status || 'running'}
                    {running.build.stepNum && running.build.totalSteps ? ` · step ${running.build.stepNum}/${running.build.totalSteps}` : ''}
                  </span>
                )}
              >
                Build {running.build.featureCode || ''}
              </Row>
            )}
            <OtherBuilds />
            {running.agents.map(a => (
              <Row
                key={a.agentId}
                testId="home-agent-row"
                icon={<span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />}
                trailing={onStopAgent && (
                  <Button
                    variant="outline" size="sm"
                    className="h-5 text-[10px] px-2 shrink-0"
                    onClick={() => onStopAgent(a.agentId, a.attemptId)}
                    data-testid="home-agent-stop"
                  >
                    Stop
                  </Button>
                )}
              >
                {onNavigate ? (
                  <button
                    type="button"
                    onClick={() => onNavigate('sessions')}
                    title="Open Sessions"
                    data-testid="home-agent-link"
                    className="hover:underline focus-visible:underline focus-visible:outline focus-visible:outline-1 focus-visible:outline-blue-400 text-left"
                  >
                    {a.agentType || 'agent'}
                  </button>
                ) : (a.agentType || 'agent')}
              </Row>
            ))}
          </div>
        </Section>
      )}

      {copies}

      {(buildHistoryLoading || buildHistoryError || buildHistoryDamaged > 0 || recentBuilds.length > 0) && (
        <Section id="recent-builds" title="Recent builds">
          {buildHistoryLoading && <p role="status" className="text-xs text-muted-foreground">Loading recent builds…</p>}
          {buildHistoryError && <p role="alert" className="text-xs text-destructive">{notLoadedWords('Could not load recent builds.', buildHistoryError)}</p>}
          {!buildHistoryLoading && !buildHistoryError && buildHistoryDamaged > 0 && <p role="alert" className="text-xs text-destructive">{damagedBuildsWords(buildHistoryDamaged)}</p>}
          <div className="space-y-0.5">
            {!buildHistoryLoading && !buildHistoryError && recentBuilds.map((b, i) => (
              <Row
                key={`${b.featureCode}-${b.completedAt || i}`}
                testId="home-build-history-row"
                onClick={openBuild(b.featureCode)}
                title={openBuild(b.featureCode) ? undefined : 'No Past builds view is available here'}
                icon={<CircleDot className={cn('w-3 h-3 shrink-0', buildDisposition(b) === 'review' ? 'text-amber-400' : b.status === 'complete' ? 'text-emerald-400' : 'text-destructive')} />}
                trailing={<span className="text-[10px] text-muted-foreground shrink-0" title={b.roadmapNote || b.endNotes?.join(' ')}>{buildLabel(b)}{b.endNotes?.length > 0 && ', with notes'}</span>}
              >
                {b.featureCode || 'build'}
              </Row>
            ))}
          </div>
        </Section>
      )}

      {(untriagedIdeas === null || untriagedIdeas > 0) && (
        <Section id="ideas" title="Ideas">
          <Row
            testId="home-ideas-link"
            icon={<Lightbulb className="w-3 h-3 shrink-0 text-amber-400" />}
            onClick={() => onNavigate?.('ideabox')}
          >
            {untriagedIdeas === null ? 'The ideas could not be read' : `${untriagedIdeas} untriaged`}
          </Row>
        </Section>
      )}

      {/* COMP-UI-DROP-FIRST-1 item 2: the Fleet block (seats, Fable, Codex, dollars) is gone; the one seats card is on Day (audit #53). */}
    </div>
  );
}
