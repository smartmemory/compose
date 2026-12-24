/** The look belongs to the open project: theme, density, text size, contrast and motion (COMP-ROOM-SETTINGS, row 105). */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import DisplayMenu from '../../src/components/cockpit/DisplayMenu.jsx';
import { LOOK_KEY, useProjectDisplay } from '../../src/lib/projectDisplay.js';
import { motionReduced } from '../../src/lib/motion.js';

const root = document.documentElement;
const settingsOf = (ui, savedSize = false) => ({ ui, fields: { 'ui.textSize': { origin: savedSize ? 'saved' : 'default' } } });

function Page({ settings, project = 'one', save = async () => ({}), onPair }) {
  const { display, dark, change } = useProjectDisplay({ settings, project, save });
  return <DisplayMenu display={display} isDark={dark} onChange={change} onPairDevice={onPair} />;
}

beforeEach(() => { localStorage.clear(); root.className = ''; root.removeAttribute('style'); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the look of a project', () => {
  it('wears every saved choice and changes with the project', () => {
    const view = render(<Page settings={settingsOf({ theme: 'light', density: 'compact', textSize: 16, contrast: 'high', motion: 'reduced' }, true)} />);
    expect([...root.classList].sort()).toEqual(['contrast-high', 'density-compact', 'motion-reduced', 'theme-light']);
    expect(root.style.getPropertyValue('--text-scale')).toBe(String(16 / 13));
    expect(motionReduced()).toBe(true);
    view.rerender(<Page project="two" settings={settingsOf({ theme: 'dark', density: 'comfortable', textSize: 13, contrast: 'standard', motion: 'system' })} />);
    expect([...root.classList].sort()).toEqual(['dark', 'motion-system']);
    expect(root.style.getPropertyValue('--text-scale')).toBe('1');
    expect(motionReduced()).toBe(false);
  });

  it('keeps the look while the settings of the next project are on their way', () => {
    const view = render(<Page settings={settingsOf({ theme: 'light' })} />);
    view.rerender(<Page project="two" settings={null} />);
    expect(root.classList.contains('theme-light')).toBe(true);
  });

  it('uses the text size of this browser only while the project has none saved', () => {
    localStorage.setItem('compose:fontSize', '18');
    const view = render(<Page settings={settingsOf({ textSize: 13 })} />);
    expect(root.style.getPropertyValue('--text-scale')).toBe(String(18 / 13));
    view.rerender(<Page settings={settingsOf({ textSize: 13 }, true)} />);
    expect(root.style.getPropertyValue('--text-scale')).toBe('1');
    expect(localStorage.getItem('compose:fontSize')).toBe('18');
  });

  it('follows the computer for a system theme, also when it changes', () => {
    let light = true; let tell;
    vi.stubGlobal('matchMedia', (query) => ({ matches: query.includes('light') && light, addEventListener: (_, f) => { tell = f; }, removeEventListener() {} }));
    render(<Page settings={settingsOf({ theme: 'system' })} />);
    expect(root.classList.contains('dark')).toBe(false);
    light = false;
    act(() => tell());
    expect(root.classList.contains('dark')).toBe(true);
  });
});

describe('the Display menu', () => {
  it('saves for the project, shows each click at once and sends no pairing request', async () => {
    const answers = []; const pair = vi.fn();
    const save = vi.fn(() => new Promise((done) => answers.push(done)));
    render(<Page settings={settingsOf({ theme: 'dark', textSize: 13 }, true)} save={save} onPair={pair} />);
    fireEvent.click(screen.getByTestId('display-menu-trigger'));
    fireEvent.click(screen.getByTitle('Increase font size'));
    fireEvent.click(screen.getByTitle('Increase font size'));
    expect(save.mock.calls.map(([patch]) => patch)).toEqual([{ ui: { textSize: 14 } }, { ui: { textSize: 15 } }]);
    expect(root.style.getPropertyValue('--text-scale')).toBe(String(15 / 13));
    await act(async () => answers[0]({}));
    expect(root.style.getPropertyValue('--text-scale')).toBe(String(15 / 13));
    expect(pair).not.toHaveBeenCalled();
    expect(localStorage.getItem('compose:theme')).toBe(null);
  });

  it('goes back to the saved look when the save is refused', async () => {
    let answer;
    render(<Page settings={settingsOf({ theme: 'dark' })} save={() => new Promise((done) => { answer = done; })} />);
    fireEvent.click(screen.getByTestId('display-menu-trigger'));
    fireEvent.click(screen.getByTestId('display-theme'));
    expect(root.classList.contains('dark')).toBe(false);
    await act(async () => answer({ error: 'no' }));
    expect(root.classList.contains('dark')).toBe(true);
  });
});

describe('the first moment of a start', () => {
  const script = readFileSync(path.resolve('index.html'), 'utf8').match(/<script>([\s\S]*?)<\/script>/g).at(-1).replace(/<\/?script>/g, '');
  it('has the last look of the project, the same as the page puts on', () => {
    render(<Page settings={settingsOf({ theme: 'light', density: 'compact', textSize: 16, contrast: 'high', motion: 'reduced' }, true)} />);
    const worn = [[...root.classList].sort(), root.style.getPropertyValue('--text-scale'), root.style.getPropertyValue('--density')];
    cleanup(); root.className = 'dark'; root.removeAttribute('style');
    expect(localStorage.getItem(LOOK_KEY)).toBeTruthy();
    new Function(script)();
    expect([[...root.classList].sort(), root.style.getPropertyValue('--text-scale'), root.style.getPropertyValue('--density')]).toEqual(worn);
  });
});
