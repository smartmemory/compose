import React, { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button.jsx';
import { CONTRASTS, DENSITIES, DISPLAY_KEYS, MOTIONS, TEXT_SIZE, THEMES } from '../../../lib/settings-fields.js';
import { browserTextSize, displayOf, lookOf, sameDisplay, useSystemDark } from '../../lib/projectDisplay.js';
import DisplaySample from './DisplaySample.jsx';
import { CONTROL, Field, MovedUnder, Section, settingName } from './settingsParts.jsx';
import useMovedUnder from './useMovedUnder.js';

/**
 * DisplayForm.jsx: try a look on a chart and a document, then use it or not. Only the sample changes until then.
 */

const CHOICES = {
  theme: [THEMES, { light: 'Light', dark: 'Dark', system: 'Like the computer' }],
  density: [DENSITIES, { comfortable: 'Comfortable', compact: 'Compact' }],
  contrast: [CONTRASTS, { standard: 'Standard', high: 'Higher contrast' }],
  motion: [MOTIONS, { system: 'Like the computer', reduced: 'Reduced' }],
};
const SIZES = Array.from({ length: TEXT_SIZE.max - TEXT_SIZE.min + 1 }, (_, i) => TEXT_SIZE.min + i);

export default function DisplayForm({ settings, items, onSettingsChange }) {
  const [tried, setTried] = useState({});
  const [state, setState] = useState(null); // null | 'saving' | {error} | 'saved'
  const [fromBrowser] = useState(browserTextSize);
  const systemDark = useSystemDark();
  const saved = useMemo(() => displayOf(settings, fromBrowser), [settings, fromBrowser]);
  const shown = { ...saved, ...tried };
  const changed = !sameDisplay(saved, shown);
  const moved = useMovedUnder(Object.keys(tried), (key) => saved[key]).filter((key) => shown[key] !== saved[key]);
  const sizeFromBrowser = fromBrowser !== null && settings.fields?.['ui.textSize']?.origin !== 'saved';

  const choose = (key, value) => { setTried((now) => ({ ...now, [key]: value })); setState(null); };
  const apply = async () => {
    const patch = Object.fromEntries(DISPLAY_KEYS.filter((key) => shown[key] !== saved[key]).map((key) => [key, shown[key]]));
    setState('saving');
    const answer = await onSettingsChange({ ui: patch });
    if (answer?.error) { setState({ error: answer.error }); return; }
    setTried({});
    setState('saved');
  };

  return (
    <Section title="Appearance" scope="personal">
      <p className="mb-2 text-xs text-muted-foreground">
        For this project only. The sample shows your choice before you use it. It changes how Compose looks, no work and no rule.
      </p>
      <DisplaySample look={lookOf(shown, systemDark)} textSize={shown.textSize} items={items} />
      <div className="mt-2">
        {DISPLAY_KEYS.map((key) => (
          <Field key={key} settings={settings} path={`ui.${key}`} affects={false}
            origin={key === 'textSize' && sizeFromBrowser ? 'From this browser' : undefined}
            note={shown[key] !== saved[key] ? `In use now: ${CHOICES[key]?.[1][saved[key]] ?? saved[key]}` : null}>
            {(control) => (
              <select {...control} className={CONTROL} value={shown[key]}
                onChange={(e) => choose(key, key === 'textSize' ? Number(e.target.value) : e.target.value)}>
                {key === 'textSize'
                  ? SIZES.map((size) => <option key={size} value={size}>{size}{size === TEXT_SIZE.default ? ' (default)' : ''}</option>)
                  : CHOICES[key][0].map((value) => <option key={value} value={value}>{CHOICES[key][1][value]}</option>)}
              </select>
            )}
          </Field>
        ))}
      </div>
      {state !== 'saving' && !state?.error && <MovedUnder moved={moved.map((key) => [settingName(`ui.${key}`), CHOICES[key]?.[1][saved[key]] ?? saved[key]])} />}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={apply} disabled={!changed || state === 'saving'}>Use this look</Button>
        {changed && <Button size="sm" variant="outline" onClick={() => { setTried({}); setState(null); }} disabled={state === 'saving'}>Cancel</Button>}
        <span role="status" className="text-xs text-muted-foreground">
          {state === 'saving' ? 'Saving...' : state === 'saved' ? 'Saved for this project.' : changed && !state?.error
            ? `Not used yet: ${DISPLAY_KEYS.filter((key) => shown[key] !== saved[key]).map((key) => settingName(`ui.${key}`).toLowerCase()).join(', ')}.` : ''}
        </span>
      </div>
      {state?.error && <p role="alert" className="mt-2 text-xs text-destructive">{state.error} Your choice is still here, the page keeps its look.</p>}
    </Section>
  );
}
