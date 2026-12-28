/**
 * roadmap-link-remove.js: take a link that does not fit out of an item's record, in a plain project (C6-D-10).
 *
 * The page names a broken link and offers this. Only a link the roadmap itself calls broken can go this way; a shared plan
 * is changed through its own plan change (server/roadmap-changes.js).
 */
import { isDeepStrictEqual } from 'node:util';
import { getProvider, rewriteLinks } from '../lib/feature-writer.js';
import { withStatusLock } from '../lib/status-lock.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { requireSensitiveToken } from './security.js';

const refuse = (words, status = 409) => Object.assign(new Error(words), { words, status });

/** Removes one link of `code` that the roadmap calls broken. Everything is looked at again under the lock. */
export async function removeBrokenLink(root, { code, kind, to_code }) {
  return withStatusLock(root, async () => {
    const { data } = capture(root);
    if (data.portfolio) throw refuse('This link was not removed: this project has a shared plan. Remove the link where the change is planned.');
    const row = data.features.find((feature) => feature.id === code);
    const wanted = { kind, to_code };
    if (!row?.removableLinks?.some((link) => isDeepStrictEqual(link, wanted)))
      throw refuse('This link was not removed: it is gone already, or it fits again. Reload the roadmap.');
    const feature = await (await getProvider(root)).getFeature(code);
    // The last one goes: of a link that is there twice, the first stays with its note.
    const at = feature.links.findLastIndex((link) => link.kind === kind && link.to_code === to_code);
    await rewriteLinks(root, { from_code: code, links: feature.links.filter((_, i) => i !== at), allowForwardRefs: true });
  });
}

export function attachRoadmapLinkRemove(app) {
  app.post('/api/roadmap/links/remove', requireSensitiveToken, async (req, res) => {
    const { id, root } = req.workspace ?? {};
    if (!root || !id || req.get('X-Compose-Workspace-Id') !== id)
      return res.status(409).json({ error: 'This link was not removed: another project is open now. Reload the roadmap.' });
    try {
      await removeBrokenLink(root, req.body ?? {});
      return res.json({ ok: true });
    } catch (error) {
      if (!error.words) console.warn('[roadmap] A link was not removed:', error.message);
      return res.status(error.status ?? 500).json({
        error: error.words ?? 'This link was not removed: the record of the item could not be written. Check the roadmap in Validate, then try again.',
        ...(!error.words && { detail: error.message }),
      });
    }
  });
}
