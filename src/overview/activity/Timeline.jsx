import React from 'react';
import { ChevronFirst, ChevronLast, Pause, Play, StepBack, StepForward } from 'lucide-react';

const dayTime = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
export const shortTime = t => clock.format(new Date(t));
export const stamp = t => dayTime.format(new Date(t));
export const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function Timeline({ index, position, seek, speed, changeSpeed, playing, play, live }) {
  const selected = index.events[position];
  const last = index.events.length - 1;

  const earlier = () => seek(Math.max(0, position - 1));
  const later = () => seek(Math.min(last, position + 1));
  const label = selected ? (selected.carried ? 'Carried · ' : '') + shortTime(selected.at) + ' · ' + (position + 1) + ' of ' + (last + 1) : 'No selection';
  return <div className="activity-timeline" role="group" aria-label="Playback">
    <div className="activity-bands">
      <Density {...{ index, selected, seek }} />
      <div className="activity-axis">
        <span>{stamp(index.from)}</span><span>Event density · {timeZone}</span><span>{stamp(index.until)}</span>
      </div>
    </div>
    <div className="activity-order">
      <span>By event</span>
      <input aria-label="Event position" type="range" min="0" max={Math.max(last, 0)}
        disabled={last < 0} value={Math.max(position, 0)} aria-valuetext={label}
        onChange={e => seek(Number(e.target.value))} />
    </div>
    <div className="activity-transport">
      <button aria-label="First event" disabled={position < 1} onClick={() => seek(0)}><ChevronFirst /></button>
      <button aria-label="Previous event" disabled={position < 1} onClick={earlier}><StepBack /></button>
      <button className="activity-play" disabled={last < 1} onClick={play} aria-label={playing ? 'Pause replay' : 'Play replay'}>
        {playing ? <Pause /> : <Play />}
      </button>
      <button aria-label="Next event" disabled={position >= last} onClick={later}><StepForward /></button>
      <button aria-label="Last event" disabled={last < 0 || position === last} onClick={() => seek(last)}><ChevronLast /></button>
      <select aria-label="Replay speed" value={speed} onChange={e => changeSpeed(Number(e.target.value))}>
        {[0.5, 1, 2, 4].map(v => <option value={v} key={v}>{v}×</option>)}
      </select>
      <output>{live ? 'Latest' : playing ? 'Playing' : 'Paused'} · {label}</output>
    </div>
  </div>;
}

// Time and event order have different scales. Jump to the first receipt of a time bin,
// then use the ordinal slider or buttons to inspect ties and carried waits one at a time.
function Density({ index, selected, seek }) {
  const high = Math.max(...index.density, 1);
  const active = selected && !selected.carried ? selected.bin : -1;
  const target = active >= 0 ? active : index.binStarts.keys().next().value;
  function step(event) {
    if (!['ArrowRight', 'ArrowLeft'].includes(event.key)) return;
    const buttons = [...event.currentTarget.querySelectorAll('button')];
    const next = buttons.indexOf(event.target) + (event.key === 'ArrowRight' ? 1 : -1);
    event.preventDefault();
    buttons[next]?.focus();
    buttons[next]?.click();
  }
  return <div className="activity-density" role="group" aria-label="Activity by time" onKeyDown={step}>
    {index.density.map((n, i) => {
      if (!n) return <i key={i} aria-hidden="true" />;
      const position = index.binStarts.get(i);
      const name = stamp(index.events[position].time) + ' · ' + n + (n === 1 ? ' event' : ' events');
      return <button type="button" key={i} tabIndex={target === i ? 0 : -1} title={name} aria-label={name}
        data-past={i <= active} aria-pressed={i === active} onClick={() => seek(position)}>
        <i style={{ height: 5 + 29 * Math.sqrt(n / high) }} />
      </button>;
    })}
  </div>;
}
