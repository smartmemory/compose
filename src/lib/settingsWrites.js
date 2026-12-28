/**
 * settingsWrites.js: every save of the settings from one page (Settings, the Display menu, the look of Live work).
 *
 * Saves go out one after the other, each with the version the page shows, so quick changes do not collide with each other.
 * When the server says the settings changed meanwhile, the newer ones are shown. A save about other values goes out again on
 * them, a save about a value somebody else changed does not: it is said that it was not saved.
 */
import { flattenSettings, settingAt } from '../../lib/settings-fields.js';

const SWITCHED = 'This was not saved: another project was opened before it could be.';
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * @param {object} deps
 * @param {(path: string, method: string, body: object) => Promise<object>} deps.send answers the settings, or `{error, code, settings}`
 * @param {() => object|null} deps.getSettings what the page shows
 * @param {(settings: object) => void} deps.setSettings
 * @param {() => string|null} deps.getWorkspace
 * @param {(message: string) => void} deps.notify
 */
export function createSettingsWrites({ send, getSettings, setSettings, getWorkspace, notify }) {
  let last = Promise.resolve();
  let own = {}; // path -> the value this page saved last, so its own save is not taken for somebody else's
  const followed = new Map(); // version -> the settings this page's own save made of it
  const latestOwn = (settings) => {
    let at = settings;
    while (at?.revision && followed.has(at.revision)) at = followed.get(at.revision);
    return at;
  };

  /** `body(settings)` builds the request at its turn. `about`: the values it changes, null = it stands or falls with the version. */
  function enqueue({ path, method, body, about }) {
    const workspace = getWorkspace();
    const shown = getSettings();
    const paths = about ? Object.keys(flattenSettings(about)) : [];
    const seen = Object.fromEntries(paths.map((p) => [p, settingAt(shown, p)]));
    const untouched = (now) => paths.every((p) => {
      const value = settingAt(now, p);
      return same(value, seen[p]) || (Object.hasOwn(own, p) && same(value, own[p]));
    });
    const refused = (answer) => { notify(answer.error); return { ...answer, notified: true }; };

    const run = async () => {
      if (getWorkspace() !== workspace) return refused({ error: SWITCHED });
      const base = about ? getSettings() : latestOwn(shown);
      let from = base;
      let answer = await send(path, method, body(base));
      if (getWorkspace() !== workspace) return answer;
      if (answer?.code === 'SETTINGS_CHANGED' && answer.settings) {
        setSettings(answer.settings);
        if (!about || !untouched(answer.settings)) return refused(answer);
        from = answer.settings;
        answer = await send(path, method, body(from));
        if (getWorkspace() !== workspace) return answer;
      }
      if (answer?.error) {
        if (answer.settings) setSettings(answer.settings);
        return refused(answer);
      }
      if (about) own = { ...own, ...flattenSettings(about) };
      else own = {};
      if (from?.revision && answer?.revision && from.revision !== answer.revision) followed.set(from.revision, answer);
      if (answer) setSettings(answer);
      return answer;
    };
    const turn = last.then(run, run);
    last = turn.catch(() => {});
    return turn;
  }

  const draftRevision = (settings) => settings?.draft?.revision ?? null;
  return {
    update: (patch) => enqueue({ path: '/api/settings', method: 'PATCH', about: patch, body: (s) => ({ ...patch, ...versionOf(s) }) }),
    reset: (section) => enqueue({ path: '/api/settings/reset', method: 'POST', about: null, body: (s) => ({ ...(section ? { section } : {}), ...versionOf(s) }) }),
    saveDraft: (changes) => enqueue({
      path: '/api/settings/draft', method: 'PUT', about: null,
      body: (s) => ({ changes, revision: s?.revision, draftRevision: draftRevision(s) }),
    }),
    applyDraft: () => enqueue({
      path: '/api/settings/draft/apply', method: 'POST', about: null,
      body: (s) => ({ revision: s?.revision, draftRevision: draftRevision(s) }),
    }),
    discardDraft: () => enqueue({ path: '/api/settings/draft', method: 'DELETE', about: null, body: (s) => ({ draftRevision: draftRevision(s) }) }),
  };
}

/** Nothing has been read yet: no version is claimed. */
function versionOf(settings) {
  return settings?.revision ? { revision: settings.revision } : {};
}
