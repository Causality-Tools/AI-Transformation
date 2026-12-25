// Reads and checks a project file. Pure: it opens no folder and no connection, so it can say that a file is well formed
// and safe to plan from, and nothing about whether the addresses in it exist.

import { readSource, type Source } from './jsonSource.mts';
import { AZURE_DEVOPS, CLASSIFICATIONS, FOLDER_PATH, GITHUB, ID, NAME, PROJECT_SCHEMA, REMOTE, SCHEMA_VERSION, check, type Path, type Problem } from './projectSchema.mts';

/** Lower case only: VS Code does not match the schema to a name in capitals, and half a check would mislead. */
export const PROJECT_FILE = /\.ai-project\.json$/;
export const MAX_PROJECT_FILE_CHARS = 256 * 1024;

export type Provider =
  | { type: typeof AZURE_DEVOPS; organization: string; project: string }
  | { type: typeof GITHUB; owner: string };

export interface Checkout {
  id: string;
  provider: string;
  remote: string;
  /** A folder inside the project's own, with "/" between its parts. */
  path: string;
  branch: string;
  /** True when left out. */
  required?: boolean;
}

export interface ProjectFile {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: string;
  displayName: string;
  classification: (typeof CLASSIFICATIONS)[number];
  providers: Record<string, Provider>;
  wikis: Checkout[];
  repositories: Checkout[];
  /** On Azure DevOps, a project and its team; on GitHub, the issues of one of this file's repositories; or, on either, the
   *  Backlog pages of one of its wikis. */
  backlog?: { provider: string; team?: string; repository?: string; wiki?: string };
  pipelines?: { provider: string; definitionId: number; label: string }[];
}

export interface Checked {
  /** The project, only when there is no problem at all. */
  project?: ProjectFile;
  problems: Problem[];
  /** Where each problem is in the text; undefined when the text could not be read as JSON. */
  source?: Source;
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const entries = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

export function checkProject(text: string): Checked {
  const whole = (message: string): Checked => ({ problems: [{ path: [], message, inSchema: false }] });
  if (text.length > MAX_PROJECT_FILE_CHARS) return whole('This file is larger than 256 KB, far more than a project needs.');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    // The parser's own message quotes the text, which may hold a secret.
    return { problems: [{ path: [], message: 'This is not valid JSON. VS Code underlines where it goes wrong.', inSchema: true }] };
  }
  const source = readSource(text);
  if (source.tooDeep) return whole('This file has groups nested too deeply to be a project.');
  if (isObj(raw) && Number.isInteger(raw.schemaVersion) && (raw.schemaVersion as number) > SCHEMA_VERSION) {
    // Its other fields may mean something else in that version, so they are not judged.
    return { source, problems: check(PROJECT_SCHEMA, raw).filter((p) => p.path[0] === 'schemaVersion') };
  }
  const problems = [
    ...source.repeated.map((path): Problem => ({ path, message: 'This field is written twice; only one can count.', inSchema: true })),
    ...check(PROJECT_SCHEMA, raw),
    ...(isObj(raw) ? together(raw) : []),
  ].sort((a, b) => source.find(a.path).start - source.find(b.path).start);
  return problems.length ? { problems, source } : { problems, source, project: raw as unknown as ProjectFile };
}

const DEVICE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const matches = (x: unknown, pattern: string): x is string => typeof x === 'string' && new RegExp(pattern, 'u').test(x);
/** An entry by its own name, as `Wiki "design"`, or by its place in the list when that name is itself wrong. */
const called = (what: string, name: unknown, pattern: string, i: number) => `${what} ${matches(name, pattern) ? `"${name}"` : i + 1}`;

/** What no schema can say: how the parts fit together. It skips a value whose own shape is wrong, which is reported
 *  already, so someone sees every problem at once. */
function together(raw: Obj): Problem[] {
  const problems: Problem[] = [];
  const wrong = (path: Path, message: string) => problems.push({ path, message, inSchema: false });
  const providers = isObj(raw.providers) ? raw.providers : {};

  /** The provider an entry names, if the file has it. */
  const providerOf = (entry: Obj, path: Path): Obj | undefined => {
    if (typeof entry.provider !== 'string') return undefined;
    const found = Object.hasOwn(providers, entry.provider) ? providers[entry.provider] : undefined;
    if (found === undefined) wrong([...path, 'provider'], 'No provider in this file has that name. Add it under "providers".');
    return isObj(found) ? found : undefined;
  };
  const mustBeAzure = (entry: Obj, path: Path) => {
    if (providerOf(entry, path)?.type === GITHUB) wrong([...path, 'provider'], 'This has to be on Azure DevOps for now.');
  };

  const ids = new Map<string, string>();
  const addresses = new Map<string, string>();
  const folders: { who: string; folder: string }[] = [];
  const checkouts = (['wikis', 'repositories'] as const).flatMap((list) =>
    entries(raw[list]).map((entry, i) => ({ entry, list, i, path: [list, i] as Path })),
  );
  for (const { entry, list, i, path } of checkouts) {
    if (!isObj(entry)) continue;
    const who = called(list === 'wikis' ? 'Wiki' : 'Repository', entry.id, ID, i);
    if (typeof entry.id === 'string') {
      const other = ids.get(entry.id);
      if (other) wrong([...path, 'id'], `${other} already has this id.`);
      else ids.set(entry.id, who);
    }

    const provider = providerOf(entry, path);
    if (matches(entry.remote, REMOTE)) {
      const at = [...path, 'remote'];
      const [, , host, organisation] = entry.remote.split('/');
      const expected = provider?.type === AZURE_DEVOPS ? 'dev.azure.com' : provider?.type === GITHUB ? 'github.com' : undefined;
      const owner = provider?.type === AZURE_DEVOPS ? provider.organization : provider?.owner;
      if (expected && host !== expected) wrong(at, `This address is not on ${expected}, where its provider is.`);
      else if (expected && typeof owner === 'string' && owner.toLowerCase() !== organisation!.toLowerCase()) {
        wrong(at, 'This address belongs to a different organisation from the one its provider names.');
      }
      const address = entry.remote.toLowerCase().replace(/\.git$/, '');
      const other = addresses.get(address);
      if (other) wrong(at, `${other} already has this address.`);
      else addresses.set(address, who);
    }

    if (matches(entry.path, FOLDER_PATH)) {
      const at = [...path, 'path'];
      if (entry.path.split('/').some((name) => DEVICE.test(name))) wrong(at, 'Windows keeps one of these names for itself, such as con or aux.');
      // Windows and Mac treat Repos and repos as one folder.
      const folder = entry.path.toLowerCase();
      const clash = folders.find((f) => f.folder === folder || f.folder.startsWith(`${folder}/`) || folder.startsWith(`${f.folder}/`));
      if (clash) {
        wrong(at, clash.folder === folder ? `${clash.who} already has this folder.` : `This folder and that of ${clash.who} are one inside the other. Each needs its own.`);
      }
      folders.push({ who, folder });
    }
  }

  if (isObj(raw.backlog)) {
    const { backlog } = raw;
    const on = providerOf(backlog, ['backlog'])?.type;
    if (backlog.wiki !== undefined) {
      for (const field of ['team', 'repository']) if (backlog[field] !== undefined) wrong(['backlog', field], 'A backlog in a wiki has only its provider and its wiki. Leave this out.');
      if (matches(backlog.wiki, ID)) {
        const wiki = entries(raw.wikis).find((w) => isObj(w) && w.id === backlog.wiki);
        if (!wiki) wrong(['backlog', 'wiki'], 'No wiki in this file has that id.');
        else if (on && isObj(wiki) && wiki.provider !== backlog.provider) wrong(['backlog', 'provider'], 'That wiki is on another provider. Name the same one here.');
      }
    } else if (on === GITHUB) {
      if (backlog.team !== undefined) wrong(['backlog', 'team'], 'A backlog on GitHub has no team. Leave this out.');
      if (backlog.repository === undefined) wrong(['backlog'], 'A backlog on GitHub needs "repository", the id of one of this file’s repositories, or "wiki", the id of one of its wikis.');
      else if (matches(backlog.repository, ID)) {
        const repository = entries(raw.repositories).find((r) => isObj(r) && r.id === backlog.repository);
        const its = isObj(repository) && typeof repository.provider === 'string' && Object.hasOwn(providers, repository.provider) ? providers[repository.provider] : undefined;
        if (!repository) wrong(['backlog', 'repository'], 'No repository in this file has that id.');
        else if (!isObj(its) || its.type !== GITHUB) wrong(['backlog', 'repository'], 'That repository is not on GitHub.');
      }
    } else if (on === AZURE_DEVOPS && backlog.repository !== undefined) {
      wrong(['backlog', 'repository'], 'Only a backlog on GitHub names a repository. Leave this out.');
    }
  }
  const pipelines = new Map<string, string>();
  entries(raw.pipelines).forEach((entry, i) => {
    if (!isObj(entry)) return;
    const path = ['pipelines', i];
    mustBeAzure(entry, path);
    const key = JSON.stringify([entry.provider, entry.definitionId]);
    const other = pipelines.get(key);
    if (other) wrong([...path, 'definitionId'], `${other} is the same one.`);
    else pipelines.set(key, called('Pipeline', entry.label, NAME, i));
  });
  return problems;
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One sentence on a good file. It says what was checked, and no more. */
export function summary(project: ProjectFile): string {
  const parts = [
    counted(project.wikis.length, 'wiki', 'wikis'),
    counted(project.repositories.length, 'repository', 'repositories'),
    ...(project.pipelines?.length ? [counted(project.pipelines.length, 'pipeline', 'pipelines')] : []),
  ];
  return `${project.displayName}: no problems found. ${parts.join(', ')}; ${project.classification}. The addresses were not contacted.`;
}
