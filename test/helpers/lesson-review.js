// The disposable lesson store of test/ui/lesson-review-runs.mjs and whether the Stratum in use can record proposals at all.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveStratumBin } from '../../lib/stratum-engine.js';

const probe = spawnSync(process.execPath, [resolveStratumBin('cli'), 'learn', 'propose'], { encoding: 'utf8' });
export const tooOld = /learn propose/.test(probe.stderr) ? false : 'the installed Stratum records no proposals';

export function reviewStore() {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'test_lesson_ui_')));
  const ids = JSON.parse(execFileSync(process.execPath, ['test/ui/lesson-review-runs.mjs', parent],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  return { parent, ids, root: join(parent, 'test-history'), remove: () => rmSync(parent, { recursive: true, force: true }),
    env: { STRATUM_STATE_ROOT: join(parent, 'flows'), STRATUM_GUARDS_DIR: join(parent, 'guards') } };
}
