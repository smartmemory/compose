#!/usr/bin/env bash
# On-demand supervised start of the Compose cockpit (API 4001, agent 4002, UI 5195), all on 127.0.0.1.
# Usage: scripts/cockpit.sh start|stop|status. Works from any source checkout with `node` on PATH.
# Environment overrides: PORT, AGENT_PORT, VITE_PORT (or COCKPIT_PORTS for all three), COCKPIT_NODE (Node binary),
# COCKPIT_ENV_EXEC (a command prefix that loads the gate's JEV_API_KEY and execs the rest; empty turns it off),
# COMPOSE_FLEET_PYTHON (Python 3.12+ for the optional fleet readers), COCKPIT_RUN (pidfile and log dir, default ~/.compose/run).
# The pinned Node and Python paths below are the maintainer's defaults. They are used only when they exist,
# otherwise the script falls back to `node` and `python3` on PATH. A path you set yourself that is missing is a warning.
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN="${COCKPIT_RUN:-${COMPOSE_RUN_DIR:-$HOME/.compose/run}}"
PIDFILE="$RUN/cockpit.pid"
LOG="$RUN/cockpit.log"
# COCKPIT_PORTS (space-separated) overrides the three ports for tests; the default is the same env names the supervisor reads.
PORTS="${COCKPIT_PORTS:-${PORT:-4001} ${AGENT_PORT:-4002} ${VITE_PORT:-5195}}"
ENTRY="${COCKPIT_ENTRY:-server/supervisor.js}"  # relative to the repo root; tests point it at a stub
# The cockpit runs on the pinned Node, not whichever `node` is first in the caller's PATH (detached jobs put Homebrew node 26 first;
# three restarts on 2026-11-02 landed on it). COCKPIT_NODE overrides. Its bin dir also leads PATH so the supervisor's spawned
# children (vite) resolve the same node.
NODE="${COCKPIT_NODE:-$HOME/.nvm/versions/node/v22.22.3/bin/node}"
if [ -x "$NODE" ]; then PATH="$(dirname "$NODE"):$PATH"; export PATH
else
  [ -n "${COCKPIT_NODE:-}" ] && echo "cockpit.sh: WARNING COCKPIT_NODE=$NODE not found, falling back to $(command -v node) from PATH" >&2
  NODE=node
fi
# Our Python scripts (sm_status, owner_queue, usage_watch, estimate, notify_client) need 3.12+, and a bare `python3` on the
# cockpit's PATH is Apple's /usr/bin 3.9 (owner 2026-11-03 "we're on 3.13 across the board"). Every server reader and the notify
# gate take COMPOSE_FLEET_PYTHON (fleet-routes.js, ribbon-routes.js, usage-routes.js, ops-status-routes.js, notify-gate.js).
PY="${COMPOSE_FLEET_PYTHON:-$HOME/miniconda3/envs/py313/bin/python3}"
if [ -x "$PY" ]; then COMPOSE_FLEET_PYTHON="$PY"; export COMPOSE_FLEET_PYTHON
elif [ -n "${COMPOSE_FLEET_PYTHON:-}" ]; then echo "cockpit.sh: WARNING python $PY not found, the fleet readers fall back to $(command -v python3) from PATH" >&2; fi

# The gate's Jev key (lib/gate-jev.js): the wrapper asks the Mac secrets helper for it and execs node, so the pid stays the
# supervisor's. It warns in $LOG and starts without the key when the helper has none. Split on spaces on purpose.
if [ -z "${COCKPIT_ENV_EXEC+set}" ] && [ -x "$HOME/.claude/scripts/fleet_env_exec.py" ]; then
  COCKPIT_ENV_EXEC="$HOME/.claude/scripts/fleet_env_exec.py jev-key --"
fi

alive() { [ -n "${1:-}" ] && kill -0 "$1" 2>/dev/null; }
# The moment a process began. A number in the pidfile can belong to another program by now (after a reboot, say), so a process is
# ours only when this matches what start wrote down. A pidfile of an older version has no moment: the command must name $ENTRY.
began() {
  if [ -r "/proc/$1/stat" ]; then sed 's/.*) //' "/proc/$1/stat" 2>/dev/null | awk '{print $20}'
  else LC_ALL=C TZ=UTC ps -o lstart= -p "$1" 2>/dev/null; fi
}
same() { alive "$1" && [ -n "$2" ] && [ "$(began "$1")" = "$2" ]; }
ours() {
  alive "${1:-}" || return 1
  if [ -s "$PIDFILE.start" ]; then same "$1" "$(cat "$PIDFILE.start")"
  else ps -ww -o command= -p "$1" 2>/dev/null | grep -qF -- "$ENTRY"; fi
}
sup_pid() { [ -f "$PIDFILE" ] && cat "$PIDFILE"; }
listening() { lsof -nP -iTCP@127.0.0.1:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

cmd_status() {
  local pid; pid="$(sup_pid)"
  if ours "$pid"; then echo "supervisor: running pid $pid"; else echo "supervisor: stopped"; fi
  for p in $PORTS; do
    if listening "$p"; then echo "port $p: listening on 127.0.0.1"; else echo "port $p: down"; fi
  done
  ours "$pid"
}

# The wiki owner token: when the project's `.compose/compose.json` wiki block names a token env var that is not already set,
# read the Mac wiki host's sealed 0600 file (wiki `mac_host.sealed_dir_default`, `wiki-owner-token`) into that var for the
# supervisor only. The value is never echoed. The supervisor hands it to the API server alone (`wikiChildEnv`).
WIKI_SEALED_DIR="${WIKI_SEALED_DIR:-$HOME/.config/smartmemory-wiki/sealed}"
wiki_token_name() {
  "$NODE" --input-type=module -e "import { readWikiConfig, checkWikiConfig } from './server/wiki-routes.js'; const c = checkWikiConfig(readWikiConfig(process.argv[1])); if (c.ok) console.log(c.tokenEnv);" "${COMPOSE_TARGET:-$HERE}" 2>/dev/null
}
# Exports the var named $1 from the sealed file $2 unless the var is already set. A symlink is never read.
# Returns 1 when the file is missing, empty or a symlink. The value is never echoed.
load_sealed_var() {
  local name="$1" f="$WIKI_SEALED_DIR/$2"
  [ -n "${!name:-}" ] && return 0
  if [ ! -L "$f" ] && [ -f "$f" ] && [ -r "$f" ] && [ -s "$f" ]; then export "$name=$(<"$f")"; return 0; fi
  return 1
}
load_wiki_token() {
  local name; name="$(cd "$HERE" && wiki_token_name)"
  [ -n "$name" ] || return 0
  local f="$WIKI_SEALED_DIR/wiki-owner-token"
  load_sealed_var "$name" wiki-owner-token || echo "wiki token: $name not set and $f is missing, the Wiki tab will answer token_missing"
}

# The LOCAL SmartMemory key for Recall (COMP-COCKPIT-WIRING-1 gap 6): the env var named by `smartmemory.apiKeyEnv`,
# from the sealed file `compose-sm-key` in the same dir (written by scripts/sealed-put.mjs). Loaded only when the
# smartmemory block is enabled and its baseUrl is loopback (`smartmemoryKeyEnv`). API server only, like the wiki token.
sm_key_name() {
  "$NODE" --input-type=module -e "import { getSmartmemoryConfig, smartmemoryKeyEnv } from './lib/smartmemory-config.js'; const n = smartmemoryKeyEnv(getSmartmemoryConfig(process.argv[1])); if (n) console.log(n);" "${COMPOSE_TARGET:-$HERE}" 2>/dev/null
}
load_sm_key() {
  local name; name="$(cd "$HERE" && sm_key_name)"
  [ -n "$name" ] || return 0
  load_sealed_var "$name" compose-sm-key || echo "smartmemory key: $name not set and $WIKI_SEALED_DIR/compose-sm-key is missing, Recall will answer missing api key"
}

cmd_start() {
  mkdir -p "$RUN"
  if ours "$(sup_pid)"; then echo "already running pid $(sup_pid)"; return 0; fi
  for p in $PORTS; do
    if lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then
      echo "port $p is already in use, refusing to start (python3 ~/.claude/scripts/port_check.py $p)"; return 1
    fi
  done
  # The backgrounded process is `node` itself with stdin from /dev/null and stdout+stderr to $LOG, so it holds no fd of the
  # caller. Backgrounding the whole `cd && nohup node` list (the old form) left a wrapper subshell that kept the caller's
  # stdout open for as long as the cockpit ran, so `cockpit.sh start | tail` never saw EOF. $PIDFILE now holds node's pid.
  (
    load_wiki_token; load_sm_key
    cd "$HERE" || exit 1
    # shellcheck disable=SC2086
    nohup ${COCKPIT_ENV_EXEC:-} "$NODE" "$ENTRY" < /dev/null > "$LOG" 2>&1 &
    echo $! > "$PIDFILE"
    began $! > "$PIDFILE.start"
  )
  local deadline=$((SECONDS+90))
  for p in $PORTS; do
    until listening "$p"; do
      if ! alive "$(sup_pid)"; then echo "supervisor exited early, see $LOG"; return 1; fi
      if [ $SECONDS -ge $deadline ]; then echo "port $p did not answer in 90s, see $LOG"; return 1; fi
      sleep 1
    done
  done
  echo "cockpit up: http://127.0.0.1:5195 (pid $(sup_pid), log $LOG)"
}

cmd_stop() {
  local pid; pid="$(sup_pid)"
  if ! ours "$pid"; then echo "not running"; rm -f "$PIDFILE" "$PIDFILE.start"; return 0; fi
  local start; start="$(began "$pid")"
  # Only the supervisor's own children, by pid and start moment captured here. Never pkill.
  local kids=() k; for k in $(pgrep -P "$pid" || true); do kids+=("$k $(began "$k")"); done
  same "$pid" "$start" && kill -TERM "$pid" 2>/dev/null
  local i=0
  while same "$pid" "$start" && [ $i -lt 10 ]; do sleep 1; i=$((i+1)); done
  same "$pid" "$start" && kill -KILL "$pid" 2>/dev/null
  for k in ${kids[@]+"${kids[@]}"}; do same "${k%% *}" "${k#* }" && kill -TERM "${k%% *}" 2>/dev/null; done
  sleep 1
  for k in ${kids[@]+"${kids[@]}"}; do same "${k%% *}" "${k#* }" && kill -KILL "${k%% *}" 2>/dev/null; done
  rm -f "$PIDFILE" "$PIDFILE.start"
  echo "stopped"
}

# Sourced by test/wiki-token-env.test.js, which calls load_wiki_token and load_sm_key directly.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  case "${1:-}" in
    start) cmd_start ;;
    stop) cmd_stop ;;
    status) cmd_status ;;
    *) echo "usage: $0 start|stop|status" >&2; exit 2 ;;
  esac
fi
