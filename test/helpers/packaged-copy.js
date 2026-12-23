// A copy of the shipped server files laid out like an npm install (no .git, so no Vite and no shared PID file).
// Lets a test start the real supervisor or server without touching a cockpit that runs from this checkout.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** `{dir, home, project, start}`; everything lives in one temp folder that is removed after the test. */
export function packagedCopy(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-packaged-')));
  const children = [];
  t.after(async () => {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await new Promise((done) => child.once('exit', done));
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const install = join(dir, 'install'), home = join(dir, 'home'), project = join(dir, 'sample');
  mkdirSync(home);
  mkdirSync(join(project, '.compose/data'), { recursive: true });
  writeFileSync(join(project, '.compose/compose.json'), '{}');
  mkdirSync(install);
  writeFileSync(join(install, 'package.json'), readFileSync(join(REPO, 'package.json')));
  for (const entry of JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).files) {
    const name = entry.replace(/\/\*\*$/, '');
    if (name !== 'dist' && existsSync(join(REPO, name))) cpSync(join(REPO, name), join(install, name), { recursive: true });
  }
  symlinkSync(realpathSync(join(REPO, 'node_modules')), join(install, 'node_modules'));
  /** Start one of the shipped entry files. `output()` is everything printed so far, `exited` resolves to the exit code. */
  const start = (entry, env) => {
    const child = spawn(process.execPath, [join(install, entry)], {
      cwd: install, stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, HOME: home, COMPOSE_TARGET: project, ...env },
    });
    children.push(child);
    let text = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { text += chunk; });
    return { child, output: () => text, exited: new Promise((done) => child.once('close', done)) };
  };
  return { dir, home, project, start };
}

/** A free port of the test range. The supervisor kills whatever listens on its ports, so never hand it a used one. */
export async function freeTestPort() {
  for (let i = 0; i < 50; i++) {
    const port = 19000 + Math.floor(Math.random() * 1000);
    const free = await new Promise((done) => {
      const probe = net.createServer();
      probe.once('error', () => done(false));
      probe.listen(port, '127.0.0.1', () => probe.close(() => done(true)));
    });
    if (free) return port;
  }
  throw new Error('no free port in 19000-19999');
}
