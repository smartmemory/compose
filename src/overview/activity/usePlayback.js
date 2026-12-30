// Keep the playhead and the inspected receipt distinct. A shared attempt
// must never fall back to the last event in the interval.
import { useEffect, useMemo, useRef, useState } from 'react';
import { writeFlow } from '../../../lib/flow-location.js';
import { activityAt, pointerAt } from '../activityModel.js';
import { inspectAttempt } from './visit.js';

export function usePlayback({ index, visit, visible, live, freeze, search }) {
  const [cursor, point] = useState(visit.event);
  const [inspectId, choose] = useState(visit.selection ?? null);
  const [playing, play] = useState(false);
  const [speed, changeSpeed] = useState(1);
  const last = index.events.length - 1;
  const position = live ? last : cursor ? pointerAt(index, cursor) : Math.min(last, 0);
  const row = index.events[position];
  const previousSearch = useRef(search);
  useEffect(() => {
    if (previousSearch.current !== search) choose(null);
    previousSearch.current = search;
  }, [search]);
  const frame = useMemo(() => activityAt(index, position, search, live ? index.until : undefined), [index, position, search, live]);
  const wanted = visit.inspect ? visit.selection || visit.event : inspectId;
  const selected = wanted ? frame.events.find(e => e.id === wanted) : frame.events.at(-1);
  const missing = wanted && !selected;
  const transfer = selected?.handoff && frame.transfers.find(t => t.last.key === selected.key &&
    t.last.handoff === selected.handoff && t.last.sender === selected.sender && t.last.recipient === selected.recipient);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !visit.inspect) document.querySelector('[data-focus="flow-open-attempt"]')?.focus();
    wasOpen.current = visit.inspect;
  }, [visit.inspect]);
  useEffect(() => {
    if (visit.inspect || !visible) play(false);
  }, [visit.inspect, visible]);
  useEffect(() => {
    if (!visible || visit.inspect || !row || !new URLSearchParams(location.search).has('flowWorkspace')) return;
    if (live) point(row.id);
    const place = { ...visit, from: index.from, until: index.until, event: row.id, selection: inspectId };
    const url = writeFlow(location.search, place);
    if (url !== location.search) history.replaceState(history.state, '', url);
  }, [row, index, live, visible, visit, inspectId]);
  useEffect(() => {
    if (!playing || !visible) return;
    if (position >= last) { play(false); return; }
    const timer = setTimeout(() => point(index.events[position + 1].id), 1000 / speed);
    return () => clearTimeout(timer);
  }, [playing, position, last, index, speed, visible]);
  const seek = n => {
    freeze(); play(false); point(index.events[n]?.id ?? null); choose(null);
  };
  const select = id => {
    freeze(); play(false); choose(id);
  };
  const inspect = () => {
    select(selected.id);
    inspectAttempt({ ...visit, from: index.from, until: index.until, selection: selected.id }, row.id);
  };
  const toggle = () => {
    freeze(); choose(null);
    if (last === position) point(index.events[0].id);
    play(!playing);
  };
  return { frame, selected, transfer, missing, cursor, last, position, playing, speed, changeSpeed, toggle, seek, select, inspect };
}
