// Import this in a test file whose code asks a Compose server (a build, a status change, the vision writer). Run on its own,
// without the npm test preload, such a file would otherwise ask the default port 4001, where the owner's cockpit may run.
import { deadPortSync } from './dead-port.js';

if (!process.env.COMPOSE_PORT) process.env.COMPOSE_PORT = deadPortSync();
