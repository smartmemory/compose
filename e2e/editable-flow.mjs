// Give a disposable server and its development UI their own session, as the
// supervisor does. Never change permissions on the shared read-only fixture.
import { randomUUID } from 'node:crypto';
import { startServer, startCockpit, stopAll } from '../scripts/flows/flow-env.mjs';

export async function editableFlow(sandbox) {
  const taken = new Set();
  const previous = { ...process.env };
  let server, ui;
  const stop = () => stopAll(ui?.child, server?.child);
  try {
    process.env.COMPOSE_API_TOKEN = process.env.VITE_COMPOSE_API_TOKEN = randomUUID();
    server = await startServer(sandbox, taken);
    // Exercise the production bundle with the same local browser access as an install.
    ui = process.env.COMPOSE_PACKAGED_UI === '1' ? { base: server.base } : await startCockpit(sandbox, server, taken);
    const token = process.env.COMPOSE_API_TOKEN;
    // Only the disposable server accepts this test session. Keep it inside
    // the fixture and use the same gate creation route as the CLI.
    const openGate = async data => {
      const res = await fetch('http://127.0.0.1:' + server.port + '/api/vision/gates', {
        method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', 'x-compose-token': token },
        body: JSON.stringify(data),
      });
      if (res.status !== 201) throw new Error('Gate fixture failed with HTTP ' + res.status);
      return res.json();
    };
    // Only invalid requests are needed for the large confirmation parser check.
    const checkInvalidList = features => fetch('http://127.0.0.1:' + server.port + '/api/build/start', {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', 'x-compose-token': token },
      body: JSON.stringify({ mode: 'all', features, revisions: [] }),
    });
    return { base: ui.base, stop, openGate, checkInvalidList };
  } catch (error) {
    await stop();
    throw error;
  } finally {
    for (const key of ['COMPOSE_API_TOKEN', 'VITE_COMPOSE_API_TOKEN']) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}
