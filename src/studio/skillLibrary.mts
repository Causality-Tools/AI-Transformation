// The skills library on GitHub: which skills it has, and one skill's files. It is public, so it is read as anyone may
// read it, with no sign-in (OpenLibrary). Only when GitHub will not answer that way is it read through the person's own
// GitHub sign-in, with the fixed questions in githubClient.mts (SkillLibrary). Pure but for the fetch it is given, so
// the tests give it made-up answers. Everything GitHub says is checked here: a name that could lead out of a skill's
// folder refuses the whole skill, and only text files are taken.

import { createHash } from 'node:crypto';
import { GitHubClient } from './githubClient.mts';
import { TIMEOUT_MS, eachOf, isObj, list as listOf, parse, readText, str, type Access, type Fetch, type Obj } from './http.mts';
import { ProviderError } from './provider.mts';
import { GIT_ID, MAX_PER_PLACE, MAX_SKILL_BYTES, MAX_SKILL_CHARS, MAX_SKILL_FILES, ORIGIN_FILE, SKILL_ID, type Found } from './skills.mts';

/** Where the skills library is: a repository on GitHub, a branch and the folder of skills in it. */
export interface Where {
  owner: string;
  name: string;
  branch: string;
  folder: string;
}

export const LIBRARY: Where = { owner: 'Causality-Tools', name: 'Agentic-Skills-Library', branch: 'main', folder: 'skills' };

/** A skill in the library, with Git's name for its folder, which changes whenever anything in it does. */
export type LibrarySkill = Found & { tree: string };

export interface Listing {
  /** The commit the library was read at. A skill is fetched from the same one, so a push meanwhile cannot mix two. */
  commit: string;
  skills: LibrarySkill[];
  /** Read with no sign-in: each skill's files as Git lists them, so fetching one asks GitHub's API nothing more. */
  files?: ReadonlyMap<string, readonly Entry[]>;
}

/** One file or folder of a skill as Git lists it: its path inside the skill's folder, with `/`. */
export interface Entry {
  path: string;
  mode: string;
  type: string;
  sha: string;
  size: number | null;
}

/** One of a skill's files: its path inside the skill's folder, with `/`, and its text. */
export interface SkillFile {
  path: string;
  text: string;
}

export interface Fetched {
  files: SkillFile[];
  /** What was not taken, by path: a file that is not text, a link, or another repository inside it. */
  left: string[];
}

/** Git's mode for a link, as a number and as GitHub's API writes it. */
const LINK = 0o120000;
const LINK_MODE = '120000';
/** One name in a folder: never `.` or `..`, and nothing that could start another folder or a drive. */
const NAME = /^(?!\.{1,2}$)[^/\\:\u0000-\u001f\u007f]{1,255}$/;
/** Left where they are, as a copy from a folder leaves them. */
const SKIPPED = new Set(['.DS_Store', '.git', ORIGIN_FILE]);

const LIBRARY_NAME = 'The skills library';

export class SkillLibrary {
  readonly #client: GitHubClient;
  readonly #where: Where;

  constructor(access: Access, where: Where = LIBRARY) {
    this.#client = new GitHubClient(access);
    this.#where = where;
  }

  /** The repository, as owner/name, for a copy's note of where it came from. */
  get repo(): string {
    return `${this.#where.owner}/${this.#where.name}`;
  }

  /** The skills at the tip of the branch: two questions, the commit and then the folder at that commit. */
  async list(signal: AbortSignal): Promise<Listing> {
    const { owner, name, branch, folder } = this.#where;
    const commit = commitOf(await this.#client.ask('head', { owner, name, expression: branch }, signal), branch);
    const found = await this.#client.ask('skills', { owner, name, expression: `${commit}:${folder}` }, signal);
    return { commit, skills: skillsOf(found.object) };
  }

  /** One skill's files, as they were at a commit. */
  async skill(commit: string, id: string, signal: AbortSignal): Promise<Fetched> {
    if (!GIT_ID.test(commit) || !SKILL_ID.test(id)) throw new ProviderError('unexpected', `The skill “${id.slice(0, 80)}” is not one the library can be asked for.`);
    const { owner, name, folder } = this.#where;
    const found = await this.#client.ask('skill', { owner, name, expression: `${commit}:${folder}/${id}` }, signal);
    return filesOf(found.object, id);
  }
}

/** The commit a branch's name stands for. */
export function commitOf(repository: Obj, branch: string): string {
  const o = repository.object;
  if (isObj(o) && o.__typename === 'Commit' && typeof o.oid === 'string' && GIT_ID.test(o.oid)) return o.oid;
  throw new ProviderError('notFound', `${LIBRARY_NAME} has no branch “${branch.slice(0, 80)}”.`);
}

const entriesOf = (tree: unknown): unknown[] | undefined => (isObj(tree) && Array.isArray(tree.entries) ? tree.entries : undefined);

/** The skills in the library's folder: each a folder holding SKILL.md. No folder means no skills, not a failure. */
export function skillsOf(folder: unknown): LibrarySkill[] {
  const skills: LibrarySkill[] = [];
  for (const e of entriesOf(folder) ?? []) {
    if (!isObj(e) || e.type !== 'tree' || typeof e.name !== 'string' || !SKILL_ID.test(e.name) || typeof e.oid !== 'string' || !GIT_ID.test(e.oid)) continue;
    const file = (entriesOf(e.object) ?? []).find((f) => isObj(f) && f.name === 'SKILL.md' && f.type === 'blob' && f.mode !== LINK);
    if (!isObj(file)) continue;
    const b = file.object;
    const whole = isObj(b) && b.isBinary === false && b.isTruncated === false && typeof b.text === 'string' && typeof b.byteSize === 'number' && b.byteSize <= MAX_SKILL_CHARS;
    skills.push({ id: e.name, text: whole ? (b.text as string) : null, tree: e.oid });
  }
  return skills.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, MAX_PER_PLACE);
}

/** A skill's files from what GitHub sent of its folder. All or nothing: a name that could lead out of the folder, a
 *  file that could not be read whole, or a folder deeper than was asked for refuses the whole skill. A file that is not
 *  text, a link, or another repository inside it is left out, and named. */
export function filesOf(folder: unknown, id: string): Fetched {
  const files: SkillFile[] = [];
  const left: string[] = [];
  let bytes = 0;
  const refuse = (why: string): never => {
    throw new ProviderError('unexpected', `The skill “${id}” was not copied: ${why}`);
  };
  const walk = (tree: unknown, at: string[]): void => {
    const entries = entriesOf(tree);
    if (!entries) refuse(at.length ? `${at.join('/')} is deeper than a skill is read.` : `${LIBRARY_NAME.toLowerCase()} has no such skill.`);
    for (const e of entries!) {
      if (!isObj(e) || typeof e.name !== 'string') return refuse('the library sent something unexpected.');
      if (!NAME.test(e.name)) refuse(`a name in it, “${e.name.slice(0, 60)}”, could lead out of its folder.`);
      const path = [...at, e.name].join('/');
      if (SKIPPED.has(e.name)) continue;
      if (e.type === 'tree') walk(e.object, [...at, e.name]);
      else if (e.type === 'blob' && e.mode === LINK) left.push(`${path} (a link)`);
      else if (e.type === 'blob') {
        const b = e.object;
        if (!isObj(b)) return refuse(`${path} is deeper than a skill is read.`);
        if (b.isBinary === true) {
          left.push(path);
          continue;
        }
        if (b.isTruncated !== false || typeof b.text !== 'string' || typeof b.byteSize !== 'number') refuse(`${path} could not be read whole.`);
        bytes += b.byteSize as number;
        if (files.length >= MAX_SKILL_FILES || bytes > MAX_SKILL_BYTES) refuse('it is far larger than expected.');
        files.push({ path, text: b.text as string });
      } else left.push(`${path} (another repository)`);
    }
  };
  if (folder === null || folder === undefined) refuse(`${LIBRARY_NAME.toLowerCase()} has no such skill.`);
  walk(folder, []);
  if (!files.some((f) => f.path === 'SKILL.md')) refuse('it has no SKILL.md.');
  return { files, left };
}

/** GitHub's API, asked with no sign-in, and where GitHub serves a public repository's files. Nothing else is asked. */
export const GITHUB_REST = 'https://api.github.com';
export const GITHUB_RAW = 'https://raw.githubusercontent.com';

const OPEN_BUSY = 'GitHub has had too many requests from this computer without a sign-in for now. Try again within the hour, or connect to GitHub and it is read with your own account.';
const NOT_PUBLIC = `${LIBRARY_NAME} is not public on GitHub now, or has moved.`;

/** The skills library read as anyone may read a public repository: no sign-in is sent, ever. Two questions of GitHub's
 *  API a read, the commit at the tip of the branch and Git's list of the skills' files at it, then each SKILL.md from
 *  where GitHub serves files. A file is checked against Git's name for it, so what was read of one before can be kept
 *  (`texts`) and is not fetched again. */
export class OpenLibrary {
  readonly #fetch: Fetch;
  readonly #where: Where;
  readonly #texts: Map<string, string | null>;

  constructor(fetch: Fetch, texts: Map<string, string | null> = new Map(), where: Where = LIBRARY) {
    this.#fetch = fetch;
    this.#texts = texts;
    this.#where = where;
  }

  get repo(): string {
    return `${this.#where.owner}/${this.#where.name}`;
  }

  async list(signal: AbortSignal): Promise<Listing> {
    const { branch, folder } = this.#where;
    const head = (await this.#ask(`commits/${encodeURIComponent(branch)}`, 'application/vnd.github.sha', signal, `${LIBRARY_NAME} has no branch “${branch.slice(0, 80)}”.`)).trim();
    if (!GIT_ID.test(head)) throw new ProviderError('unexpected', `GitHub gave an answer this does not understand (${LIBRARY_NAME.toLowerCase()}'s branch).`);
    const listed = parse(await this.#ask(`git/trees/${head}:${encodeURIComponent(folder)}?recursive=1`, 'application/vnd.github+json', signal, NOT_PUBLIC));
    const { skills, files } = treeOf(listed);
    await eachOf(skills, async (skill) => {
      const md = files.get(skill.id)!.find((e) => e.path === 'SKILL.md')!;
      if (md.size === null || md.size > MAX_SKILL_CHARS) return;
      if (!this.#texts.has(md.sha)) this.#texts.set(md.sha, textOf(await this.#file(head, `${skill.id}/SKILL.md`, md, signal)));
      skill.text = this.#texts.get(md.sha) ?? null;
    });
    return { commit: head, skills, files };
  }

  /** One skill's files at the commit it was listed at. The same all-or-nothing rules as through a sign-in. */
  async skill(listing: Listing, id: string, signal: AbortSignal): Promise<Fetched> {
    const entries = listing.files?.get(id);
    if (!GIT_ID.test(listing.commit) || !SKILL_ID.test(id) || !entries) throw new ProviderError('unexpected', `The skill “${id.slice(0, 80)}” is not one the library can be asked for.`);
    const { take, left } = choose(entries, id);
    const files = await eachOf(take, async (e) => ({ path: e.path, bytes: await this.#file(listing.commit, `${id}/${e.path}`, e, signal) }));
    const texts: SkillFile[] = [];
    for (const { path, bytes } of files) {
      const text = textOf(bytes);
      if (text === null) left.push(path);
      else texts.push({ path, text });
    }
    return { files: texts, left };
  }

  /** One question of GitHub's API about the library, answered as text. */
  async #ask(path: string, accept: string, signal: AbortSignal, missing: string): Promise<string> {
    const { owner, name } = this.#where;
    const response = await this.#get(`${GITHUB_REST}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${path}`, accept, signal);
    if (response.status === 404 || response.status === 422) throw new ProviderError('notFound', response.status === 404 ? NOT_PUBLIC : missing);
    if (!response.ok) throw new ProviderError('unexpected', `GitHub gave an answer this does not understand (${response.status}).`);
    return readText(response, 'GitHub');
  }

  /** One file of the library, as bytes, checked against Git's name for it. */
  async #file(commit: string, path: string, entry: Entry, signal: AbortSignal): Promise<Uint8Array> {
    const { owner, name, folder } = this.#where;
    const parts = [owner, name, commit, ...folder.split('/'), ...path.split('/')].map(encodeURIComponent);
    const response = await this.#get(`${GITHUB_RAW}/${parts.join('/')}`, 'application/octet-stream', signal);
    if (response.status === 404) throw new ProviderError('notFound', NOT_PUBLIC);
    if (!response.ok) throw new ProviderError('unexpected', `GitHub gave an answer this does not understand (${response.status}).`);
    const bytes = await bytesOf(response, Math.min(entry.size ?? MAX_SKILL_BYTES, MAX_SKILL_BYTES));
    if (gitName(bytes) !== entry.sha) throw new ProviderError('unexpected', `GitHub sent something other than ${path.slice(0, 120)} at the library's commit.`);
    return bytes;
  }

  async #get(url: string, accept: string, signal: AbortSignal): Promise<Response> {
    let response: Response;
    try {
      // No sign-in, and no redirect followed: only the two addresses above are ever asked.
      response = await this.#fetch(url, {
        method: 'GET',
        headers: { Accept: accept, 'User-Agent': 'AI-Transformation', 'X-GitHub-Api-Version': '2022-11-28' },
        redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
      });
    } catch (err) {
      if (signal.aborted) throw err;
      throw new ProviderError('offline', 'GitHub could not be reached. Check the connection, then read it again.');
    }
    const { status, headers } = response;
    if (status === 429 || (status === 403 && (headers.has('retry-after') || headers.get('x-ratelimit-remaining') === '0'))) throw new ProviderError('busy', OPEN_BUSY);
    if (status === 401 || status === 403) throw new ProviderError('notFound', NOT_PUBLIC);
    return response;
  }
}

/** The skills in Git's list of the library's folder, each with its files. Checked as `skillsOf` checks: a skill is a
 *  folder with a good name holding a SKILL.md that is a file. A list GitHub cut short is refused, not half shown. */
export function treeOf(listed: unknown): { skills: LibrarySkill[]; files: Map<string, Entry[]> } {
  if (!isObj(listed) || !Array.isArray(listed.tree)) throw new ProviderError('unexpected', 'GitHub gave an answer this does not understand (the library’s files).');
  if (listed.truncated !== false) throw new ProviderError('unexpected', `${LIBRARY_NAME} is far larger than expected, so it was not read.`);
  const folders = new Map<string, string>();
  const files = new Map<string, Entry[]>();
  for (const e of listOf(listed.tree)) {
    if (!isObj(e) || typeof e.path !== 'string' || typeof e.type !== 'string' || typeof e.sha !== 'string' || !GIT_ID.test(e.sha)) continue;
    const [id, ...rest] = e.path.split('/');
    if (!id || !SKILL_ID.test(id)) continue;
    if (!rest.length) {
      if (e.type === 'tree') folders.set(id, e.sha);
      continue;
    }
    const size = typeof e.size === 'number' && Number.isSafeInteger(e.size) && e.size >= 0 ? e.size : null;
    const entry: Entry = { path: rest.join('/'), mode: str(e.mode, 10), type: e.type, sha: e.sha, size };
    files.set(id, [...(files.get(id) ?? []), entry]);
  }
  const skills: LibrarySkill[] = [];
  for (const [id, tree] of folders) {
    const md = files.get(id)?.find((f) => f.path === 'SKILL.md');
    if (md?.type === 'blob' && md.mode !== LINK_MODE) skills.push({ id, text: null, tree });
  }
  skills.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).splice(MAX_PER_PLACE);
  const kept = new Map(skills.map((k) => [k.id, files.get(k.id)!]));
  return { skills, files: kept };
}

/** Which of a skill's files to fetch, and which are left out and why. A name that could lead out of the folder, or a
 *  skill far larger than expected, refuses the whole skill before anything of it is fetched. */
export function choose(entries: readonly Entry[], id: string): { take: Entry[]; left: string[] } {
  const take: Entry[] = [];
  const left: string[] = [];
  let bytes = 0;
  const refuse = (why: string): never => {
    throw new ProviderError('unexpected', `The skill “${id}” was not copied: ${why}`);
  };
  for (const e of entries) {
    const names = e.path.split('/');
    const bad = names.find((n) => !NAME.test(n));
    if (bad !== undefined) refuse(`a name in it, “${bad.slice(0, 60)}”, could lead out of its folder.`);
    if (names.some((n) => SKIPPED.has(n)) || e.type === 'tree') continue;
    if (e.type === 'commit') left.push(`${e.path} (another repository)`);
    else if (e.type !== 'blob') refuse('the library sent something unexpected.');
    else if (e.mode === LINK_MODE) left.push(`${e.path} (a link)`);
    else {
      bytes += e.size ?? MAX_SKILL_BYTES + 1;
      if (take.length >= MAX_SKILL_FILES || bytes > MAX_SKILL_BYTES) refuse('it is far larger than expected.');
      take.push(e);
    }
  }
  if (!take.some((e) => e.path === 'SKILL.md')) refuse('it has no SKILL.md.');
  return { take, left };
}

/** Git's name for a file: the SHA-1 of a short header and what is in it. */
export const gitName = (bytes: Uint8Array): string => createHash('sha1').update(`blob ${bytes.byteLength}\0`).update(bytes).digest('hex');

/** A file's text, or null for one that is not text: a nought byte in it, or not UTF-8. */
export function textOf(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

async function bytesOf(response: Response, max: number): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new ProviderError('unexpected', `${LIBRARY_NAME} sent far more than expected, so it was not read.`);
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return all;
}
