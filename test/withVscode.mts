// Import this before anything that imports 'vscode': from then on that name means the stand-in, fakeVscode.mts.

import * as nodeModule from 'node:module';

type Resolve = (name: string, context: object, next: (name: string, context: object) => object) => object;
// In Node since 22.15, and so wherever these tests run; not in the types this repository uses.
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: Resolve }) => void };
registerHooks({ resolve: (name, context, next) => (name === 'vscode' ? { url: new URL('./fakeVscode.mts', import.meta.url).href, shortCircuit: true } : next(name, context)) });
