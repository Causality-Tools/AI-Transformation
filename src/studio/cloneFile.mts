// Finds a file in a clone from a path that someone else wrote. The path can only lead to a file inside the clone, links
// followed.

import { realpath, stat } from 'node:fs/promises';
import { join, sep } from 'node:path';

/** Plain names joined by "/": no "..", no drive, no backslash and no hidden character. */
export const isPlainPath = (path: string) =>
  path.length <= 500 && path.split('/').every((name) => name !== '' && !/^\.{1,2}$/.test(name) && !/[\\:\p{C}]/u.test(name));

export async function fileInClone(dir: string, path: string): Promise<string | undefined> {
  if (!isPlainPath(path)) return undefined;
  try {
    const root = await realpath(dir);
    const file = await realpath(join(root, ...path.split('/')));
    return file.startsWith(root + sep) && (await stat(file)).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
}
