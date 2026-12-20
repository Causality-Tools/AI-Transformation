// The skills library on GitHub: which skills it has, and one skill's files, read through the person's own GitHub
// sign-in with the fixed questions in githubClient.mts. Pure but for the fetch it is given, so the tests give it
// made-up answers. Everything GitHub says is checked here: a name that could lead out of a skill's folder refuses the
// whole skill, and only text files are taken.

import { GitHubClient } from './githubClient.mts';
import { isObj, type Access, type Obj } from './http.mts';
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

/** Git's mode for a link. */
const LINK = 0o120000;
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
