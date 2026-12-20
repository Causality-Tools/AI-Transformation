// What there is in an Azure DevOps organisation, so that a person can choose from it rather than type it. It only reads.

import { AzureClient, segment } from './azureClient.mts';
import { isId, isObj, list, str, type Access, type Obj } from './http.mts';

export interface Offer {
  project: string;
  wikis: { name: string; branch: string }[];
  repositories: { name: string; branch: string }[];
  pipelines: { id: number; name: string }[];
  /** The default team first. */
  teams: string[];
}

const MANY = 200;
const named = (x: unknown): Obj[] => list(x).filter((v): v is Obj => isObj(v) && !!str(v.name));
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
const branchOf = (x: unknown, usual: string) => str(x).replace(/^refs\/heads\//, '') || usual;

export class AzureDiscovery {
  readonly #client: AzureClient;

  constructor(organization: string, access: Access) {
    this.#client = new AzureClient(organization, access, {
      denied: 'This account may not look there. Use another account, or ask for access to the project.',
      notFound: 'Azure DevOps has no such project, or this account cannot see it.',
    });
  }

  async projects(signal: AbortSignal): Promise<string[]> {
    const answer = await this.#client.call([], `projects?stateFilter=wellFormed&$top=${MANY}`, signal);
    return named(answer.value).map((p) => str(p.name)).sort((a, b) => a.localeCompare(b));
  }

  async offer(project: string, signal: AbortSignal): Promise<Offer> {
    const whole = await this.#client.call([], `projects/${segment(project)}`, signal);
    const name = str(whole.name) || project;
    // A part this account may not read is left empty: the rest can still be chosen.
    const some = (route: string, scope: string[] = [name]) => this.#client.call(scope, route, signal).then((a) => named(a.value), (err) => (signal.aborted ? Promise.reject(err) : []));
    const [repositories, wikis, pipelines, teams] = await Promise.all([
      some('git/repositories'),
      some('wiki/wikis'),
      some(`build/definitions?$top=${MANY}`),
      some(`projects/${segment(name)}/teams?$top=${MANY}`, []),
    ]);
    return {
      project: name,
      // One kept in a code repository comes with that repository.
      wikis: wikis
        .filter((w) => str(w.type).toLowerCase() === 'projectwiki')
        .map((w) => {
          const version = list(w.versions).find(isObj);
          return { name: str(w.name), branch: branchOf(version?.version, 'wikiMaster') };
        }),
      repositories: repositories
        .filter((r) => r.isDisabled !== true && !str(r.name).toLowerCase().endsWith('.wiki'))
        .map((r) => ({ name: str(r.name), branch: branchOf(r.defaultBranch, 'main') }))
        .sort(byName),
      pipelines: pipelines.flatMap((p) => (isId(p.id) ? [{ id: p.id, name: str(p.name) }] : [])).sort(byName),
      teams: teamsOf(whole, teams),
    };
  }

  /** A project's teams, its default team first, and its name as Azure DevOps writes it. */
  async teams(project: string, signal: AbortSignal): Promise<{ project: string; teams: string[] }> {
    const whole = await this.#client.call([], `projects/${segment(project)}`, signal);
    const name = str(whole.name) || project;
    const answer = await this.#client.call([], `projects/${segment(name)}/teams?$top=${MANY}`, signal);
    return { project: name, teams: teamsOf(whole, named(answer.value)) };
  }
}

function teamsOf(project: Obj, teams: Obj[]): string[] {
  const first = isObj(project.defaultTeam) ? str(project.defaultTeam.name) : '';
  return teams.map((t) => str(t.name)).sort((a, b) => Number(b === first) - Number(a === first) || a.localeCompare(b));
}
