/**
 * missingScriptNotice.js: an open page loads some parts only when they are needed (a diagram, the wiki graph). After an
 * upgrade of Compose those files are gone, and the part failed with a technical message or in silence. Vite reports each
 * such failure as `vite:preloadError`. This shows one bar that says what to do. The page is never loaded again by itself,
 * because somebody may be typing. Plain DOM, so that it also works when the app itself could not be loaded.
 */
const TEXT = 'A part of this page could not be loaded. Compose may have been updated while the page was open. Reload to get the current page.';

function button(label, onClick, strong) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  el.style.cssText = `padding:8px 12px;border-radius:6px;font:inherit;cursor:pointer;white-space:nowrap;border:1px solid hsl(var(--border));${strong
    ? 'background:hsl(var(--primary));color:hsl(var(--primary-foreground))' : 'background:transparent;color:inherit'}`;
  el.addEventListener('click', onClick);
  return el;
}

/** Start watching. Returns a function that stops and removes the bar. */
export function watchForMissingScripts({ reload = () => window.location.reload() } = {}) {
  let bar = null;
  const show = () => {
    if (bar) return; // shown, or closed with "Not now"
    bar = document.createElement('div');
    bar.setAttribute('role', 'alert');
    bar.style.cssText = 'position:fixed;z-index:1000;top:calc(env(safe-area-inset-top, 0px) + 8px);left:50%;transform:translateX(-50%);'
      + 'width:max-content;max-width:min(640px, calc(100vw - 16px));box-sizing:border-box;display:flex;flex-wrap:wrap;gap:8px;align-items:center;'
      + 'padding:10px 12px;border-radius:8px;font-size:14px;line-height:1.4;box-shadow:0 4px 16px rgb(0 0 0 / .3);'
      + 'background:hsl(var(--popover));color:hsl(var(--popover-foreground));border:1px solid hsl(var(--border))';
    const text = document.createElement('span');
    text.textContent = TEXT;
    text.style.cssText = 'flex:1 1 260px';
    bar.append(text, button('Reload', reload, true), button('Not now', () => bar.remove()));
    document.body.append(bar);
  };
  window.addEventListener('vite:preloadError', show);
  return () => { window.removeEventListener('vite:preloadError', show); bar?.remove(); };
}
