// How high the frame of a mockup is: as high as what it shows, at least down to the bottom of the window, at most MAX.
// The page inside says how high it is (lib/design-review/bridge.js, part 5). It is not trusted, so that is only a number here.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

export const MAX = 12_000;
/** So small that nobody sees it, and enough to tell a page that grows with its frame from a page that has more to show. */
const TRIAL = 8;
/** Of every pixel the frame got, a page laid out on the window takes this much or more for itself. */
const SHARE = 0.25;
const BORDERS = 2;
/** Above a frame and below it, while the page stands at its top. */
const AROUND = 28;
const LEAST = 320;

const pixels = (value) => (Number.isFinite(value) && value >= 0 ? Math.min(Math.round(value), MAX) : null);

/** What a page says about its height, null when it is not that page, or not three numbers. */
export function readHeight(data, { view, frame }) {
  if (frame !== '' || data?.compose !== 'design-review' || data.view !== view || data.type !== 'height') return null;
  const [height, room, low] = [data.height, data.room, data.low].map(pixels);
  return height === null || room === null || low === null ? null : { height, room, low };
}

/** `want` is the height this page asks for. 0 is none: the frame fills the window. */
export const START = { want: 0, trial: null, stuck: null, rest: null };

/**
 * The next height to ask for. `height` is what the page needs, `room` the height its frame has now, `low` where its content ends.
 *
 * A page laid out on the window (100vh) is higher in a higher frame, so its frame would grow without end. So each growth is
 * tried with a few pixels first, and a page that grows along gets its old frame back and scrolls inside (`stuck`).
 * A page never says that it needs less than its frame. That shows only in `low`, compared with `rest`, the last look at it.
 */
export function follow(was, { height, room, low }, fill) {
  const { want, trial, stuck } = was;
  const rest = { room, low };
  if (was.rest?.room === room && low < was.rest.low && want > fill) return { ...START, want: want - (was.rest.low - low), rest };
  if (height <= room) return { want, trial: null, stuck: null, rest };
  if (room >= MAX || (stuck?.room === room && stuck.height === height)) return { ...was, rest };
  if (trial && room > trial.room) {
    if (height - trial.height >= (room - trial.room) * SHARE) return { want: trial.want, trial: null, stuck: { room: trial.room, height: trial.height }, rest: null };
    if (!trial.whole) return { want: height, trial: { ...trial, whole: true }, stuck: null, rest: null };
  }
  return { want: Math.min(room + TRIAL, height), trial: { want, room, height }, stuck: null, rest: null };
}

/** The height from under the bar to the bottom of the window. `inside` is an element right inside the part that scrolls. */
export function useFill(inside) {
  const [fill, setFill] = useState(LEAST);
  useLayoutEffect(() => {
    const scroller = inside.current.parentElement;
    const bar = scroller.querySelector('[data-bar]');
    const measure = () => {
      scroller.style.setProperty('--bar', `${bar.offsetHeight}px`);
      setFill(Math.max(LEAST, scroller.clientHeight - bar.offsetHeight - AROUND - BORDERS));
    };
    const watch = new ResizeObserver(measure);
    for (const element of [scroller, bar]) watch.observe(element);
    measure();
    return () => watch.disconnect();
  }, [inside]);
  return fill;
}

/** One height for all the frames that stand side by side: that of the highest. Answers what each pane needs to take part. */
export function useFrames(fill) {
  const [wants, setWants] = useState({});
  const ask = useCallback((id, want) => setWants((was) => (was[id] === want ? was : { ...was, [id]: want })), []);
  const height = Math.max(fill, ...Object.values(wants));
  return useMemo(() => ({ fill, height, ask }), [fill, height, ask]);
}

/** The part of one pane. `hear` takes what its page says, `settled` waits until the frame has stopped moving. */
export function useHeight(id, view, { fill, height, ask }) {
  const state = useRef(START);
  const now = useRef({ fill, height });
  const moved = useRef(0);
  useLayoutEffect(() => { now.current = { fill, height }; moved.current = performance.now(); }, [fill, height]);
  useEffect(() => {
    state.current = START;
    ask(id, 0);
    return () => ask(id, 0);
  }, [id, view, ask]);
  const hear = useCallback((said) => {
    // Said before the frame had its present height. Once it has, the page says it again.
    if (Math.abs(said.room - now.current.height) > 1) return;
    moved.current = performance.now();
    state.current = follow(state.current, said, now.current.fill);
    ask(id, state.current.want);
  }, [id, ask]);
  const settled = useCallback(async () => {
    const from = performance.now();
    const rested = () => performance.now() - Math.max(from, moved.current) > 250;
    while (!rested() && performance.now() - from < 3000) await new Promise((done) => setTimeout(done, 50));
  }, []);
  return { hear, settled, style: { height: height + BORDERS } };
}
