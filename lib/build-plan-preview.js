import { lstatSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { ProjectFileError, readProjectFile } from '../server/project-files.js';
import { isDesignNameLine } from './design-version.js';
import { resolveFeaturesPath } from './project-paths.js';
import { hash } from './roadmap-journal.js';

// Quote only the introductory prose under the heading, never a later section
// or a second file. A missing introduction is better than a misleading one.
function introduction(lines, title) {
  if (!/^#+\s/.test(lines[title])) return undefined;
  const paragraph = [];
  for (const raw of lines.slice(title + 1)) {
    const line = raw.trim();
    if (!paragraph.length && (!line || isDesignNameLine(line))) continue;
    if (!line || /^(?: {4}|\t)/.test(raw) || /^[#|<>`~[*_!-]/.test(line) || /^\d+[.)]\s/.test(line)) break;
    paragraph.push(line);
    const text = paragraph.join(' ');
    if (text.length > 200) return text.slice(0, 199).trimEnd() + '…';
  }
  return paragraph.join(' ') || undefined;
}

/** Report unreadable sources even when another document supplies a usable heading. */
export function planOf(cwd, code, documents) {
  const features = resolveFeaturesPath(cwd);
  const rel = relative(cwd, features);
  // An explicit external feature folder is its own document root. A link
  // in a project must still lead to a document of that project.
  const root = rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel) ? features : cwd;
  const skipped = [];
  let plan = null, planExcerpt;
  for (const name of ['plan.md', 'blueprint.md', 'design.md']) {
    const file = join(features, code, name);
    let text;
    try {
      if (!lstatSync(file, { throwIfNoEntry: false })) continue;
      text = readProjectFile(root, file, true);
    } catch (error) {
      if (!(error instanceof ProjectFileError) && !['EACCES', 'EPERM', 'ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
      documents?.push([name, null]);
      skipped.push(name);
      continue;
    }
    documents?.push([name, hash(text)]);
    if (plan) continue;
    const lines = text.split('\n');
    const title = lines.findIndex(line => {
      const heading = line.replace(/^#+\s*/, '').trim();
      return heading && !isDesignNameLine(heading);
    });
    if (title >= 0) {
      plan = lines[title].replace(/^#+\s*/, '').trim().slice(0, 200);
      if (!documents) break;
      planExcerpt = introduction(lines, title);
    }
  }
  return {
    plan,
    ...(planExcerpt && { planExcerpt }),
    ...(skipped.length && { planWarning: `Could not read ${skipped.join(', ')} for this preview.` }),
  };
}
