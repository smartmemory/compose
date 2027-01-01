/**
 * messages.js: what Compose takes from a previewed page (COMP-DESIGN-STUDIO-LITE). Pure, used by the page and its tests.
 *
 * The page is not trusted, and the script Compose put into it shares its world. So a message is only data: a known type, known
 * fields, limited lengths, from a window inside the frame, about the preview that is showing now. Anything else is null.
 */
export const STATE_PARTS = ['project', 'release', 'filters', 'selected', 'inspector'];

const words = (value, max) => (typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : null);
const word = (value, max) => (typeof value === 'string' && value.length <= max ? value : null);
const plain = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

function readElement(sent, frame) {
  const [path, label, tag] = [words(sent?.path, 1000), words(sent?.label, 120), words(sent?.tag, 40)];
  return path && label && tag ? { frame, path, label, tag } : null;
}

function readControl(sent, frame) {
  const path = words(sent?.path, 1000);
  if (!path || !Array.isArray(sent.options)) return null;
  const options = sent.options.slice(0, 40).map((row) => ({ value: word(row?.value, 300), label: words(row?.label, 120) })).filter((row) => row.value !== null && row.label);
  return options.length ? { frame, path, value: word(sent.value, 300), options } : null;
}

export function readState(sent) {
  if (!plain(sent)) return null;
  const filters = plain(sent.filters) ? Object.fromEntries(Object.entries(sent.filters).slice(0, 20)
    .filter(([name, value]) => name.length <= 60 && word(value, 300) !== null)) : null;
  return Object.fromEntries(STATE_PARTS.map((name) => [name, name === 'filters' ? filters : word(sent[name], 300)]));
}

/** A reading without a time is not one: nobody could tell what it shows, so it counts as an example. */
function readScenes(sent) {
  if (!Array.isArray(sent)) return [];
  return sent.slice(0, 40).flatMap((row) => {
    const [id, label, time] = [words(row?.id, 80), words(row?.label, 120), words(row?.time, 80)];
    return id && label ? [{ id, label, kind: row.kind === 'reading' && time ? 'reading' : 'example', time, control: null }] : [];
  });
}

/** `frame` is where the sending window sits, worked out by Compose; null when it is not inside the preview. */
export function readMessage(data, { view, frame }) {
  if (frame === null || !plain(data) || data.compose !== 'design-review' || data.view !== view) return null;
  if (['ready', 'changed', 'cancelled'].includes(data.type)) return { type: data.type, frame };
  if (data.type === 'stopped') return ['link', 'form'].includes(data.what) ? { type: 'stopped', what: data.what } : null;
  if (data.type === 'picked') {
    const element = readElement(data.element, frame);
    return element && { type: 'picked', element, control: readControl(data.control, frame) };
  }
  if (data.type !== 'answer' || !words(data.ask, 60)) return null;
  return { type: 'answer', ask: data.ask, frame, ok: data.ok === true, value: word(data.value, 300), element: readElement(data.element, frame), declared: data.declared === true,
    scenes: readScenes(data.scenes), scene: words(data.scene, 80), state: readState(data.state) };
}

/** The parts of a kept state that the page shows differently now. */
export function differs(kept, now) {
  const text = (value) => JSON.stringify(plain(value) ? Object.entries(value).sort() : value ?? null);
  return STATE_PARTS.filter((name) => kept?.[name] !== null && kept?.[name] !== undefined && text(kept[name]) !== text(now?.[name]));
}
