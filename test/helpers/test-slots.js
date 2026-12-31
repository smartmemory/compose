/** A home of its own, a made-up limiter and the setting that names it. Import before anything that asks for the home folder. */
import './git-env-scrub.js';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';

const home = realpathSync(mkdtempSync(join(tmpdir(), 'test-slots-home-')));
process.env.HOME = home;
delete process.env.COMPOSE_TEST_SLOT_FILE; // these tests read the file a person writes, in this home
after(() => rmSync(home, { recursive: true, force: true }));

export const LIMITER = fileURLToPath(new URL('../fixtures/made-up-limiter.mjs', import.meta.url));
export const settingPath = join(home, '.compose', 'settings', 'test-slot.json');
export const until = async (holds, what, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(done => setTimeout(done, 25))) if (await holds()) return;
  throw new Error('not seen in time: ' + what);
};

export function nameSetting(t, setting) {
  mkdirSync(join(home, '.compose', 'settings'), { recursive: true });
  writeFileSync(settingPath, typeof setting === 'string' ? setting : JSON.stringify(setting));
  t.after(() => rmSync(settingPath, { force: true }));
}

/** Names the made-up limiter for every project of this home. `taken` fills a slot by hand, as another program would. */
export function limiter(t, { slots = 1, ...setting } = {}) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'made-up-limiter-')));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const command = [process.execPath, LIMITER, folder, String(slots), '--'];
  nameSetting(t, { command, ...setting });
  const log = () => { try { return readFileSync(join(folder, 'log'), 'utf8').trim().split('\n'); } catch { return []; } };
  return {
    folder, command, log,
    count: word => log().filter(line => line.startsWith(word)).length,
    held: () => readdirSync(folder).filter(name => name.startsWith('slot-')),
    fill(number = 1) { mkdirSync(join(folder, 'slot-' + number)); writeFileSync(join(folder, 'slot-' + number, 'holder'), String(process.pid)); },
    free(number = 1) { rmSync(join(folder, 'slot-' + number), { recursive: true, force: true }); },
  };
}
