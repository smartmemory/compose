/**
 * Loaded with --import in a child process: the first write that touches KILL_WRITE_AT (the file itself, or a file that
 * starts with its name, as a temporary one beside it does) stops half-way, and the process is killed there.
 * What the disk holds then is what a kill at the worst moment leaves. With WRITE_ERROR the write fails with that code
 * instead, as on a full disk, and the process goes on.
 */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';

const real = { ...fs };
const spelled = (path) => {
  const full = resolve(String(path));
  try { return join(real.realpathSync(dirname(full)), basename(full)); } catch { return full; }
};
const target = spelled(process.env.KILL_WRITE_AT);
const opened = new Map();
const nameOf = (file) => (typeof file === 'number' ? opened.get(file) : spelled(file));
const hit = (file) => { const name = nameOf(file); return name !== undefined && name.startsWith(target); };
const die = () => {
  if (process.env.WRITE_ERROR) throw Object.assign(new Error(process.env.WRITE_ERROR + ': no space left on device, write'), { code: process.env.WRITE_ERROR, syscall: 'write' });
  process.kill(process.pid, 'SIGKILL'); for (;;); };
const half = (data) => { const bytes = Buffer.from(data); return bytes.subarray(0, Math.floor(bytes.length / 2)); };

fs.openSync = (path, ...rest) => { const fd = real.openSync(path, ...rest); opened.set(fd, spelled(path)); return fd; };
fs.closeSync = (fd) => { opened.delete(fd); return real.closeSync(fd); };
fs.writeFileSync = (file, data, options) => {
  if (!hit(file)) return real.writeFileSync(file, data, options);
  real.writeFileSync(file, half(data), options);
  return die();
};
fs.writeSync = (fd, data, ...rest) => {
  if (!hit(fd)) return real.writeSync(fd, data, ...rest);
  real.writeSync(fd, half(data));
  return die();
};
fs.copyFileSync = (from, to, mode) => {
  if (!hit(to)) return real.copyFileSync(from, to, mode);
  real.writeFileSync(to, half(real.readFileSync(from)), { flag: mode ? 'wx' : 'w' });
  return die();
};
fs.promises.writeFile = async (file, data, options) => fs.writeFileSync(file, data, options);
syncBuiltinESMExports();
