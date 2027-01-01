// A limit checks the next step. The bar represents measured cost only.
import React from 'react';
import { PauseCircle } from 'lucide-react';
import { dollars, moneyText } from '../../../lib/budget-words.js';
import { LIMIT_REACHED } from '../../lib/pipeline-steps.js';

export function BudgetProgress({ money, attempt }) {
  const { ceiling, spend, atCeiling, reached } = money;
  const paused = attempt?.status === LIMIT_REACHED;
  const known = ceiling && Number.isFinite(spend.usd) && ['complete', 'at_least'].includes(spend.state);
  const ratio = known ? Math.min(100, 100 * spend.usd / ceiling.usd) : null;
  const partial = spend.state === 'at_least';
  const label = known ? moneyText(money).spend + ' of ' + dollars(ceiling.usd) : null;
  return (
    <div className="budget-progress space-y-1.5 text-xs" data-testid="budget-progress">
      {attempt && <p className="flex flex-wrap items-center gap-1.5 font-medium">
        {paused && <PauseCircle className="size-4" aria-hidden="true" />}
        <span className={paused ? 'budget-paused' : undefined}>{paused ? 'Paused at limit' : 'Build'}</span>
        <span className="min-w-0 break-all font-mono">{attempt.flowId || 'Run ID unavailable'}</span>
      </p>}
      {known && <>
        <div className="flex flex-wrap justify-between gap-1">
          <strong>{label}</strong>
          <span>{reached ? 'Limit reached' : partial ? 'Partial reading' : Math.floor(ratio) + '% measured'}</span>
        </div>
        <div className="budget-meter" data-reached={reached} data-partial={partial} role="meter" aria-label="Measured cost against limit"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={ratio} aria-valuetext={label}>
          <div style={{ width: ratio + '%' }} />
        </div>
      </>}
      {ceiling && <p className="text-muted-foreground">{atCeiling === 'stop'
        ? 'Stop holds the next step. Work already running can exceed this limit.'
        : 'Warn keeps work running when the limit is reached.'}</p>}
    </div>
  );
}
