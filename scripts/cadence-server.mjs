/**
 * cadence-server.mjs — the reading half of the Cadence screens, packed beside them (COMP-ROOM-DAY, rows 072-074).
 *
 * `vite build` packs the screens of `@cadence/ui`. Their read-only server (`cadence/ui/server/handler.mjs`) stayed in the
 * Cadence checkout, so an installed Compose had screens and nobody to answer them. This plugin builds that handler and the
 * files it imports into `dist/cadence-server/handler.mjs`. Cadence's own program (Python, its settings) is not packed.
 */
import { realpathSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { build } from 'vite';
import { CADENCE_SERVER_DIR } from '../lib/cadence-ui-link.js';

/** Build the handler of `uiDir` into `outDir`; returns the bundled files, relative to `uiDir`. Throws on code from elsewhere. */
export async function packCadenceServer({ uiDir: givenDir, outDir }) {
  const uiDir = realpathSync(givenDir); // the build names files by their real place, also when the checkout is a link
  const result = await build({
    configFile: false,
    envFile: false,
    root: uiDir,
    logLevel: 'warn',
    publicDir: false,
    esbuild: { legalComments: 'none' },
    build: {
      ssr: join(uiDir, 'server', 'handler.mjs'), outDir, emptyOutDir: true, target: 'node20', minify: 'esbuild',
      rollupOptions: { output: { format: 'es', entryFileNames: 'handler.mjs', inlineDynamicImports: true } },
    },
  });
  const chunks = [result].flat().flatMap((r) => r.output);
  const files = chunks.flatMap((c) => Object.keys(c.modules ?? {})).map((id) => relative(resolve(uiDir), id)).sort();
  const imports = chunks.flatMap((c) => c.imports ?? []);
  const foreign = [...files.filter((f) => !/^server\/[\w-]+\.mjs$/.test(f)), ...imports.filter((i) => !i.startsWith('node:'))];
  if (foreign.length) throw new Error(`The Cadence server imports code this package does not carry: ${foreign.join(', ')}`);
  // The handler reads this file first; without one it logs a warning on every start. No setting of ours is packed.
  writeFileSync(join(outDir, 'config.example.json'), '{}\n');
  return files;
}

/** The Vite plugin: nothing without the Cadence screens. */
export function cadenceServerPlugin({ uiDir }) {
  let out = null;
  return {
    name: 'compose-cadence-server',
    apply: 'build',
    configResolved(config) { out = resolve(config.root, config.build.outDir, CADENCE_SERVER_DIR); },
    async writeBundle() { if (uiDir) await packCadenceServer({ uiDir, outDir: out }); },
  };
}
