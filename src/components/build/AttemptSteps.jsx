import React from 'react';
import { buildCostText, formatCost } from '../../lib/format-cost.js';
import './attempt-steps.css';

const count = (value, singular, plural = singular + 's') => Number.isSafeInteger(value) && value > 0
  ? value.toLocaleString('en-US') + ' ' + (value === 1 ? singular : plural) : null;

function elapsed(ms) {
  if (!Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return Math.round(ms) + 'ms';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return seconds + 's';
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? minutes + 'm ' + seconds % 60 + 's' : Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'm';
}

export function RunCost({ row }) {
  const amount = buildCostText(row);
  return <>Run cost · {amount}{row.usd_source === 'estimated' && amount !== 'Unknown' && ' · estimated'}</>;
}

// Compare step prices with one another, never with the run total. Checks
// and fixes outside this list can count toward the run's recorded spend.
export function AttemptSteps({ steps, summaries = false }) {
  const prices = steps.map(step => ['reported', 'estimated'].includes(step.usd_source)
    ? formatCost(step.cost_usd, { unknown: null }) : null);
  const largest = steps.reduce((max, step, i) => prices[i] ? Math.max(max, step.cost_usd) : max, 0);
  const priced = prices.some(Boolean);
  return <div className="attempt-steps">
    {!priced ? <small>Step costs unavailable.</small> :
      largest > 0 && <small>Bars compare step costs. The run may include other calls.</small>}
    <ol>
      {steps.map((step, i) => {
        const facts = [step.agent, elapsed(step.durationMs), count(step.tokens, 'token'),
          count(step.retries, 'retry', 'retries'), count(step.violationCount, 'violation')].filter(Boolean);
        return <li key={i} data-outcome={step.status}>
          <div className="attempt-line">
            <span><b>{step.id || 'Unnamed step'}</b> · {step.status || 'Unknown'}</span>
            {priced && <span>{prices[i] ? prices[i] + ' ' + step.usd_source : 'Cost unknown'}</span>}
          </div>
          {prices[i] && step.cost_usd > 0 && <div className="attempt-price-track" aria-hidden="true">
            <div className="attempt-price-bar" style={{ width: step.cost_usd / largest * 100 + '%' }} />
          </div>}
          {facts.length > 0 && <small>{facts.join(' · ')}</small>}
          {summaries && step.summary && <p className="whitespace-pre-wrap">{step.summary}</p>}
        </li>;
      })}
    </ol>
  </div>;
}
