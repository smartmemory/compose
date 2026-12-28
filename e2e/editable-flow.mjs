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
    ui = await startCockpit(sandbox, server, taken);
    return { base: ui.base, stop };
  } catch (error) {
    stop();
    throw error;
  } finally {
    for (const key of ['COMPOSE_API_TOKEN', 'VITE_COMPOSE_API_TOKEN']) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}
