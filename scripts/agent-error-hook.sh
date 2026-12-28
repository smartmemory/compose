#!/bin/bash
# RETIRED in 2.0: this hook sends no key, so the Compose server refuses it (server/write-authority.js).
# Compose follows its own agents without it (server/agent-hooks.js). Remove it from your Claude settings.
#
# agent-error-hook.sh — PostToolUseFailure hook that forwards tool errors to Compose server.
#
# Receives JSON on stdin from Claude Code with tool_name, tool_input, error.
# POSTs to the Compose error endpoint for classification and UI display.
#
# Fire-and-forget, non-blocking.

INPUT=$(cat)

TOOL=$(echo "$INPUT" | jq -r '.tool_name // empty')
[ -z "$TOOL" ] && exit 0

# Extract fields
TOOL_INPUT=$(echo "$INPUT" | jq -c '.tool_input // {}')
ERROR=$(echo "$INPUT" | jq -r '.error // empty' | head -c 500)

# Whose report it is: the agent's session, and its number for this one tool call
SENDER=$(echo "$INPUT" | jq -c '{sessionId: .session_id, agentId: .agent_id, eventId: .tool_use_id}')

# Build POST body safely with jq
BODY=$(jq -n --argjson sender "$SENDER" --arg tool "$TOOL" --argjson input "$TOOL_INPUT" --arg error "$ERROR" \
  '{tool: $tool, input: $input, error: $error} + $sender')

# Fire and forget
curl -s -m 1 -X POST http://localhost:3001/api/agent/error \
  -H 'Content-Type: application/json' \
  -d "$BODY" \
  > /dev/null 2>&1 &

exit 0
