/**
 * cli-remote.js — COMP-MOBILE-REMOTE S03
 *
 * Logic for `compose remote` CLI verbs.
 * Extracted to lib/ so tests can import without spawning the CLI binary.
 *
 * Exports:
 *   runRemoteCommand(subArgs, opts) — dispatches to the appropriate verb.
 *
 * opts shape:
 *   port       {number}    Server port (default: 4001)
 *   token      {string}    COMPOSE_API_TOKEN value (default: process.env.COMPOSE_API_TOKEN)
 *   cwd        {string}    Project root
 *   lines      {object}    Output collector with .push(line) (default: console.log)
 *   qr         {function}  QR renderer: (url: string) => void | Promise<void>
 *   poll       {function}  Delay function: (ms: number) => Promise<void>
 *   distDir    {string}    Path to dist/ (for status verb)
 *   headFn     {function}  HEAD check: (url: string) => Promise<{ok, status}>
 *
 * @module lib/cli-remote
 */

import http from 'node:http';
import https from 'node:https';
import { readFileSync, writeFileSync, existsSync, renameSync, rmSync, statSync, chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { readProjectConfig } from './project-rules.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const COMPOSE_HOME = resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// Internal HTTP helper
// ---------------------------------------------------------------------------

/** The text of every "not reached" answer: where was looked, and what is not looked for. */
function serverNotReached(out, port) {
  out.push(`Error: Could not reach compose server on port ${port}.`);
  out.push('Looked at 127.0.0.1 and at ::1 on this computer.');
  out.push('A server started with another single address in COMPOSE_HOST is not reached: the access key never leaves this computer.');
  out.push('For this command start it with COMPOSE_HOST=::1.');
}

/**
 * Make an HTTP request to the local compose server: at 127.0.0.1, and when nothing listens there, at ::1.
 * Only a refused connection moves on, so no request runs twice. ::1 gets it (and the key) only after answering as Compose.
 * Returns { status, body, origin }.
 */
async function serverRequest(port, urlPath, options = {}) {
  try {
    return await requestAt('127.0.0.1', port, urlPath, options);
  } catch (err) {
    if (err.code !== 'ECONNREFUSED') throw err;
    const health = await requestAt('::1', port, '/api/health', { timeoutMs: 5000 }).catch(() => null);
    if (health?.body?.ok !== true) throw err;
    return requestAt('::1', port, urlPath, options);
  }
}

function requestAt(address, port, urlPath, { method = 'GET', body, headers = {}, timeoutMs = 0 } = {}) {
  const data = body ? JSON.stringify(body) : null;
  const opts = {
    hostname: address,
    port,
    path: urlPath,
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
      ...headers,
    },
  };
  return new Promise((res, rej) => {
    const req = http.request(opts, (response) => {
      let buf = '';
      response.on('data', (d) => { buf += d; });
      response.on('end', () => {
        let parsed = buf;
        try { parsed = JSON.parse(buf); } catch {}
        res({ status: response.statusCode, body: parsed, origin: `http://${address === '::1' ? '[::1]' : address}:${port}` });
      });
    });
    if (timeoutMs) req.setTimeout(timeoutMs, () => req.destroy(new Error(`no answer in ${timeoutMs} ms`)));
    req.on('error', rej);
    if (data) req.write(data);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// HEAD check helper (for status verb)
// ---------------------------------------------------------------------------

async function defaultHeadCheck(url, timeoutMs = 5000) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return resolve({ ok: false, status: 0 });
    }
    const options = {
      hostname: parsed.hostname.replace(/^\[|\]$/g, ''), // an IPv6 address is asked without its brackets
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: parsed.pathname + parsed.search,
      method: 'HEAD',
    };
    // https tunnels are the normal case — pick the module by protocol or the
    // probe can never complete a TLS handshake (status would false-fail).
    const mod = parsed.protocol === 'https:' ? https : http;
    const req = mod.request(options, (res) => {
      res.resume();
      resolve({ ok: res.statusCode < 400, status: res.statusCode });
    });
    req.setTimeout(timeoutMs, () => { req.destroy(); resolve({ ok: false, status: 0 }); });
    req.on('error', () => resolve({ ok: false, status: 0 }));
    req.end();
  });
}

// ---------------------------------------------------------------------------
// compose.json helpers
// ---------------------------------------------------------------------------

/**
 * Read .compose/compose.json from a project root. Returns {} on error.
 */
function readComposeJson(cwd) {
  const cfgPath = join(cwd, '.compose', 'compose.json');
  if (!existsSync(cfgPath)) return {};
  try { return JSON.parse(readFileSync(cfgPath, 'utf-8')); } catch { return {}; }
}

/**
 * Write .compose/compose.json, preserving ALL unknown keys.
 * Spreads existing top-level keys first, then merges patch.
 * For object-valued patch keys, deep-merges with existing sub-object.
 * COMP-COCKPIT-FLEET-PROJECTS-1: atomic (temp file in the same dir, then rename) and keeps the file's trailing
 * newline and its mode, so the cockpit's `fleet.projects` writer can reuse it. A file that is there and cannot be read is never written over: it holds the
 * rules of the project. @throws {ProjectRulesUnreadable}
 */
export function writeComposeJson(cwd, patch) {
  const cfgPath = join(cwd, '.compose', 'compose.json');
  const existing = readProjectConfig(cwd) ?? {};
  const merged = { ...existing };
  for (const [k, v] of Object.entries(patch)) {
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      merged[k] = { ...(existing[k] || {}), ...v };
    } else {
      merged[k] = v;
    }
  }
  let nl = '';
  try { nl = readFileSync(cfgPath, 'utf-8').endsWith('\n') ? '\n' : ''; } catch { /* new file */ }
  const tmp = `${cfgPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(tmp, JSON.stringify(merged, null, 2) + nl);
    let mode = null;
    try { mode = statSync(cfgPath).mode & 0o7777; } catch { /* new file: the default mode stands */ }
    if (mode !== null) chmodSync(tmp, mode); // the rename must not widen (or narrow) a mode the owner set
    renameSync(tmp, cfgPath);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Arg parsing helpers
// ---------------------------------------------------------------------------

/**
 * Parse a --flag=value or --flag value style arg from an args array.
 * Returns the value string or undefined.
 */
function parseFlag(args, name) {
  const prefix = `--${name}=`;
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith(prefix)) return args[i].slice(prefix.length);
    if (args[i] === `--${name}` && i + 1 < args.length && !args[i + 1].startsWith('--')) {
      return args[i + 1];
    }
  }
  return undefined;
}

function hasFlag(args, name) {
  return args.includes(`--${name}`);
}

// ---------------------------------------------------------------------------
// Verb: pair
// ---------------------------------------------------------------------------

async function verbPair(subArgs, { port, token, cwd, out, qrFn, pollFn }) {
  if (!token) {
    out.push('Error: COMPOSE_API_TOKEN is not set.');
    out.push('The compose server must be running and COMPOSE_API_TOKEN must be exported.');
    out.push('Tip: start the server with `compose start`, then run this command in the same shell session.');
    throw new Error('COMPOSE_API_TOKEN not set');
  }

  // Resolve public_host: --public-host flag > compose.json remote.public_host
  const flagHost = parseFlag(subArgs, 'public-host');
  const cfg = readComposeJson(cwd);
  const publicHost = flagHost || cfg.remote?.public_host || null;

  // Persist public_host to compose.json if flag was given (preserving unknown keys)
  if (flagHost) {
    writeComposeJson(cwd, { remote: { public_host: flagHost } });
  }

  // Call pair/init
  let initResult;
  try {
    initResult = await serverRequest(port, '/api/auth/pair/init', {
      method: 'POST',
      body: {},
      headers: { 'x-compose-token': token },
    });
  } catch (err) {
    serverNotReached(out, port);
    out.push('Make sure the server is running: compose start');
    throw err;
  }

  if (initResult.status !== 200) {
    out.push(`Error from server (${initResult.status}): ${JSON.stringify(initResult.body)}`);
    throw new Error(`pair/init failed: ${initResult.status}`);
  }

  const { code, expires_at } = initResult.body;

  // Build pair URL
  let pairUrl;
  if (publicHost) {
    pairUrl = `${publicHost.replace(/\/$/, '')}/m/pair?code=${code}`;
  } else {
    pairUrl = `${initResult.origin}/m/pair?code=${code}`;
    out.push('WARNING: No public_host configured. Generating a localhost URL (only usable on this machine).');
    out.push('Run with: compose remote pair --public-host=<your-tunnel-URL>');
  }

  out.push('');
  out.push(`Pair URL: ${pairUrl}`);
  out.push(`Code expires at: ${expires_at}`);
  out.push('');

  // Render QR code
  await qrFn(pairUrl);

  out.push('');
  out.push('Waiting for device to pair (Ctrl-C to cancel)...');

  // Poll pair/status every 2s until consumed, expired, or interrupted
  while (true) {
    await pollFn(2000);

    let statusResult;
    try {
      statusResult = await serverRequest(
        port,
        `/api/auth/pair/status?code=${encodeURIComponent(code)}`,
        { method: 'GET', headers: { 'x-compose-token': token } },
      );
    } catch {
      out.push('Warning: lost connection to server while polling.');
      break;
    }

    if (statusResult.status !== 200) {
      out.push(`Polling error (${statusResult.status}): ${JSON.stringify(statusResult.body)}`);
      break;
    }

    const status = statusResult.body.status;
    if (status === 'consumed') {
      out.push('Paired! Device successfully authenticated.');
      break;
    } else if (status === 'expired') {
      out.push('Pairing code expired. Run `compose remote pair` again to generate a new code.');
      break;
    }
    // status === 'pending' — continue polling
  }
}

// ---------------------------------------------------------------------------
// Verb: list
// ---------------------------------------------------------------------------

async function verbList(subArgs, { port, token, out }) {
  if (!token) {
    out.push('Error: COMPOSE_API_TOKEN is not set.');
    throw new Error('COMPOSE_API_TOKEN not set');
  }

  let result;
  try {
    result = await serverRequest(port, '/api/auth/devices', {
      method: 'GET',
      headers: { 'x-compose-token': token },
    });
  } catch {
    serverNotReached(out, port);
    out.push('Make sure the server is running: compose start');
    throw new Error('server not reachable');
  }

  if (result.status !== 200) {
    out.push(`Error from server (${result.status}): ${JSON.stringify(result.body)}`);
    throw new Error('the server refused');
  }

  const devices = result.body.devices || [];
  if (devices.length === 0) {
    out.push('No paired devices.');
    return;
  }

  // Print table
  const COL = { id: 24, name: 30, paired_at: 26, last_seen: 26, revoked: 8 };
  const pad = (s, n) => String(s ?? '').slice(0, n).padEnd(n);
  const sep = '-'.repeat(COL.id + COL.name + COL.paired_at + COL.last_seen + COL.revoked + 8);

  out.push(
    `${pad('ID', COL.id)}  ${pad('Name', COL.name)}  ${pad('Paired At', COL.paired_at)}  ${pad('Last Seen', COL.last_seen)}  ${pad('Revoked', COL.revoked)}`,
  );
  out.push(sep);

  for (const d of devices) {
    out.push(
      `${pad(d.id, COL.id)}  ${pad(d.name, COL.name)}  ${pad(d.paired_at, COL.paired_at)}  ${pad(d.last_seen, COL.last_seen)}  ${pad(d.revoked, COL.revoked)}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Verb: revoke
// ---------------------------------------------------------------------------

async function verbRevoke(subArgs, { port, token, out }) {
  const deviceId = subArgs.find((a) => !a.startsWith('--'));
  if (!deviceId) {
    out.push('Usage: compose remote revoke <device-id>');
    out.push('Get device IDs with: compose remote list');
    throw new Error('Missing device-id');
  }
  if (!token) {
    out.push('Error: COMPOSE_API_TOKEN is not set.');
    throw new Error('COMPOSE_API_TOKEN not set');
  }

  let result;
  try {
    result = await serverRequest(port, `/api/auth/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
      headers: { 'x-compose-token': token },
    });
  } catch {
    serverNotReached(out, port);
    throw new Error('server not reachable');
  }

  if (result.status === 404) {
    out.push(`Device not found: ${deviceId}`);
    throw new Error('nothing was revoked');
  }
  if (result.status !== 200) {
    out.push(`Error from server (${result.status}): ${JSON.stringify(result.body)}`);
    throw new Error('the server refused');
  }
  out.push(`Revoked device: ${deviceId}`);
}

// ---------------------------------------------------------------------------
// Verb: rotate-secret
// ---------------------------------------------------------------------------

async function verbRotateSecret(subArgs, { port, token, out }) {
  if (!hasFlag(subArgs, 'yes')) {
    out.push('Error: rotate-secret requires --yes to confirm.');
    out.push('This invalidates what every paired phone holds right now and closes its connections.');
    out.push('Paired phones come back by themselves. To end them all, use: compose remote revoke-all --yes');
    out.push('');
    out.push('To proceed: compose remote rotate-secret --yes');
    throw new Error('--yes required');
  }
  if (!token) {
    out.push('Error: COMPOSE_API_TOKEN is not set.');
    throw new Error('COMPOSE_API_TOKEN not set');
  }

  let result;
  try {
    result = await serverRequest(port, '/api/auth/rotate-secret', {
      method: 'POST',
      body: {},
      headers: { 'x-compose-token': token },
    });
  } catch {
    serverNotReached(out, port);
    throw new Error('server not reachable');
  }

  if (result.status !== 200) {
    out.push(`Error from server (${result.status}): ${JSON.stringify(result.body)}`);
    throw new Error('the server refused');
  }
  out.push('Secret rotated successfully.');
  out.push('Every phone was disconnected. Paired phones come back by themselves.');
  out.push('To end them all, run: compose remote revoke-all --yes');
}

// ---------------------------------------------------------------------------
// Verb: revoke-all
// ---------------------------------------------------------------------------

async function verbRevokeAll(subArgs, { port, token, out }) {
  if (!hasFlag(subArgs, 'yes')) {
    out.push('Error: revoke-all requires --yes to confirm.');
    out.push('This ends the access of every paired phone and makes a new secret. Each phone has to be paired again.');
    out.push('');
    out.push('To proceed: compose remote revoke-all --yes');
    throw new Error('--yes required');
  }
  if (!token) {
    out.push('Error: COMPOSE_API_TOKEN is not set.');
    throw new Error('COMPOSE_API_TOKEN not set');
  }
  let result;
  try {
    result = await serverRequest(port, '/api/auth/revoke-all', { method: 'POST', body: {}, headers: { 'x-compose-token': token } });
  } catch {
    serverNotReached(out, port);
    throw new Error('server not reachable');
  }
  if (result.status !== 200) {
    out.push(`Error: the phones were not ended. ${result.body?.error || `The server answered ${result.status}.`}`);
    throw new Error('revoke-all refused');
  }
  out.push('Every phone is ended and a new secret is in use.');
  out.push('Run `compose remote pair` to pair a phone again.');
}

/** What the server that runs says about itself (`/api/health` answers without a key). Nothing is guessed. */
async function askRunningServer(port) {
  let answer;
  try {
    answer = await serverRequest(port, '/api/health', { timeoutMs: 5000 });
  } catch {
    return {
      server: `no server answers on port ${port} at 127.0.0.1 or ::1. Another port? Set COMPOSE_PORT and run this again.`,
      auth: 'unknown, no server answers',
    };
  }
  if (answer.body?.ok !== true) {
    return { server: `port ${port} answers, but not as Compose (HTTP ${answer.status})`, auth: 'unknown' };
  }
  const server = `running, answers at ${answer.origin}`;
  if (answer.body.remote === true) return { server, auth: 'enabled, other devices can connect after pairing' };
  if (answer.body.remote === false) return { server, auth: 'disabled, the server takes only this computer' };
  return { server, auth: 'unknown, the server does not say' };
}

// ---------------------------------------------------------------------------
// Verb: status
// ---------------------------------------------------------------------------

async function verbStatus(subArgs, { port, token, cwd, out, distDir, headFn }) {
  const cfg = readComposeJson(cwd);
  const publicHost = cfg.remote?.public_host || null;

  // Resolve dist dir
  const resolvedDistDir = distDir || join(COMPOSE_HOME, 'dist');

  // Sign-in and address come from the server that runs. This terminal's own settings may differ from the ones it was
  // started with, so they are never shown as the server's.
  const running = await askRunningServer(port);
  out.push(`Server:          ${running.server}`);
  out.push(`Remote auth:     ${running.auth}`);

  // Public host
  out.push(`Public host:     ${publicHost || 'not configured'}`);

  // dist/ presence
  const distExists = existsSync(resolvedDistDir);
  if (distExists) {
    out.push(`dist/ bundle:    present`);
  } else {
    out.push(`dist/ bundle:    MISSING — run npm run build before using remote access`);
  }

  // Paired device count (graceful on ECONNREFUSED)
  if (token) {
    try {
      const devResult = await serverRequest(port, '/api/auth/devices', {
        method: 'GET',
        headers: { 'x-compose-token': token },
      });
      if (devResult.status === 200) {
        const allDevices = devResult.body.devices || [];
        const activeCount = allDevices.filter((d) => !d.revoked).length;
        out.push(`Paired devices:  ${activeCount} active (${allDevices.length} total)`);
      } else {
        out.push(`Paired devices:  (could not read — server returned ${devResult.status})`);
      }
    } catch {
      out.push(`Paired devices:  (server not running on port ${port})`);
    }
  } else {
    out.push('Paired devices:  (COMPOSE_API_TOKEN not set — cannot query server)');
  }

  // Public host reachability check
  if (publicHost) {
    const headUrl = `${publicHost.replace(/\/$/, '')}/api/health`;
    out.push(`Checking: HEAD ${headUrl}`);
    const checkFn = headFn || defaultHeadCheck;
    try {
      const headResult = await checkFn(headUrl);
      if (headResult.ok) {
        out.push(`Public host:     reachable (HTTP ${headResult.status})`);
      } else {
        out.push(`Public host:     UNREACHABLE (HTTP ${headResult.status || 'no response'})`);
        out.push(`Check that your tunnel is running and forwarding to port ${port}.`);
      }
    } catch {
      out.push('Public host:     UNREACHABLE (error during HEAD check)');
    }
  } else {
    out.push('');
    out.push('To configure remote access:');
    out.push(`  1. Start a tunnel to port ${port} (Tailscale Funnel, Cloudflare Tunnel, ngrok, etc.)`);
    out.push('  2. Run: compose remote pair --public-host=<your-tunnel-URL>');
  }

  if (!token) {
    throw new Error(
      'remote status incomplete: paired-device query skipped because COMPOSE_API_TOKEN is not set.'
    );
  }
}

// ---------------------------------------------------------------------------
// Main dispatcher
// ---------------------------------------------------------------------------

/**
 * Run a remote subcommand.
 *
 * @param {string[]} subArgs  Arguments after "remote" (e.g. ['pair', '--public-host=...'])
 * @param {object}  opts
 * @param {number}  [opts.port=4001]        Server port
 * @param {string}  [opts.token]            COMPOSE_API_TOKEN (default: process.env.COMPOSE_API_TOKEN)
 * @param {string}  [opts.cwd]              Project root (default: process.cwd())
 * @param {object}  [opts.lines]            Output collector with .push(line) (default: prints to stdout)
 * @param {function}[opts.qr]               QR renderer: (url) => void | Promise<void>
 * @param {function}[opts.poll]             Delay: (ms) => Promise<void>
 * @param {string}  [opts.distDir]          Path to dist/ (status verb)
 * @param {function}[opts.headFn]           HEAD check fn (status verb)
 */
export async function runRemoteCommand(subArgs, opts = {}) {
  const {
    port = 4001,
    token = process.env.COMPOSE_API_TOKEN,
    cwd = process.cwd(),
    lines = null,
    qr = null,
    poll = null,
    distDir = undefined,
    headFn = undefined,
  } = opts;

  // Output collector: use provided array/object or fall back to stdout
  const out = lines || { push: (l) => console.log(l) };

  // Default QR renderer (qrcode-terminal, dynamically imported to avoid test dep issues)
  const qrFn = qr || (async (url) => {
    const { default: qrcode } = await import('qrcode-terminal');
    qrcode.generate(url, { small: true });
  });

  // Default poll (sleep)
  const pollFn = poll || ((ms) => new Promise((r) => setTimeout(r, ms)));

  const sub = subArgs[0];
  const rest = subArgs.slice(1);

  const ctx = { port, token, cwd, out, qrFn, pollFn, distDir, headFn };

  switch (sub) {
    case 'pair':
      return verbPair(rest, ctx);

    case 'list':
      return verbList(rest, ctx);

    case 'revoke':
      return verbRevoke(rest, ctx);

    case 'rotate-secret':
      return verbRotateSecret(rest, ctx);

    case 'revoke-all':
      return verbRevokeAll(rest, ctx);

    case 'status':
      return verbStatus(rest, ctx);

    default: {
      out.push('Usage: compose remote <subcommand>');
      out.push('');
      out.push('Subcommands:');
      out.push('  pair [--public-host=URL] [--name=NAME]   Pair a new device via QR code');
      out.push('  list                                     List paired devices');
      out.push('  revoke <device-id>                       Revoke a paired device');
      out.push('  rotate-secret --yes                      New signing secret; paired phones reconnect by themselves');
      out.push('  revoke-all --yes                         End every paired phone and make a new secret');
      out.push('  status                                   Show remote config and server health');
      if (sub && sub !== '--help' && sub !== '-h') {
        out.push(`\nUnknown subcommand: ${sub}`);
      }
      break;
    }
  }
}
