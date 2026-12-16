// Reads the addresses people paste, as their browser or their Git shows them, into what they point at. Pure. A name,
// password or token before an "@" is dropped or refused, and is never repeated in a message.

import { HOST } from './azureClient.mts';

export type Address =
  | { on: 'azure'; organization: string; project: string | null; what: 'project' | 'team' | 'repository' | 'wiki'; name: string | null }
  | { on: 'azure'; organization: string; project: string; what: 'pipeline'; id: number }
  | { on: 'github'; owner: string; repository: string; wiki: boolean };

export interface Pasted {
  found: Address[];
  /** What is wrong with the first one that could not be read. */
  problem: string | undefined;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,49}$/;
const REPOSITORY = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

/** Addresses as typed or pasted, with spaces, commas or line breaks between them. */
export function readAddresses(typed: string): Pasted {
  const found = new Map<string, Address>();
  for (const part of typed.split(/[\s,]+/).filter(Boolean)) {
    const one = readAddress(part);
    if (typeof one === 'string') return { found: [], problem: one };
    found.set(JSON.stringify(one).toLowerCase(), one);
  }
  return { found: [...found.values()], problem: undefined };
}

/** One address, or why it cannot be used. */
export function readAddress(text: string): Address | string {
  const ssh = /^(?:ssh:\/\/)?git@(ssh\.dev\.azure\.com|github\.com)[:/](.+)$/i.exec(text);
  if (ssh) {
    const names = split(ssh[2]!);
    if (!names) return 'That address has characters that cannot be read.';
    return ssh[1]!.toLowerCase() === 'github.com' ? github(names) : names[0] === 'v3' && names.length === 4 ? azure([names[1]!, names[2]!, '_git', names[3]!], new URLSearchParams()) : UNKNOWN;
  }
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return UNKNOWN;
  }
  if (url.password) return 'That address has a password or token in it. Take out everything before the @ and paste it again.';
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return UNKNOWN;
  const names = split(url.pathname);
  if (!names) return 'That address has characters that cannot be read.';
  const host = url.hostname.toLowerCase();
  if (host === 'github.com' || host === 'www.github.com') return github(names);
  if (host === 'dev.azure.com') return azure(names, url.searchParams);
  const old = /^([a-z0-9-]+)\.visualstudio\.com$/.exec(host);
  if (old) return azure([old[1]!, ...(names[0]?.toLowerCase() === 'defaultcollection' ? names.slice(1) : names)], url.searchParams);
  return UNKNOWN;
}

const UNKNOWN = 'Use an address on dev.azure.com or github.com, such as https://dev.azure.com/organisation/project or https://github.com/owner/repository.';

function split(path: string): string[] | undefined {
  try {
    return path.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return undefined;
  }
}

function github(names: string[]): Address | string {
  const [owner, name, part] = names;
  const repository = name?.replace(/\.git$/, '');
  if (!owner || !NAME.test(owner)) return UNKNOWN;
  if (!repository) return 'That is a GitHub owner. Paste the address of each repository.';
  if (!REPOSITORY.test(repository)) return UNKNOWN;
  if (repository.endsWith('.wiki')) return { on: 'github', owner, repository: repository.slice(0, -5), wiki: true };
  return { on: 'github', owner, repository, wiki: part === 'wiki' };
}

function azure(names: string[], query: URLSearchParams): Address | string {
  const [organization, ...rest] = names;
  if (!organization || !NAME.test(organization)) return UNKNOWN;
  const base = { on: 'azure' as const, organization };
  if (!rest.length || rest[0] === '_projects') return { ...base, project: null, what: 'project', name: null };
  // A repository named after its project can leave the project out.
  if (rest[0] === '_git' && rest[1]) return repository(base, rest[1], rest[1]);
  const [project, hub, ...more] = rest as [string, string | undefined, ...string[]];
  if (project.startsWith('_')) return UNKNOWN;
  const whole: Address = { ...base, project, what: 'project', name: null };
  switch (hub?.toLowerCase()) {
    case '_git':
      return more[0] ? repository(base, project, more[0]) : whole;
    case '_wiki':
      return more[0] === 'wikis' && more[1] ? { ...base, project, what: 'wiki', name: more[1] } : whole;
    case '_build': {
      const id = Number(query.get('definitionId'));
      return Number.isInteger(id) && id > 0 && id < 2 ** 31 ? { ...base, project, what: 'pipeline', id } : whole;
    }
    case '_sprints':
    case '_backlogs':
    case '_boards': {
      // …/_boards/board/t/Team/…, …/_sprints/backlog/Team/…
      const team = more[1] === 't' ? more[2] : more[1];
      return team ? { ...base, project, what: 'team', name: team } : whole;
    }
    default:
      return whole;
  }
}

const repository = (base: { on: 'azure'; organization: string }, project: string, name: string): Address =>
  name.toLowerCase().endsWith('.wiki') ? { ...base, project, what: 'wiki', name } : { ...base, project, what: 'repository', name };

/** The same thing as an address a person can read, with nothing in it but where it is. */
export function written(a: Address): string {
  const e = encodeURIComponent;
  if (a.on === 'github') return `https://github.com/${a.owner}/${a.repository}${a.wiki ? '/wiki' : ''}`;
  const project = `${HOST}/${a.organization}${a.project ? `/${e(a.project)}` : ''}`;
  if (a.what === 'pipeline') return `${project}/_build?definitionId=${a.id}`;
  if (a.name === null) return project;
  return a.what === 'team' ? `${project}/_backlogs/backlog/${e(a.name)}` : `${project}/_git/${e(a.name)}`;
}
