/**
 * place.js (COMP-INITIATIVE-PATHS): where the reader was on a page, so Back returns scroll and focus.
 *
 * The place is kept on the history entry being left, never on the one being opened: other code in the shell carries
 * `history.state` forward when it writes the URL, so a place is taken off the entry as soon as it is used.
 * A control that can be returned to carries `data-focus="<id>"`.
 *
 * 1. Leaving: pushUrl
 * 2. Coming back: takePlace, restorePlace
 */
const PLACE = 'ovPlace';
const scrollers = () => [...document.querySelectorAll('[data-testid="first-screen"], [data-testid="first-screen"] > .workspace')];

function without(state) {
  if (!state || typeof state !== 'object') return state;
  const { [PLACE]: _used, ...rest } = state;
  return rest;
}

// ---- 1. Leaving -------------------------------------------------------------------------------------------------------
/** Push `url`, with the reader's place noted on the entry being left. */
export function pushUrl(url, returnState) {
  const { history } = window;
  const place = { focus: document.activeElement?.dataset?.focus ?? null, scroll: scrollers().map((el) => el.scrollTop) };
  const state = without(history.state);
  history.replaceState({ ...state, ...returnState, [PLACE]: place }, '');
  history.pushState(state, '', url);
}

// ---- 2. Coming back ---------------------------------------------------------------------------------------------------
/** The place noted on this entry, taken once. Null when there is none. */
export function takePlace() {
  const place = window.history.state?.[PLACE] ?? null;
  if (place) window.history.replaceState(without(window.history.state), '');
  return place;
}

const byFocus = (id) => [...document.querySelectorAll('[data-focus]')].find((el) => el.dataset.focus === id);

export function restorePlace(place) {
  scrollers().forEach((el, i) => { el.scrollTop = place.scroll[i] ?? 0; });
  const target = place.focus && byFocus(place.focus);
  if (!target) return;
  // A restored button can be inside a collapsed list of secondary targets.
  // Preserve the closed state when the summary itself was the trigger.
  const more = target.closest('details:not([open])');
  if (more && !target.closest('summary')) {
    more.open = true;
    target.scrollIntoView({ block: 'nearest' });
  }
  target.focus({ preventScroll: true });
}
