// Both sides of the MCP connection identify the installed Compose package.
import { readFileSync } from 'node:fs';

export const COMPOSE_VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
