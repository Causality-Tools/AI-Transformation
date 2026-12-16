// Reads pipelines and their runs from Azure DevOps, project by project. One that cannot be read is named, and does not
// hide the rest. A pipeline's definition and its runs are kept apart: one is a file that changes, the other a record of
// what happened once. The client it is given can only read.

import { AzureClient, HOST, NoSuchThing, nameOf, outcomeOf, segment } from './azureClient.mts';
import { NOT_CONNECTED, azureTargets, branchName, sourceOfProjects } from './azurePulls.mts';
import type { Unread } from './feed.mts';
import { eachOf, isId, isObj, list, momentOf, str, type Access, type Obj } from './http.mts';
import {
  MAX_PIPELINES,
  MAX_RUNS,
  MAX_STAGES,
  type Definition,
  type Pipeline,
  type PipelinesPage,
  type PipelinesProvider,
  type Reason,
  type Run,
  type RunDetail,
  type Step,
} from './pipelines.mts';
import type { ProjectFile } from './projectFile.mts';
import { AZURE_DEVOPS } from './projectSchema.mts';
import { ProviderError, whyNot, worst } from './provider.mts';
import { canonicalRemote } from './repositories.mts';

/** One Azure DevOps project to look in. */
export interface PipelinePlace {
  organization: string;
  project: string;
  /** The pipelines the project file names here. Empty when it names none anywhere: then every one that builds `repos`. */
  wanted: { id: number; label: string }[];
  /** The project file's repositories that are in this Azure DevOps project. */
  repos: { label: string; repository: string }[];
}

export interface PipelinePlan {
  listed: boolean;
  places: PipelinePlace[];
  /** The project file's names for its GitHub repositories, by owner and name: Azure DevOps can build those too. */
  github: Record<string, string>;
}

export function pipelinesOf(project: ProjectFile): PipelinePlan {
  const places = new Map<string, PipelinePlace>();
  const place = (organization: string, name: string) => {
    const key = `${organization}/${name}`.toLowerCase();
    const found = places.get(key) ?? { organization, project: name, wanted: [], repos: [] };
    places.set(key, found);
    return found;
  };
  for (const t of azureTargets(project)) place(t.organization, t.project).repos.push({ label: t.label, repository: t.repository });
  for (const p of project.pipelines ?? []) {
    const provider = project.providers[p.provider];
    if (provider?.type === AZURE_DEVOPS) place(provider.organization, provider.project).wanted.push({ id: p.definitionId, label: p.label });
  }
  const listed = !!project.pipelines?.length;
  const github = project.repositories.flatMap((r) => {
    const name = canonicalRemote(r.remote);
    return name?.startsWith('github/') ? [[name.slice('github/'.length), r.id]] : [];
  });
  return { listed, places: [...places.values()].filter((p) => (listed ? p.wanted.length : p.repos.length)), github: Object.fromEntries(github) };
}

const REASON: Record<string, Reason> = {
  manual: 'manual',
  individualci: 'push',
  batchedci: 'push',
  schedule: 'schedule',
  scheduleforced: 'schedule',
  pullrequest: 'pullRequest',
  buildcompletion: 'pipeline',
  resourcetrigger: 'pipeline',
};

function toRun(raw: unknown, index: number): Run | undefined {
  if (!isObj(raw) || !isId(raw.id)) return undefined;
  const queuedAt = momentOf(raw.queueTime) ?? momentOf(raw.startTime);
  if (!queuedAt) return undefined;
  const branch = branchName(raw.sourceBranch);
  const pull = Number(/^refs\/pull\/(\d{1,10})\//.exec(branch)?.[1]);
  const commit = str(raw.sourceVersion, 40);
  return {
    key: `b${index}-${raw.id}`,
    id: raw.id,
    number: str(raw.buildNumber, 260) || String(raw.id),
    outcome: outcomeOf(raw.status, raw.result),
    branch,
    pull: isId(pull) ? pull : null,
    commit: /^[0-9a-f]{40}$/.test(commit) ? commit.slice(0, 8) : null,
    reason: REASON[str(raw.reason).toLowerCase()] ?? 'other',
    by: nameOf(raw.requestedFor),
    queuedAt,
    startedAt: momentOf(raw.startTime),
    finishedAt: momentOf(raw.finishTime),
  };
}

/** The parts of a run, in order. Every run of a pipeline with no stages of its own has one called `__default`. */
export function stepsOf(timeline: Obj | undefined): Pick<RunDetail, 'parts' | 'steps'> {
  const records = list(timeline?.records).filter(isObj);
  const of = (type: string) => records.filter((r) => r.type === type).sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0));
  const stages = of('Stage').filter((r) => r.name !== '__default');
  const steps = (stages.length ? stages : of('Job')).slice(0, MAX_STAGES).map((r): Step => ({ name: str(r.name) || 'Unnamed', outcome: outcomeOf(r.state, r.result) }));
  return { parts: stages.length ? 'stages' : 'jobs', steps };
}

const KEY = /^[bd](\d{1,3})-(\d{1,10})$/;

export class AzurePipelines implements PipelinesProvider {
  readonly source: string;
  readonly listed: boolean;
  readonly #plan: PipelinePlan;
  readonly #clients: (AzureClient | undefined)[];
  /** Which pipeline each run belongs to, from the last reading. */
  #definitionOf = new Map<string, number>();
  /** Names of the project's repositories by their ids, for each place. */
  readonly #names: Map<string, string>[];

  constructor(plan: PipelinePlan, access: (organization: string) => Access | undefined) {
    this.source = sourceOfProjects(plan.places);
    this.listed = plan.listed;
    this.#plan = plan;
    this.#names = plan.places.map(() => new Map());
    this.#clients = plan.places.map(({ organization }) => {
      const use = access(organization);
      return use && new AzureClient(organization, use, { denied: 'This account may not read the pipelines of this project in Azure DevOps.', notFound: 'Azure DevOps has no such project, or this account cannot see it.' });
    });
  }

  #call(i: number, route: string, signal: AbortSignal): Promise<Obj> {
    const client = this.#clients[i];
    if (!client) throw new ProviderError('signedOut', NOT_CONNECTED);
    return client.call([this.#plan.places[i]!.project], route, signal);
  }

  async pipelines(signal: AbortSignal): Promise<PipelinesPage> {
    const unread: Unread[] = [];
    const errors: unknown[] = [];
    const pages = await eachOf(this.#plan.places, async (place, i) => {
      try {
        return await this.#place(i, signal);
      } catch (err) {
        errors.push(err);
        unread.push({ name: place.project, why: whyNot(err) });
        return undefined;
      }
    });
    const read = pages.filter((p) => p !== undefined);
    if (!read.length && errors.length) throw worst(errors);
    const items = read.flatMap((p) => p.items);
    this.#definitionOf = new Map(items.flatMap((p) => p.runs.map((r) => [r.key, Number(p.key.split('-')[1])])));
    return { items: items.slice(0, MAX_PIPELINES), unread: [...unread, ...read.flatMap((p) => p.unread)], more: items.length > MAX_PIPELINES || read.some((p) => p.more) };
  }

  async #place(i: number, signal: AbortSignal): Promise<PipelinesPage> {
    const place = this.#plan.places[i]!;
    const names = await this.#repositories(i, signal);
    const { found, unread } = this.listed ? await this.#wanted(i, signal) : await this.#building(i, names, signal);
    const ids = [...found.keys()].slice(0, MAX_PIPELINES);
    if (!ids.length) return { items: [], unread, more: false };
    const asked = `build/builds?definitions=${ids.join(',')}`;
    const [recent, good] = await Promise.all([
      this.#call(i, `${asked}&maxBuildsPerDefinition=${MAX_RUNS}&queryOrder=queueTimeDescending&$top=${MAX_RUNS * MAX_PIPELINES}`, signal),
      this.#call(i, `${asked}&statusFilter=completed&resultFilter=succeeded&maxBuildsPerDefinition=1&queryOrder=finishTimeDescending&$top=${MAX_PIPELINES}`, signal),
    ]);
    const of = (answer: Obj, id: number) => list(answer.value).filter((b): b is Obj => isObj(b) && isObj(b.definition) && b.definition.id === id);
    const items = ids.map((id): Pipeline => {
      const builds = of(recent, id);
      const { name, repository } = found.get(id)!;
      return {
        key: `d${i}-${id}`,
        name,
        repository: repository ?? builds.map((b) => this.#repositoryName(i, b.repository)).find((r) => r !== null) ?? null,
        lastSucceededAt: of(good, id).map((b) => momentOf(b.finishTime)).find((t) => t !== null) ?? null,
        runs: builds
          .map((b) => toRun(b, i))
          .filter((r) => r !== undefined)
          .sort((a, b) => b.queuedAt.localeCompare(a.queuedAt) || b.id - a.id)
          .slice(0, MAX_RUNS),
      };
    });
    return { items, unread, more: found.size > ids.length };
  }

  /** The ids of this project's repositories, by the project file's names for them. */
  async #repositories(i: number, signal: AbortSignal): Promise<Map<string, string>> {
    const { repos } = this.#plan.places[i]!;
    const ids = new Map<string, string>();
    if (!repos.length) return ids;
    let all: Obj[];
    try {
      all = list((await this.#call(i, 'git/repositories', signal)).value).filter(isObj);
    } catch (err) {
      // Someone may see the pipelines the file names, and not the code.
      if (this.listed && err instanceof ProviderError && (err.failure === 'denied' || err.failure === 'notFound')) return ids;
      throw err;
    }
    for (const { label, repository } of repos) {
      const id = all.map((r) => (str(r.name).toLowerCase() === repository.toLowerCase() || str(r.id) === repository ? str(r.id, 40) : '')).find(Boolean);
      if (id) ids.set(label, id);
    }
    this.#names[i] = new Map([...ids].map(([label, id]) => [id, label]));
    return ids;
  }

  #repositoryName(i: number, raw: unknown): string | null {
    if (!isObj(raw)) return null;
    const id = str(raw.id);
    return (str(raw.type).toLowerCase() === 'github' ? this.#plan.github[id.toLowerCase()] : this.#names[i]!.get(id)) ?? null;
  }

  /** The pipelines the project file names. */
  async #wanted(i: number, signal: AbortSignal): Promise<{ found: Map<number, { name: string; repository: string | null }>; unread: Unread[] }> {
    const { wanted } = this.#plan.places[i]!;
    const answer = await this.#call(i, `build/definitions?definitionIds=${wanted.map((w) => w.id).join(',')}`, signal);
    const there = new Set(list(answer.value).map((d) => (isObj(d) ? d.id : undefined)));
    return {
      found: new Map(wanted.filter((w) => there.has(w.id)).map((w) => [w.id, { name: w.label, repository: null }])),
      unread: wanted.filter((w) => !there.has(w.id)).map((w) => ({ name: w.label, why: `Azure DevOps has no pipeline ${w.id} here, or this account cannot see it.` })),
    };
  }

  /** The pipelines that build the project's repositories, when the project file names none. */
  async #building(i: number, ids: Map<string, string>, signal: AbortSignal): Promise<{ found: Map<number, { name: string; repository: string | null }>; unread: Unread[] }> {
    const { repos } = this.#plan.places[i]!;
    const found = new Map<number, { name: string; repository: string | null }>();
    const unread = repos.filter((r) => !ids.has(r.label)).map((r) => ({ name: r.label, why: 'Azure DevOps has no such repository, or this account cannot see it.' }));
    const answers = await eachOf([...ids], async ([label, id]) => ({
      label,
      answer: await this.#call(i, `build/definitions?repositoryId=${id}&repositoryType=TfsGit&$top=${MAX_PIPELINES + 1}`, signal),
    }));
    for (const { label, answer } of answers) {
      for (const d of list(answer.value)) {
        if (isObj(d) && isId(d.id) && d.quality !== 'draft' && !found.has(d.id)) found.set(d.id, { name: str(d.name) || `Pipeline ${d.id}`, repository: label });
      }
    }
    return { found, unread };
  }

  async run(key: string, signal: AbortSignal): Promise<RunDetail> {
    const { index, id } = this.#find(key);
    const client = this.#clients[index]!;
    const { project } = this.#plan.places[index]!;
    const [timeline, definition] = await Promise.all([
      // A run that never started has no timeline.
      client.maybe([project], `build/builds/${id}/timeline`, signal).catch((err: unknown) => {
        if (err instanceof NoSuchThing) return undefined;
        throw err;
      }),
      this.#definition(index, this.#definitionOf.get(key), signal),
    ]);
    return { ...stepsOf(timeline), definition };
  }

  async #definition(i: number, id: number | undefined, signal: AbortSignal): Promise<Definition> {
    if (id === undefined) return { kind: 'unknown' };
    let raw: Obj;
    try {
      raw = await this.#call(i, `build/definitions/${id}`, signal);
    } catch (err) {
      // The run is still worth showing when its pipeline has been deleted.
      if (err instanceof NoSuchThing) return { kind: 'unknown' };
      throw err;
    }
    const process = isObj(raw.process) ? raw.process : {};
    const path = str(process.yamlFilename, 500).replace(/^(?:\.?\/)+/, '');
    if (path) return { kind: 'file', path, repository: this.#repositoryName(i, raw.repository), here: false };
    return process.type === 1 ? { kind: 'website' } : { kind: 'unknown' };
  }

  #find(key: string): { index: number; id: number } {
    const [, index, id] = KEY.exec(key) ?? [];
    if (index === undefined || !this.#plan.places[Number(index)]) throw new ProviderError('notFound', 'That run is not in the list.');
    return { index: Number(index), id: Number(id) };
  }

  /** The run's own page, for the person's browser. */
  url(key: string): string {
    const { index, id } = this.#find(key);
    const { organization, project } = this.#plan.places[index]!;
    return `${HOST}/${segment(organization)}/${segment(project)}/_build/results?buildId=${id}`;
  }
}
