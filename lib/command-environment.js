/** What a program started for a build may know of Compose's own environment. */
import { maskSecrets } from './mask-secrets.js';

/** The connectors take these from an agent, which signs in with its own account. */
export const SENSITIVE_ENV_VARS = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'CLAUDE_API_KEY', 'CLAUDECODE'];

/** The key of the Compose server. It opens the decisions of the person, and an agent is not the person, in a build or not. */
const isServerKey = name => /COMPOSE_API_TOKEN$/.test(name);
export const withoutServerKey = env => Object.fromEntries(Object.entries(env).filter(([name]) => !isServerKey(name)));

// 1. What is a credential?

const NAMED = /TOKEN(?!IZ)|SECRET|PASSW|PASSPHRASE|CREDENTIAL|API_?KEY|ASKPASS|(?:^|_)(?:KEYS?|AUTH|PAT|PASS|COOKIES?|DSN)(?:_|$)|._PWD$|^VSCODE_GIT_/i;
const SWITCH = /^(?:[01]?|true|false|on|off|yes|no|enabled|disabled)$/i;
const PROXY = /^(?:https?|all|ftp|no)_proxy$/i;
const SIGNED_URL = /\bhttps?:\/\/[^/\s@]+@|\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@]*:[^/\s@]+@/i;
const GIT_SETTING = /^GIT_CONFIG_(?:COUNT|(?:KEY|VALUE)_\d+)$/;

function isCredential(name, value) {
  if (!value || SWITCH.test(value) || PROXY.test(name)) return false; // an agent reaches its model through the proxy
  if (/(?:TOKENS|TTL)$/i.test(name) && /^\d+$/.test(value)) return false; // a limit, not a key
  if (NAMED.test(name) && !GIT_SETTING.test(name)) return true;
  return SIGNED_URL.test(value) || value.includes('PRIVATE KEY-----') || maskSecrets(value) !== value;
}

// Git numbers its settings, so one that holds a credential takes the others along.
const gitSettingsHoldOne = env => Object.entries(env).some(([name, value]) => GIT_SETTING.test(name) &&
  (isCredential(name, value) || /extraheader|credential|password|token/i.test(value)));

/** The names of what a build does not get. COMPOSE_BUILD_KEEP_ENV names what the person gives to it all the same. */
export function credentialsIn(env, keep = []) {
  const wanted = new Set((process.env.COMPOSE_BUILD_KEEP_ENV ?? '').split(/[\s,]+/));
  const all = gitSettingsHoldOne(env);
  return Object.keys(env).filter(name => {
    if (isServerKey(name)) return true;
    if (wanted.has(name) || keep.some(pattern => pattern.test(name))) return false;
    return GIT_SETTING.test(name) ? all : isCredential(name, env[name]);
  });
}

// 2. Who keeps which?

const on = value => Boolean(value) && !/^(?:0|false|no|off)$/i.test(value);

/** What Claude Code signs in with. The key of a cloud only when the person chose that cloud for Claude. */
export const claudeLogin = env => [/^CLAUDE_CODE_(?:OAUTH_|CLIENT_)/, /^ANTHROPIC_(?:AUTH_TOKEN|CUSTOM_HEADERS)$/,
  ...(on(env.CLAUDE_CODE_USE_BEDROCK) ? [/^AWS_/] : []),
  ...(on(env.CLAUDE_CODE_USE_VERTEX) ? [/^GOOGLE_APPLICATION_CREDENTIALS$/] : []),
  ...(on(env.CLAUDE_CODE_USE_FOUNDRY) ? [/^ANTHROPIC_FOUNDRY_API_KEY$/] : [])];

/** One Stratum process starts every agent. It takes the keys that an agent does not need out of its environment. */
export const engineLogins = env => [...claudeLogin(env), /^(?:OPENAI|CODEX|AZURE_OPENAI)_API_KEY$/, /^SMARTMEMORY_/];

export function withoutCredentials(given, keep) {
  const env = { ...given };
  for (const name of credentialsIn(env, keep)) delete env[name];
  return env;
}

/** For a command that runs code of the build: nothing that signs in anywhere. */
export function commandEnvironment(given = process.env) {
  const env = withoutCredentials(given);
  for (const name of SENSITIVE_ENV_VARS) delete env[name];
  return env;
}

/** Git asks core.fsmonitor for a program in every status. This setting wins over the one in the copy, which a build can write. */
export function quietGit(env) {
  const count = Number(env.GIT_CONFIG_COUNT) || 0;
  return { GIT_CONFIG_COUNT: String(count + 1), ['GIT_CONFIG_KEY_' + count]: 'core.fsmonitor', ['GIT_CONFIG_VALUE_' + count]: 'false' };
}
