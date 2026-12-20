// Finds what Claude Code is told when it is started in a folder (told.mts says what each is). Reads files only.

import { createHash } from 'node:crypto';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { readSkill } from './skills.mts';
import { MAX_TOLD, MAX_TOLD_DESCRIPTION, MAX_TOLD_NAME, MEMORY_INDEX, frontKeys, importsOf, memoryKey, type ToldFile } from './told.mts';

/** A file found, with where it is: only the extension holds the path. */
export interface Found extends ToldFile {
  path: string;
}

export interface ToldPlaces {
  /** Where Claude Code is started: the project's folder, or the open one. */
  folder: string;
  /** The person's own Claude Code folder: ~/.claude, or the one CLAUDE_CONFIG_DIR names. */
  config: string;
  /** The home folder, to show paths under it with ~. */
  home: string;
  /** Where the organisation's CLAUDE.md is on this kind of computer. */
  managed: string;
  /** The project file's clones, whose memory Claude Code keeps when it is started in one of them. */
  clones?: { name: string; path: string }[];
}

const MAX_READ = 256 * 1024;
const MAX_DEPTH = 8;
const MAX_VISITS = 20_000;
/** Imports are followed this many hops deep, as Claude Code does. */
const MAX_HOPS = 4;
const SKIP = new Set(['node_modules', '.git']);

const idOf = (real: string) => createHash('sha256').update(real).digest('hex').slice(0, 16);
const slashes = (p: string) => p.split(sep).join('/');

async function isFile(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined))?.isFile() ?? false;
}

async function text(path: string): Promise<string> {
  const s = await stat(path).catch(() => undefined);
  if (!s?.isFile() || s.size > MAX_READ) return '';
  return readFile(path, 'utf8').catch(() => '');
}

/** The .md files in a folder, and in its folders too when `deep`, by name. */
async function markdown(dir: string, deep: boolean, depth = 0): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const found: string[] = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase().endsWith('.md')) found.push(path);
    else if (deep && e.isDirectory() && depth < MAX_DEPTH) found.push(...(await markdown(path, deep, depth + 1)));
  }
  return found;
}

/** The repository a folder is in, as Claude Code keys its memory: a worktree's is the main repository's. */
export async function gitRoot(folder: string): Promise<string | undefined> {
  for (let dir = folder; ; dir = dirname(dir)) {
    const git = join(dir, '.git');
    const s = await stat(git).catch(() => undefined);
    if (s?.isDirectory()) return dir;
    if (s?.isFile()) {
      const to = /gitdir:\s*(.+)/.exec(await text(git))?.[1]?.trim();
      const main = to && /^(.*)[\\/]\.git[\\/]worktrees[\\/]/.exec(resolve(dir, to))?.[1];
      return main || dir;
    }
    if (dirname(dir) === dir) return undefined;
  }
}

/** The folders under `folder` that hold a CLAUDE.md, CLAUDE.local.md or .claude/CLAUDE.md, but not `folder` itself. */
async function below(folder: string): Promise<string[]> {
  const found: string[] = [];
  let visits = 0;
  const walk = async (dir: string, depth: number) => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (++visits > MAX_VISITS) return;
      const path = join(dir, e.name);
      if (e.isFile() && dir !== folder && (e.name === 'CLAUDE.md' || e.name === 'CLAUDE.local.md')) found.push(path);
      else if (e.isDirectory() && e.name === '.claude' && dir !== folder) {
        if (await isFile(join(path, 'CLAUDE.md'))) found.push(join(path, 'CLAUDE.md'));
      } else if (e.isDirectory() && !SKIP.has(e.name) && !e.name.startsWith('.') && depth < MAX_DEPTH) await walk(path, depth + 1);
    }
  };
  await walk(folder, 0);
  return found;
}

/** Every file Claude Code reads as instructions or memory when it is started in `places.folder`, in the order it
 *  reads them: a file reached twice is listed once, where it was first found. */
export async function findTold(places: ToldPlaces): Promise<{ files: Found[]; cut: boolean }> {
  const { folder, config, home, managed } = places;
  const files: Found[] = [];
  const seen = new Set<string>();
  const shown = (path: string, from?: string) => {
    if (from) {
      const r = relative(from, path);
      if (r && !r.startsWith('..') && !isAbsolute(r)) return slashes(r);
    }
    const h = relative(home, path);
    return h && !h.startsWith('..') && !isAbsolute(h) ? `~/${slashes(h)}` : slashes(path);
  };

  const add = async (
    path: string,
    f: Omit<ToldFile, 'id' | 'name' | 'description' | 'by' | 'of'> & { from?: string; by?: string | null; of?: string | null },
    hops = 0,
  ): Promise<void> => {
    if (!(await isFile(path))) return;
    const real = await realpath(path).catch(() => path);
    if (seen.has(real)) return;
    seen.add(real);
    const body = await text(path);
    const name = shown(path, f.from).slice(0, MAX_TOLD_NAME);
    const when = f.kind === 'rule' && frontKeys(body).includes('paths') ? 'paths' : f.when;
    const describes = f.kind === 'memory' || f.kind === 'agent' || f.kind === 'command' || f.kind === 'style';
    files.push({
      id: idOf(real),
      path,
      group: f.group,
      kind: f.kind,
      name,
      description: describes ? (readSkill(body).description?.slice(0, MAX_TOLD_DESCRIPTION) ?? null) : null,
      when,
      by: f.by ?? null,
      of: f.of ?? null,
      canDelete: f.canDelete,
    });
    // What a CLAUDE.md or a rule pulls in is read when it is, from the folder it is in.
    if ((f.kind === 'instructions' || f.kind === 'local' || f.kind === 'rule' || f.kind === 'imported') && hops < MAX_HOPS) {
      for (const p of importsOf(body)) {
        const to = p.startsWith('~/') ? join(home, p.slice(2)) : isAbsolute(p) ? p : resolve(dirname(path), p);
        await add(to, { group: f.group, kind: 'imported', when, canDelete: f.canDelete, from: f.from, by: name }, hops + 1);
      }
    }
  };

  // The organisation's, set by an administrator.
  await add(managed, { group: 'organisation', kind: 'instructions', when: 'always', canDelete: false, from: dirname(managed) });

  // The person's own, in every project.
  const mine = { group: 'personal' as const, canDelete: true, from: config };
  await add(join(config, 'CLAUDE.md'), { ...mine, kind: 'instructions', when: 'always' });
  for (const p of await markdown(join(config, 'rules'), true)) await add(p, { ...mine, kind: 'rule', when: 'always' });
  for (const p of await markdown(join(config, 'agents'), false)) await add(p, { ...mine, kind: 'agent', when: 'used' });
  for (const p of await markdown(join(config, 'commands'), true)) await add(p, { ...mine, kind: 'command', when: 'used' });
  for (const p of await markdown(join(config, 'output-styles'), false)) await add(p, { ...mine, kind: 'style', when: 'chosen' });

  // Every folder above this one, from the top down, but the very top.
  const above: string[] = [];
  for (let dir = dirname(folder); dirname(dir) !== dir; dir = dirname(dir)) above.unshift(dir);
  for (const dir of above) {
    await add(join(dir, 'CLAUDE.md'), { group: 'above', kind: 'instructions', when: 'always', canDelete: true });
    await add(join(dir, 'CLAUDE.local.md'), { group: 'above', kind: 'local', when: 'always', canDelete: true });
  }

  // This workspace: its own at every start, the rest of its folders' when Claude works in them.
  const here = { group: 'workspace' as const, canDelete: true, from: folder };
  const claude = join(folder, '.claude');
  await add(join(folder, 'CLAUDE.md'), { ...here, kind: 'instructions', when: 'always' });
  await add(join(claude, 'CLAUDE.md'), { ...here, kind: 'instructions', when: 'always' });
  await add(join(folder, 'CLAUDE.local.md'), { ...here, kind: 'local', when: 'always' });
  for (const p of await markdown(join(claude, 'rules'), true)) await add(p, { ...here, kind: 'rule', when: 'always' });
  for (const p of await below(folder)) await add(p, { ...here, kind: basename(p) === 'CLAUDE.local.md' ? 'local' : 'instructions', when: 'folder' });
  for (const p of await markdown(join(claude, 'agents'), false)) await add(p, { ...here, kind: 'agent', when: 'used' });
  for (const p of await markdown(join(claude, 'commands'), true)) await add(p, { ...here, kind: 'command', when: 'used' });
  for (const p of await markdown(join(claude, 'output-styles'), false)) await add(p, { ...here, kind: 'style', when: 'chosen' });

  // Claude's own memory: of the repository the folder is in, or the folder; then of each clone it was started in.
  const memories: { dir: string; of: string | null }[] = [{ dir: join(config, 'projects', memoryKey((await gitRoot(folder)) ?? folder), 'memory'), of: null }];
  for (const c of places.clones ?? []) memories.push({ dir: join(config, 'projects', memoryKey(c.path), 'memory'), of: c.name });
  for (const { dir, of } of memories) {
    const all = await markdown(dir, false);
    const index = all.filter((p) => basename(p) === MEMORY_INDEX);
    for (const p of [...index, ...all.filter((p) => !index.includes(p))]) {
      const isIndex = basename(p) === MEMORY_INDEX;
      await add(p, { group: 'memory', kind: isIndex ? 'index' : 'memory', when: isIndex ? 'always' : 'needed', canDelete: true, from: dir, of });
    }
  }

  return { files: files.slice(0, MAX_TOLD), cut: files.length > MAX_TOLD };
}
