// Builds what the Studio needs at run time. Node 22.18 or later runs it: it imports the TypeScript sources directly.
//
//   npm run build     themes/, media/mark-*.svg, media/icon.png and schemas/ (committed), and dist/ (not committed):
//                     dist/studio.js for the extension host, dist/webview/ for Home, the Overview and the demo

import { build } from 'esbuild';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { colorTheme } from '../src/design/colorTheme.mts';
import { tokensCss } from '../src/design/css.mts';
import { iconPng } from '../src/design/icon.mts';
import { markSvg } from '../src/design/mark.mts';
import { PROJECT_SCHEMA } from '../src/studio/projectSchema.mts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = (rel) => join(root, rel);

function write(rel, text) {
  mkdirSync(dirname(at(rel)), { recursive: true });
  writeFileSync(at(rel), text);
  console.log(`wrote ${rel}`);
}

for (const kind of ['dark', 'light']) {
  write(`themes/ai-transformation-${kind}.json`, `${JSON.stringify(colorTheme(kind), null, 2)}\n`);
  write(`media/mark-${kind}.svg`, markSvg(kind));
}
write('media/icon.png', iconPng());
write('schemas/ai-project.schema.json', `${JSON.stringify(PROJECT_SCHEMA, null, 2)}\n`);

rmSync(at('dist'), { recursive: true, force: true });
write('dist/webview/tokens.css', tokensCss());
copyFileSync(at('media/studio.svg'), at('dist/webview/studio.svg'));

// The Studio, loaded by src/extension.js. VS Code 1.90 runs Node 20.
await build({
  entryPoints: [at('src/studio/index.mts')],
  outfile: at('dist/studio.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['vscode'],
  logLevel: 'info',
});

// The webviews, Home, the Overview and the demo panel: one script and one stylesheet each, loaded under the panel's
// content security policy.
await build({
  entryPoints: {
    home: at('webview/home/main.tsx'),
    overview: at('webview/overview/main.tsx'),
    demo: at('webview/demo/main.tsx'),
  },
  outdir: at('dist/webview'),
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  jsx: 'automatic',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  // The stylesheet's icon is copied beside it above, not inlined.
  external: ['*.svg'],
  logLevel: 'info',
});
