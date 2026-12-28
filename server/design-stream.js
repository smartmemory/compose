/**
 * design-stream.js: the live events of a design, numbered (COMP-V2-GAPS-WAVE-2, B-DS4).
 *
 * Every design has its own log. An event gets the id `<log>.<number>`: `log` is new for each design and each start of the
 * server, `number` runs on without a gap, also while nobody is connected. A reader that comes back names the last id it
 * has and gets what came after it, once. When the log no longer has all of it, the reader gets one `reload` event instead of
 * a part, and reads the saved design again. Shapes: `contracts/design-stream.schema.json`.
 */
import { randomBytes } from 'node:crypto';

/** What a log keeps to send again, and how many logs are kept. A log in use is never dropped. */
export const LIMITS = { events: 2000, chars: 1_000_000, logs: 50 };

/** @type {Map<string, Set<import('node:http').ServerResponse>>} key: sessionKey() */
export const designListeners = new Map();

/** @type {Map<string, {id: string, last: number, events: {number: number, text: string}[], chars: number, run: null|{reply: object|null}}>} */
const logs = new Map();

/** The key of one design: project, scope and feature. Nothing is shared between two keys. */
export function sessionKey(scope, featureCode, projectRoot) {
  return `${projectRoot || ''}:${scope || 'product'}:${featureCode || ''}`;
}

const newLog = () => ({ id: randomBytes(6).toString('hex'), last: 0, events: [], chars: 0, run: null });
const idOf = (log, number = log.last) => `${log.id}.${number}`;
const inUse = (key) => Boolean(logs.get(key)?.run || designListeners.get(key)?.size);

function logOf(key) {
  const log = logs.get(key) ?? newLog();
  logs.delete(key); // the log used last stands last
  logs.set(key, log);
  for (const other of logs.keys()) {
    if (logs.size <= LIMITS.logs) break;
    if (other !== key && !inUse(other)) logs.delete(other);
  }
  return log;
}

function send(key, text) {
  for (const res of designListeners.get(key) ?? []) {
    try {
      res.write(text);
    } catch {
      designListeners.get(key).delete(res);
    }
  }
}

/** Number an event, keep it and send it to the readers of this design. */
export function broadcastDesignEvent(key, type, data) {
  const log = logOf(key);
  log.last += 1;
  const text = `id: ${idOf(log)}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  log.events.push({ number: log.last, text });
  log.chars += text.length;
  while (log.events.length > LIMITS.events || log.chars > LIMITS.chars) log.chars -= log.events.shift().text.length;
  send(key, text);
}

const reload = (log, reason) => `id: ${idOf(log)}\nevent: reload\ndata: ${JSON.stringify({ reason })}\n\n`;

/** A new design took this place: its events start a log of their own, and connected pages are told to read it. */
export function beginDesignLog(key) {
  const run = logs.get(key)?.run;
  logs.set(key, newLog());
  if (run) run.stale = true;
  send(key, reload(logs.get(key), 'new-design'));
}

/**
 * One run of the agent. `send` drops what comes in after another design took the place of the one the run is for, and `current`
 * says whether that has happened, so an answer never ends up in another design.
 */
export function beginAgentRun(key, marks) {
  const log = logOf(key);
  const run = { reply: null };
  log.run = run;
  return {
    current: () => !run.stale,
    send(type, data) {
      if (run.stale) return;
      if (type === 'text') run.reply = { ...marks, content: (run.reply?.content ?? '') + data.content };
      if (type === 'done' || type === 'error') run.reply = null;
      broadcastDesignEvent(key, type, data);
    },
    end() { if (log.run === run) log.run = null; },
  };
}

/** What a page needs beside the saved design: where the stream stands now, and the answer that is being written. */
export function streamState(key) {
  const log = logOf(key);
  return { cursor: idOf(log), working: Boolean(log.run), reply: log.run?.reply ?? null };
}

/** The events after `cursor`, or null when some of them are gone or the cursor belongs to another log. */
function missed(log, cursor) {
  const [, id, number] = /^([0-9a-f]+)\.(\d+)$/.exec(cursor) ?? [];
  const from = Number(number);
  if (id !== log.id || from > log.last) return null;
  const kept = log.events.filter((event) => event.number > from);
  return kept.length === log.last - from ? kept : null;
}

/** `cursor` is the last id the reader has; without one it reads from now on. */
function connectReader(key, res, cursor) {
  const log = logOf(key);
  const again = cursor ? missed(log, cursor) : [];
  // Replay and connection happen in one step, so no event falls between them or comes twice.
  if (again === null) res.write(reload(log, 'missed'));
  else res.write(`${again.map((event) => event.text).join('')}id: ${idOf(log)}\n\n`);
  if (!designListeners.has(key)) designListeners.set(key, new Set());
  designListeners.get(key).add(res);
}

function disconnectReader(key, res) {
  const listeners = designListeners.get(key);
  listeners?.delete(res);
  if (listeners?.size === 0) designListeners.delete(key);
}

/** Answer a request with the numbered events of one design until the reader goes away. */
export function openDesignStream(req, res, key, cursor) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  connectReader(key, res, cursor);
  const heartbeat = setInterval(() => {
    try {
      res.write(':keepalive\n\n');
    } catch {
      clearInterval(heartbeat);
      disconnectReader(key, res);
    }
  }, 30_000);
  req.on('close', () => {
    clearInterval(heartbeat);
    disconnectReader(key, res);
  });
}
