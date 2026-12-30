import React, { useId } from 'react';
import { LIFECYCLE_PHASE_LABELS } from '../vision/constants.js';
import { SCOPE_LABELS, SECTION_SCOPES, settingAffects } from '../../../lib/settings-fields.js';

/** settingsParts.jsx: the pieces every part of the Settings page is made of, and the words for one value. */

// 1. Words

const NAMES = {
  'iterations.review.maxIterations': 'Review max iterations',
  'iterations.coverage.maxIterations': 'Coverage max iterations',
  'models.interactive': 'Model for agent sessions',
  'models.agentRun': 'Model for agent runs',
  'models.summarizer': 'Model for summaries',
  'capabilities.enforcement': 'Capability enforcement',
  'budget.at_ceiling': 'When a feature reaches its limit',
  'delivery.tests': 'Tests before merge',
  'ui.theme': 'Theme',
  'ui.density': 'Density',
  'ui.textSize': 'Text size',
  'ui.contrast': 'Contrast',
  'ui.motion': 'Motion',
  'ui.defaultView': 'Default view',
};
const ORIGINS = { saved: 'Saved in this project', default: 'Default', environment: 'Set where Compose was started', browser: 'From this browser' };

export function settingName(path) {
  if (NAMES[path]) return NAMES[path];
  const [section, ...rest] = path.split('.');
  if (section === 'policies') return `${LIFECYCLE_PHASE_LABELS[rest[0]] || rest[0]} policy`;
  return path;
}

export const settingWord = (value) => (value === null || value === undefined ? 'No policy set' : String(value));

/** Said above the button that would replace a value somebody saved while this one was being chosen. */
export function MovedUnder({ moved }) {
  if (!moved.length) return null;
  return (
    <p role="alert" className="mt-1.5 text-xs text-foreground">
      Changed in another window while you were choosing: {moved.map(([name, value]) => `${name} is now ${value}`).join(', ')}. If you go on, your choice replaces it.
    </p>
  );
}

/** Where a value comes from. A read without it says so. */
export function originWord(settings, path) {
  return ORIGINS[settings.fields?.[path]?.origin] ?? 'Origin unknown';
}

// 2. Layout

export const CONTROL = 'h-8 text-xs rounded-md border border-input bg-background text-foreground px-2 py-1';

export function Section({ title, scope, children }) {
  return (
    <section className="mb-7" aria-label={title}>
      <h3 className="mb-2 flex flex-wrap items-baseline gap-x-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
        {scope && <span className="rounded border border-border px-1.5 text-[10px] font-medium normal-case tracking-normal" data-testid="setting-scope">{SCOPE_LABELS[scope]}</span>}
      </h3>
      {children}
    </section>
  );
}

/**
 * One value: its name, its control, where it comes from and what it affects. `children` gets the ids for the control.
 * `origin` replaces the one of the read, `note` is one more line, `affects={false}` when the section already says it.
 */
export function Field({ settings, path, label, origin, note, error, affects = true, children }) {
  const id = useId();
  const meta = `${id}-meta`;
  const scope = SCOPE_LABELS[settings.fields?.[path]?.scope ?? SECTION_SCOPES[path.split('.')[0]]];
  return (
    <div className="grid gap-x-4 gap-y-0.5 border-t border-border py-2 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_auto]" data-testid={`setting-${path}`}>
      <label htmlFor={id} className="self-center text-sm text-foreground">{label ?? settingName(path)}</label>
      <div className="min-w-0 sm:row-span-2">{children({ id, 'aria-describedby': meta, ...(error ? { 'aria-invalid': true } : {}) })}</div>
      <div id={meta} className="min-w-0 text-[11px] text-muted-foreground">
        <span>{scope} · {origin ?? originWord(settings, path)}</span>
        {affects && settingAffects(path) && <span className="block">{settingAffects(path)}</span>}
        {note && <span className="block">{note}</span>}
        {error && <span role="alert" className="block text-destructive">{error}</span>}
      </div>
    </div>
  );
}
