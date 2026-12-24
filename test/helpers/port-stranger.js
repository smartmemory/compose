// A harmless program of somebody else that holds a port, in a process of its own. Used to show that Compose leaves it alone.
import { spawn } from 'node:child_process';

const CODE = `
  const [port, host, stubborn] = process.argv.slice(1);
  if (stubborn === 'stubborn') process.on('SIGTERM', () => console.log('asked'));
  const open = () => {
    const server = require('node:net').createServer((socket) => socket.end());
    server.once('error', () => setTimeout(open, 20));
    server.listen({ port: Number(port), host, ipv6Only: host === '::1' }, () => console.log('listening'));
  };
  open();
  setTimeout(() => process.exit(), 120000);
`;

/** `wait: false` returns before it has the port: it keeps trying until the port is free. */
export async function stranger(t, port, { host = '127.0.0.1', stubborn = false, wait = true } = {}) {
  const child = spawn(process.execPath, ['-e', CODE, String(port), host, stubborn ? 'stubborn' : ''], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = new Promise((done) => child.once('exit', done));
  let text = '';
  const listening = new Promise((done) => child.stdout.on('data', (chunk) => { text += chunk; if (text.includes('listening')) done(); }));
  const end = async () => { child.kill('SIGKILL'); await ended; };
  t.after(end);
  if (wait) await listening;
  return { pid: child.pid, child, listening, end, output: () => text, alive: () => child.exitCode === null && child.signalCode === null };
}
