// Puts a project file together from what a person chose. Pure. The result goes through the same check as a file written
// by hand, so nothing is written that would be refused.

import { written } from './address.mts';
import { checkProject, type Checkout, type ProjectFile } from './projectFile.mts';
import { AZURE_DEVOPS, FOLDER_PATH, GITHUB, REMOTE, SCHEMA_VERSION } from './projectSchema.mts';
import { canonicalRemote } from './repositories.mts';

export interface ChosenAzure {
  organization: string;
  project: string;
  wikis: { name: string; branch: string }[];
  repositories: { name: string; branch: string }[];
  pipelines: { id: number; name: string }[];
}
export interface ChosenGitHub {
  owner: string;
  repository: string;
  wiki: boolean;
}
export interface Chosen {
  name: string;
  classification: ProjectFile['classification'];
  azure: ChosenAzure[];
  github: ChosenGitHub[];
  /** The Azure DevOps project whose backlog it is, by its place in `azure`. No team means its default team. */
  backlog: { azure: number; team: string | null } | null;
  /** Clones already in the folder, as the folder's name and the address it came from. */
  here: { folder: string; remote: string }[];
}

export interface Draft {
  project: ProjectFile;
  text: string;
  fileName: string;
  /** What was chosen but cannot be in a project file, by name. */
  leftOut: string[];
}

/** A short name in small letters, for an id. */
export function slug(name: string, fallback: string): string {
  const s = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36).replace(/-+$/, '');
  return s || fallback;
}

/** A name as a folder: its own, with a dash for anything a project file does not allow. */
function folderName(name: string, fallback: string): string {
  const plain = name.replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^[^A-Za-z0-9_]+/, '').slice(0, 60).replace(/[^A-Za-z0-9_-]+$/, '');
  return new RegExp(FOLDER_PATH).test(plain) ? plain : fallback;
}

/** The first of `name`, `name-2`, `name-3`… that is free. Capitals do not make a name different. */
export function free(name: string, taken: Set<string>): string {
  let one = name;
  for (let i = 2; taken.has(one.toLowerCase()); i++) one = `${name}-${i}`;
  taken.add(one.toLowerCase());
  return one;
}

const branchOr = (branch: string, usual: string) => (/^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/.test(branch) ? branch : usual);

export function draft(chosen: Chosen): Draft | { problem: string } {
  const ids = new Set<string>();
  const folders = new Set<string>(chosen.here.map((h) => h.folder.toLowerCase()));
  const addresses = new Set<string>();
  const leftOut: string[] = [];
  const providers: ProjectFile['providers'] = {};
  const names = new Set<string>();
  const wikis: Checkout[] = [];
  const repositories: Checkout[] = [];

  const add = (list: Checkout[], provider: string, name: string, remote: string, branch: string) => {
    if (!new RegExp(REMOTE).test(remote)) return void leftOut.push(name);
    const address = canonicalRemote(remote) ?? remote;
    if (addresses.has(address)) return;
    addresses.add(address);
    const found = chosen.here.find((h) => canonicalRemote(h.remote) === address && new RegExp(FOLDER_PATH).test(h.folder));
    const id = free(slug(name, 'part'), ids);
    list.push({ id, provider, remote, path: found?.folder ?? free(folderName(name, id), folders), branch });
  };

  const azureProviders = chosen.azure.map((a) => {
    const provider = free('ado', names);
    providers[provider] = { type: AZURE_DEVOPS, organization: a.organization, project: a.project };
    const at = (name: string) => written({ on: 'azure', organization: a.organization, project: a.project, what: 'repository', name });
    for (const w of a.wikis) add(wikis, provider, w.name, at(w.name), branchOr(w.branch, 'wikiMaster'));
    for (const r of a.repositories) add(repositories, provider, r.name, at(r.name), branchOr(r.branch, 'main'));
    return provider;
  });
  const owners = new Map<string, { provider: string; owner: string }>();
  for (const g of chosen.github) {
    // Capitals do not make another owner: the first way it was written is used for all of its addresses.
    const known = owners.get(g.owner.toLowerCase()) ?? { provider: free('github', names), owner: g.owner };
    owners.set(g.owner.toLowerCase(), known);
    const { provider, owner } = known;
    providers[provider] = { type: GITHUB, owner };
    const at = `https://github.com/${owner}/${g.repository}`;
    if (g.wiki) add(wikis, provider, `${g.repository}.wiki`, `${at}.wiki.git`, 'master');
    else add(repositories, provider, g.repository, `${at}.git`, 'main');
  }
  const pipelines = chosen.azure.flatMap((a, i) => a.pipelines.map((p) => ({ provider: azureProviders[i]!, definitionId: p.id, label: clean(p.name) || `Pipeline ${p.id}` })));
  const projectId = slug(chosen.name, 'project');
  const project: ProjectFile = {
    schemaVersion: SCHEMA_VERSION,
    projectId,
    displayName: clean(chosen.name),
    classification: chosen.classification,
    providers,
    wikis,
    repositories,
    ...(chosen.backlog ? { backlog: { provider: azureProviders[chosen.backlog.azure]!, ...(chosen.backlog.team ? { team: chosen.backlog.team } : {}) } } : {}),
    ...(pipelines.length ? { pipelines } : {}),
  };
  const text = `${JSON.stringify(project, null, 2)}\n`;
  const { problems } = checkProject(text);
  if (problems.length) return { problem: problems[0]!.message };
  return { project, text, fileName: `${projectId}.ai-project.json`, leftOut };
}

/** A name as a project file allows it. */
const clean = (name: string) => name.replace(/\p{C}/gu, '').trim().slice(0, 100).trim();

/** A clone's own address, from the text of its .git/config. Anything before an "@" is left behind. */
export function originOf(config: string): string | undefined {
  const section = /\[remote "origin"\]([^[]*)/.exec(config)?.[1];
  const url = section && /^\s*url\s*=\s*(\S+)\s*$/m.exec(section)?.[1];
  return url?.replace(/^(https?:\/\/)[^/@]*@/, '$1');
}

/** The same file with one branch changed, and nothing else. Undefined when it is not written as expected. */
export function withBranch(text: string, at: number, branch: string): string | undefined {
  const from = text.slice(at);
  const m = /^"branch"(\s*:\s*)"[^"\\\n]*"/.exec(from);
  return m ? `${text.slice(0, at)}"branch"${m[1]}${JSON.stringify(branch)}${from.slice(m[0].length)}` : undefined;
}
