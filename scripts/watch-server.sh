#!/usr/bin/env bash
# watch-server.sh — restart the Compose :4001 API server on source changes (dev).
#
# Refuses when the port is in use and names the program that holds it (it never ends one), then runs
# the server under Node's built-in --watch so any change in the loaded module graph
# (server/**, lib/**) triggers a clean restart. server/index.js handles SIGTERM with
# process.exit(0), so the port releases cleanly between restarts.
#
# Scope: the :4001 API server only. For the full stack (agent server :4002 + Vite),
# use `npm run dev:server` (the supervisor) — it crash-restarts but does NOT watch files.
#
# Usage: npm run dev:watch   (or: bash scripts/watch-server.sh ; PORT=4099 to override)
set -euo pipefail

PORT="${PORT:-4001}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# Nothing is ended here: this script keeps no record of what it started, so it cannot prove that a listener is its own.
node --input-type=module -e '
  import { blockedSentence, inspectPort, nextFreePort } from "./server/port-owner.js";
  const port = Number(process.argv[1]);
  const seen = await inspectPort(port);
  if (seen) {
    const free = { PORT: await nextFreePort(port, [port]) };
    console.error("[watch-server] " + blockedSentence([{ ...seen, env: "PORT" }], free, "The server did not start", "npm run dev:watch"));
    process.exit(1);
  }
' "$PORT"

echo "[watch-server] node --watch server/index.js on :$PORT — edit server/** or lib/** to restart (Ctrl-C to stop)"
exec env PORT="$PORT" node --watch server/index.js
