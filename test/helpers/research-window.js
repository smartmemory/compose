// One browser window on the real research routes, for UI tests. Only the origin of the requests is stubbed.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setSensitiveToken } from '../../src/lib/compose-api.js';
import { setWorkspaceId } from '../../src/lib/wsFetch.js';
import { setRemoteMode } from '../../src/lib/wsUrl.js';

const TOKEN = 'research-window';
const original = globalThis.fetch;

export async function openWindow() {
  const child = spawn(process.execPath, ['test/helpers/research-server.js'], { env: { ...process.env, COMPOSE_API_TOKEN: TOKEN }, stdio: ['pipe', 'pipe', 'inherit'] });
  let project;
  for await (const line of createInterface({ input: child.stdout })) if (line.startsWith('{')) { project = JSON.parse(line); break; }
  const page = { project, drop: false, child };
  const socket = globalThis.WebSocket;
  globalThis.WebSocket = class { close() {} send() {} };
  globalThis.fetch = async (url, options) => {
    const response = await original(new URL(url, project.origin).href, options);
    if (page.drop && options?.method === 'POST') { page.drop = false; throw new TypeError('connection lost'); }
    return response;
  };
  setWorkspaceId(project.id);
  setSensitiveToken(TOKEN);
  page.get = async (path) => (await original(project.origin + path, { headers: { 'X-Compose-Workspace-Id': project.id } })).json();
  const send = (method) => async (path, body) => (await original(project.origin + path, { method,
    headers: { 'Content-Type': 'application/json', 'X-Compose-Workspace-Id': project.id, 'x-compose-token': TOKEN },
    body: JSON.stringify(body) })).json();
  page.post = (path, body) => send('POST')(path, { mark: crypto.randomUUID(), ...body });
  page.patch = send('PATCH');
  page.close = async () => {
    setRemoteMode(false); setWorkspaceId(null); setSensitiveToken(null);
    globalThis.fetch = original; globalThis.WebSocket = socket;
    sessionStorage.clear(); history.replaceState(null, '', '/');
    child.stdin.end();
    await once(child, 'exit');
  };
  return page;
}
