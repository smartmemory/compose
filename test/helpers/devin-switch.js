/** Stratum's switch for Devin with a stand-in file: no test ever reads or writes the one of the person. */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadDevinSwitch } from '../../lib/devin-switch.js';

export async function standInSwitch(t, on = false) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'devin-switch-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'config.toml');
  writeFileSync(path, '# mine\n[protectedRoots]\nallowDevin = ' + on + '\n');
  return { path, dir, devin: await loadDevinSwitch({ path }) };
}
