/** An item's editable text can come from its own notes, a record or a document. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { readDocument } from '../lib/key-files.js';
import { deriveGroup } from '../lib/item-group.js';

/** Only a plain record has a separate description. Keep missing fields distinct from document defaults. */
export function recordFieldsOf(spec) {
  return {
    group: typeof spec.group === 'string' ? spec.group : null,
    ...(!spec.level && { description: typeof spec.description === 'string' ? spec.description : null }),
  };
}

/** A design track takes precedence over a feature group on the map and card. */
export function designMetadata(directory) {
  const file = join(directory, 'design.md');
  if (!existsSync(file)) return {};
  try {
    const matched = readDocument(file).match(/^---\r?\n([\s\S]*?)\r?\n---/);
    const header = matched && parseYaml(matched[1]);
    if (!header || typeof header !== 'object' || Array.isArray(header)) return {};
    const field = value => typeof value === 'string' ? value.trim() : '';
    return { track: field(header.track), priority: field(header.priority) };
  } catch { return {}; }
}

/** A new record must not replace notes that were written before the record existed. */
export function followText(feature, item, includeDocuments = false) {
  const updates = {};
  if (item.ownDescription && feature.recordFields?.description === item.description) updates.ownDescription = false;
  if (!item.ownDescription) {
    const removed = feature.recordFields?.description === null && item.recordFields?.description != null;
    const description = feature.recordFields?.description ??
      (removed || (includeDocuments && feature.description) ? feature.description : undefined);
    if (description !== undefined && description !== item.description) updates.description = description;
  }
  const removedGroup = feature.recordFields?.group === null && item.recordFields?.group != null;
  const group = feature.group || (removedGroup ? deriveGroup(item.title, feature.name) : undefined);
  if (group !== undefined && group !== item.group) updates.group = group;
  return updates;
}
