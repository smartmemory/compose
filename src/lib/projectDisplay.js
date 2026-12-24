/**
 * projectDisplay.js: how Compose looks in the open project.
 *
 * The look is kept with the project's settings (`ui`). The page and the sample on the Settings page wear it through the same
 * classes and variables, so the sample shows what the choice really does.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DENSITIES, CONTRASTS, DISPLAY_DEFAULTS, DISPLAY_KEYS, MOTIONS, TEXT_SIZE, THEMES } from '../../lib/settings-fields.js';

// 1. Constants

/** The last look of this browser. index.html puts it on before the page is drawn. */
export const LOOK_KEY = 'compose:look';
/** Where the text size was kept before it belonged to a project. Read, never written. */
const BROWSER_TEXT_KEY = 'compose:fontSize';
const COMPACT = 0.6;
const LOOK_CLASSES = ['dark', 'theme-light', 'contrast-high', 'density-compact', 'motion-reduced', 'motion-system'];
const CHOICES = { theme: THEMES, density: DENSITIES, contrast: CONTRASTS, motion: MOTIONS };

// 2. Which look

const sizeOk = (size) => Number.isInteger(size) && size >= TEXT_SIZE.min && size <= TEXT_SIZE.max;

/** The text size this browser kept on its own, or null. */
export function browserTextSize() {
  try {
    const size = Number(localStorage.getItem(BROWSER_TEXT_KEY));
    return sizeOk(size) ? size : null;
  } catch { return null; }
}

/** The look a project saved. A value it does not have is the default, for the text size first the one of this browser. */
export function displayOf(settings, fromBrowser = null) {
  const ui = settings?.ui ?? {};
  const out = { ...DISPLAY_DEFAULTS };
  for (const [key, allowed] of Object.entries(CHOICES)) if (allowed.includes(ui[key])) out[key] = ui[key];
  const saved = settings?.fields ? settings.fields['ui.textSize']?.origin === 'saved' : ui.textSize !== undefined;
  if (saved && sizeOk(ui.textSize)) out.textSize = ui.textSize;
  else if (fromBrowser !== null) out.textSize = fromBrowser;
  return out;
}

export const sameDisplay = (a, b) => DISPLAY_KEYS.every((key) => a?.[key] === b?.[key]);

/** Whether the computer asks for a dark page. A browser that cannot say gets the dark one, as before. */
export function systemIsDark() {
  try { return !globalThis.matchMedia?.('(prefers-color-scheme: light)').matches; } catch { return true; }
}

/** The classes and variables of a look, for the page or for a sample of it. */
export function lookOf(display, systemDark = systemIsDark()) {
  const dark = display.theme === 'dark' || (display.theme === 'system' && systemDark);
  return {
    dark,
    classes: [
      dark ? 'dark' : 'theme-light',
      ...(display.contrast === 'high' ? ['contrast-high'] : []),
      ...(display.density === 'compact' ? ['density-compact'] : []),
      display.motion === 'reduced' ? 'motion-reduced' : 'motion-system',
    ],
    vars: { '--text-scale': String(display.textSize / TEXT_SIZE.default), '--density': display.density === 'compact' ? String(COMPACT) : '1' },
  };
}

/** Puts a look on the page. */
export function wearLook(look, root = document.documentElement) {
  for (const name of LOOK_CLASSES) root.classList.toggle(name, look.classes.includes(name));
  for (const [name, value] of Object.entries(look.vars)) root.style.setProperty(name, value);
}

// 3. The page

/** Follows the light or dark choice of the computer. */
export function useSystemDark() {
  const [dark, setDark] = useState(systemIsDark);
  useEffect(() => {
    const media = globalThis.matchMedia?.('(prefers-color-scheme: light)');
    if (!media?.addEventListener) return undefined;
    const read = () => setDark(systemIsDark());
    media.addEventListener('change', read);
    return () => media.removeEventListener('change', read);
  }, []);
  return dark;
}

function lastLook() {
  try { return displayOf({ ui: JSON.parse(localStorage.getItem(LOOK_KEY)) ?? {} }); } catch { return DISPLAY_DEFAULTS; }
}

/**
 * The look of the open project on the page, and a way to change it. A choice shows at once and goes back to the saved one when
 * the save is refused. Until the settings of a project have arrived the page keeps the look it has.
 */
export function useProjectDisplay({ settings, project, save }) {
  const [fromBrowser] = useState(browserTextSize);
  const [first] = useState(lastLook);
  const worn = useRef(first);
  const [chosen, setChosen] = useState({ project: null, values: {} });
  const systemDark = useSystemDark();
  const saved = useMemo(() => (settings ? displayOf(settings, fromBrowser) : worn.current), [settings, fromBrowser]);
  const display = useMemo(() => (chosen.project === project ? { ...saved, ...chosen.values } : saved), [saved, chosen, project]);
  const look = useMemo(() => lookOf(display, systemDark), [display, systemDark]);

  useLayoutEffect(() => {
    wearLook(look);
    worn.current = display;
    if (!settings) return;
    try { localStorage.setItem(LOOK_KEY, JSON.stringify(display)); } catch { /* the next start shows the default for a moment */ }
  }, [look, display, settings]);

  const change = useCallback(async (values) => {
    setChosen((now) => ({ project, values: { ...(now.project === project ? now.values : {}), ...values } }));
    try { return await save({ ui: values }); } finally {
      setChosen((now) => {
        if (now.project !== project) return now;
        const left = Object.fromEntries(Object.entries(now.values).filter(([key, value]) => values[key] !== value));
        return { project, values: left };
      });
    }
  }, [project, save]);

  return { display, dark: look.dark, change };
}
