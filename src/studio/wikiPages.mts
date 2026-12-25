// The Backlog pages of a wiki on this computer: Backlog.md, Backlog-*.md beside it, and everything in a Backlog folder.
// Only read, and only these. A link inside the wiki is not followed, as it could lead anywhere.

import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ProviderError } from './provider.mts';
import type { WikiPage } from './wikiBacklog.mts';

export const MAX_PAGES = 300;
export const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const MAX_DEPTH = 5;

export async function backlogPages(dir: string, signal?: AbortSignal): Promise<WikiPage[]> {
  const names: string[] = [];
  const walk = async (inside: string, depth: number): Promise<void> => {
    for (const entry of await readdir(join(dir, inside), { withFileTypes: true })) {
      const name = inside ? `${inside}/${entry.name}` : entry.name;
      if (entry.isDirectory() ? !inside && entry.name !== 'Backlog' : !inside && !/^Backlog(?:-.*)?\.md$/.test(entry.name)) continue;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && depth < MAX_DEPTH) await walk(name, depth + 1);
      } else if (entry.isFile() && /\.md$/i.test(entry.name)) names.push(name);
    }
  };
  try {
    await walk('', 0);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new ProviderError('notFound', 'This wiki is not on this computer yet. Clone it, then try again.');
    throw err;
  }
  if (!names.length) throw new ProviderError('notFound', 'This wiki has no Backlog page.');
  if (names.length > MAX_PAGES) throw new ProviderError('unexpected', `This wiki has more than ${MAX_PAGES} Backlog pages, which is more than can be read.`);
  return Promise.all(
    names.map(async (name) => {
      const file = join(dir, name);
      const page = name.replace(/\.md$/i, '');
      if ((await stat(file)).size > MAX_PAGE_BYTES) throw new ProviderError('unexpected', `The page ${page} is too large to read.`);
      return { name: page, text: await readFile(file, { encoding: 'utf8', ...(signal ? { signal } : {}) }) };
    }),
  );
}
