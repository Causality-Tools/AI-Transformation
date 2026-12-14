// Builds what the Studio needs at run time. Node 22.18 or later runs it: it imports the TypeScript sources directly.
//
//   npm run build            colour themes (committed), dist/ (not committed)

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { colorTheme } from '../src/design/colorTheme.mts';
import { tokensCss } from '../src/design/css.mts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function write(rel, text) {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  console.log(`wrote ${rel}`);
}

for (const kind of ['dark', 'light']) {
  write(`themes/ai-transformation-${kind}.json`, `${JSON.stringify(colorTheme(kind), null, 2)}\n`);
}
write('dist/webview/tokens.css', tokensCss());
