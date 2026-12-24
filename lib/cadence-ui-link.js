/**
 * cadence-ui-link.js — where Compose finds the sibling `@cadence/ui` package (COMPOSE-CADENCE-TAB-1).
 *
 * Mac workspace link, no npm publish: the package lives in the Cadence checkout at
 * `<reg>/my/forge/cadence/ui`. `COMPOSE_CADENCE_UI_DIR` overrides it; the value `none` forces
 * "absent" (used to prove the stub build). Absent means the Vite alias points at a stub and the
 * Cadence tab is hidden in development. A package build (`npm run build:package` sets `COMPOSE_REQUIRE_CADENCE=1`)
 * stops instead, unless `none` says that it goes without the Cadence screens on purpose.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SIBLING = ['forge', 'cadence', 'ui'];

// Once per process: Vite and the Tailwind config each load their own copy of this file (as in wiki-components-link.js).
function warnOnce(msg) {
  if (process.env.COMPOSE_CADENCE_UI_WARNED) return;
  process.env.COMPOSE_CADENCE_UI_WARNED = '1';
  console.warn(`WARNING [cadence-ui] ${msg}`);
}

/** @returns {string|null} absolute path of the Cadence ui package, or null when absent. */
export function resolveCadenceUiDir(env = process.env) {
  const raw = env.COMPOSE_CADENCE_UI_DIR;
  if (raw === 'none') {
    if (env.COMPOSE_REQUIRE_CADENCE === '1') warnOnce('COMPOSE_CADENCE_UI_DIR=none: this package is built without the Cadence screens.');
    return null;
  }
  // `<reg>/my/forge/compose/lib` -> `<reg>/my`; worktrees sit two levels deeper (<repo>/.worktrees/<name>).
  const candidates = raw
    ? [resolve(raw)]
    : [resolve(__dirname, '..', '..', '..', ...SIBLING), resolve(__dirname, '..', '..', '..', '..', '..', ...SIBLING)];
  const dir = candidates.find((c) => existsSync(resolve(c, 'src', 'index.ts')) && existsSync(resolve(c, 'server', 'handler.mjs'))) ?? null;
  if (!dir && env.COMPOSE_REQUIRE_CADENCE === '1') {
    throw new Error('Packaged Compose requires the Cadence screens. Put the Cadence checkout beside Compose or set COMPOSE_CADENCE_UI_DIR to its ui folder. To pack without them on purpose, set COMPOSE_CADENCE_UI_DIR=none.');
  }
  return dir;
}
