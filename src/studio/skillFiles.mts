// A skill's folder as files: copying one, saying whether a copy is still what was copied, and bringing an unchanged
// copy up to date. Only plain files and folders; a link is never followed or written through. Nothing here contacts
// anything.

import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { MAX_SKILL_BYTES, MAX_SKILL_FILES, ORIGIN_FILE, notPart, originText, type Origin, type SkillFile } from './skills.mts';

/** Where a copy came from, for its note: all but what its files were, which is worked out when it is written. */
type From = Omit<Origin, 'hash'>;

/** Copies a skill's plain files. Links are not followed, and nothing already there is replaced. With `origin`, a note
 *  of where it came from and what it was then is left beside it. */
export async function copySkill(from: string, to: string, origin?: From): Promise<void> {
  let files = 0;
  let bytes = 0;
  const copy = async (a: string, b: string): Promise<void> => {
    await mkdir(b, { recursive: true });
    for (const e of await readdir(a, { withFileTypes: true })) {
      if (notPart(e.name)) continue;
      if (e.isDirectory()) await copy(join(a, e.name), join(b, e.name));
      else if (e.isFile()) {
        bytes += (await lstat(join(a, e.name))).size;
        if (++files > MAX_SKILL_FILES || bytes > MAX_SKILL_BYTES) throw new Error(`The skill “${basename(from)}” is far larger than expected, so it was not copied whole.`);
        await copyFile(join(a, e.name), join(b, e.name), constants.COPYFILE_EXCL);
      }
    }
  };
  await copy(from, to);
  const hash = origin && (await hashSkill(from));
  if (origin && hash) await writeFile(join(to, ORIGIN_FILE), originText({ ...origin, hash }));
}

/** The plain files copySkill would copy, as paths from the skill's folder with `/`, in a fixed order. Undefined when
 *  there are far more than expected. */
async function skillFiles(dir: string): Promise<string[] | undefined> {
  const out: string[] = [];
  const walk = async (rel: string[]): Promise<boolean> => {
    for (const e of await readdir(join(dir, ...rel), { withFileTypes: true })) {
      if (notPart(e.name)) continue;
      if (e.isDirectory()) {
        if (!(await walk([...rel, e.name]))) return false;
      } else if (e.isFile()) {
        out.push([...rel, e.name].join('/'));
        if (out.length > MAX_SKILL_FILES) return false;
      }
    }
    return true;
  };
  return (await walk([])) ? out.sort() : undefined;
}

/** One number for a skill's files, by name and content: the same for a copy and for where it came from until one of
 *  them changes. Text counts the same whichever way its lines end. Null when the folder cannot be read whole. */
export async function hashSkill(dir: string): Promise<string | null> {
  try {
    const files = await skillFiles(dir);
    if (!files) return null;
    const hash = createHash('sha256');
    let bytes = 0;
    for (const file of files) {
      let data = await readFile(join(dir, ...file.split('/')));
      bytes += data.length;
      if (bytes > MAX_SKILL_BYTES) return null;
      if (!data.includes(0)) data = Buffer.from(data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
      hash.update(`${file}\0${data.length}\0`);
      hash.update(data);
    }
    return hash.digest('hex');
  } catch {
    return null;
  }
}

/** A skill's files as text, to say what differs between two. Null when the folder cannot be read whole. */
export async function skillTexts(dir: string): Promise<SkillFile[] | null> {
  try {
    const files = await skillFiles(dir);
    if (!files) return null;
    const out: SkillFile[] = [];
    let bytes = 0;
    for (const path of files) {
      const data = await readFile(join(dir, ...path.split('/')));
      bytes += data.length;
      if (bytes > MAX_SKILL_BYTES) return null;
      out.push({ path, text: data.toString('utf8') });
    }
    return out;
  } catch {
    return null;
  }
}

/** Makes a copy the same as where it came from now: its files written over, and those no longer there taken away.
 *  Only for a copy whose files are still what was copied, which the caller has checked. Everything is looked at
 *  before anything is written, and a link on the way stops it: writing through one would change a file elsewhere. */
export async function replaceSkill(from: string, to: string, origin: From): Promise<void> {
  const [theirs, mine, hash] = await Promise.all([skillFiles(from), skillFiles(to), hashSkill(from)]);
  if (!theirs || !mine || !hash) throw new Error('The skill could not be read whole, so it was left as it is.');
  const kind = (path: string) => lstat(path).then((i) => (i.isDirectory() ? 'folder' : i.isFile() ? 'file' : 'other'), () => 'none');
  if ((await kind(to)) !== 'folder') throw new Error('Its folder is not a plain folder, so it was left as it is.');
  for (const file of [...theirs, ORIGIN_FILE]) {
    const parts = file.split('/');
    for (let i = 1; i < parts.length; i++) {
      const on = await kind(join(to, ...parts.slice(0, i)));
      if (on !== 'folder' && on !== 'none') throw new Error(`${parts.slice(0, i).join('/')} is not a plain folder, so the skill was left as it is.`);
    }
    const at = await kind(join(to, ...parts));
    if (at !== 'file' && at !== 'none') throw new Error(`${file} is not a plain file, so the skill was left as it is.`);
  }
  for (const file of theirs) {
    const at = join(to, ...file.split('/'));
    await mkdir(dirname(at), { recursive: true });
    await copyFile(join(from, ...file.split('/')), at);
  }
  for (const file of mine) if (!theirs.includes(file)) await unlink(join(to, ...file.split('/')));
  await writeFile(join(to, ORIGIN_FILE), originText({ ...origin, hash }));
}

/** Writes a skill's files, read from somewhere other than a folder on this computer, into a new folder, from which it
 *  is then copied like any other. A path that would lead out of the folder is refused before anything is written, and
 *  nothing already there is written over. */
export async function stageSkill(files: readonly SkillFile[], dir: string): Promise<void> {
  const root = resolve(dir);
  if (files.length > MAX_SKILL_FILES) throw new Error('The skill is far larger than expected, so it was not copied.');
  const at = files.map((f) => {
    const parts = f.path.split('/');
    const to = resolve(root, ...parts);
    if (parts.some((p) => p === '' || p === '.' || p === '..' || /[\\:]/.test(p)) || !to.startsWith(root + sep)) {
      throw new Error(`${f.path.slice(0, 120)} would lead out of the skill's folder, so the skill was not copied.`);
    }
    return to;
  });
  await mkdir(root, { recursive: true });
  for (const [i, f] of files.entries()) {
    await mkdir(dirname(at[i]!), { recursive: true });
    await writeFile(at[i]!, f.text, { flag: 'wx' });
  }
}
