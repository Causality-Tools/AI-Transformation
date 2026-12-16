// Puts one new clone in its place in the project folder. It is made in a folder of its own and moved when it is whole, so
// a clone that stopped halfway is never taken for a finished one, and what is already there is never touched.

import { lstat, mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';

export const exists = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);

/** `clone` makes a clone inside the folder it is given and returns where it is, or undefined when the person cancelled. */
export async function cloneInto(folder: string, path: string, clone: (parent: string) => Promise<string | undefined>): Promise<string | undefined> {
  const root = await realpath(folder);
  const place = join(root, ...path.split('/'));
  // A link on the way there could lead out of the project, so it is looked for before anything is made.
  let above = dirname(place);
  while (!(await exists(above))) above = dirname(above);
  const real = await realpath(above);
  if (real !== root && !real.startsWith(root + sep)) throw new Error('Its folder is behind a link that leads out of the project, so it was left alone.');
  const taken = 'Something else is in its folder already, so it was left alone.';
  if (await exists(place)) throw new Error(taken);
  const temporary = await mkdtemp(join(root, '.cloning-'));
  try {
    const made = await clone(temporary);
    if (!made) return undefined;
    const at = await realpath(made);
    if (dirname(at) !== temporary) throw new Error(`That is the clone you already have in ${basename(dirname(at))}. The project needs one in its own folder: try again, and choose to clone again.`);
    if (await exists(place)) throw new Error(taken);
    await mkdir(dirname(place), { recursive: true });
    await rename(at, place);
    return place;
  } finally {
    await rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
