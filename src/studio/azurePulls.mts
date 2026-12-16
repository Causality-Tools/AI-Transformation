// Reads one repository's pull requests from Azure DevOps. The client it is given can only read.

import { AzureClient, HOST, nameOf, outcomeOf, segment } from './azureClient.mts';
import { isId, isObj, list, momentOf, str, type Access } from './http.mts';
import type { ProjectFile } from './projectFile.mts';
import type { FoundPull, PullRepository } from './projectPulls.mts';
import { MAX_DETAIL_CHARS, ProviderError } from './provider.mts';
import { MAX_LINKED, MAX_PULLS_EACH, MAX_REVIEWERS, reviewOf, type CheckRun, type LinkedItem, type PullDetail, type Reviewer, type Vote } from './pulls.mts';

/** The latest runs asked for. */
const RUNS = 10;

/** A repository in Azure DevOps, by the names in its address. */
export interface AzureTarget {
  /** The project file's name for it. */
  label: string;
  organization: string;
  project: string;
  repository: string;
}

/** The project's repositories on Azure DevOps. The address decides where one is: its project can differ from the one its
 *  provider names. */
export function azureTargets(project: ProjectFile): AzureTarget[] {
  return project.repositories.flatMap((r): AzureTarget[] => {
    const [, organization, inProject, repository] = /^https:\/\/dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/]+)$/.exec(r.remote) ?? [];
    if (!organization || !inProject || !repository) return [];
    return [{ label: r.id, organization, project: decodeURIComponent(inProject), repository: decodeURIComponent(repository) }];
  });
}

/** Each organisation once, however it is written. */
export const organizationsIn = (targets: readonly { organization: string }[]) => [...new Map(targets.map((t) => [t.organization.toLowerCase(), t.organization])).values()];
const projectsIn = (targets: readonly { project: string }[]) => [...new Map(targets.map((t) => [t.project.toLowerCase(), t.project])).values()];
/** What a card names as its source. */
export function sourceOfProjects(targets: readonly { project: string }[]): string {
  const names = projectsIn(targets);
  return `Azure DevOps, ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`;
}

const VOTE: Record<string, Vote> = { '10': 'approved', '5': 'suggestions', '0': 'none', '-5': 'waiting', '-10': 'rejected' };

function toReviewers(raw: unknown): Reviewer[] {
  return list(raw)
    .filter(isObj)
    .map((r) => ({
      name: nameOf(r) ?? 'Someone',
      vote: r.hasDeclined === true ? 'declined' : (VOTE[String(r.vote)] ?? 'none'),
      required: r.isRequired === true,
    }));
}

export const branchName = (ref: unknown) => str(ref, 300).replace(/^refs\/(?:heads|tags)\//, '') || 'unknown';

function toPull(raw: unknown): FoundPull | undefined {
  if (!isObj(raw) || !isId(raw.pullRequestId)) return undefined;
  const status = raw.status === 'active' ? 'open' : raw.status === 'completed' ? 'merged' : undefined;
  const openedAt = momentOf(raw.creationDate);
  if (!status || !openedAt) return undefined;
  return {
    number: raw.pullRequestId,
    title: str(raw.title) || 'Untitled',
    status,
    draft: raw.isDraft === true,
    conflicts: status === 'open' && raw.mergeStatus === 'conflicts',
    review: reviewOf(toReviewers(raw.reviewers)),
    author: nameOf(raw.createdBy),
    from: branchName(raw.sourceRefName),
    into: branchName(raw.targetRefName),
    openedAt,
    mergedAt: status === 'merged' ? momentOf(raw.closedDate) : null,
  };
}

export const NOT_CONNECTED = 'Its organisation is not connected.';

export class AzurePulls implements PullRepository {
  readonly host = 'azure';
  readonly label: string;
  readonly #target: AzureTarget;
  readonly #client: AzureClient | undefined;
  #id: Promise<string> | undefined;

  /** `access` is undefined when the person has not connected its organisation. */
  constructor(target: AzureTarget, access: Access | undefined) {
    this.label = target.label;
    this.#target = target;
    const meanings = {
      denied: 'This account may not read this repository in Azure DevOps.',
      notFound: 'Azure DevOps has no such repository, or this account cannot see it.',
    };
    this.#client = access && new AzureClient(target.organization, access, meanings);
  }

  async pulls(since: Date, signal: AbortSignal): Promise<{ items: FoundPull[]; more: boolean }> {
    const ask = async (criteria: string) => {
      const answer = await this.#git(`pullrequests?${criteria}&$top=${MAX_PULLS_EACH + 1}`, signal);
      const all = list(answer.value);
      return { items: all.slice(0, MAX_PULLS_EACH).map(toPull).filter((p) => p !== undefined), more: all.length > MAX_PULLS_EACH };
    };
    const [open, merged] = await Promise.all([
      ask('searchCriteria.status=active'),
      ask(`searchCriteria.status=completed&searchCriteria.queryTimeRangeType=closed&searchCriteria.minTime=${encodeURIComponent(since.toISOString())}`),
    ]);
    const recent = merged.items.filter((p) => p.mergedAt !== null && p.mergedAt >= since.toISOString());
    // Older than the days asked for means that Azure DevOps had no more recent ones to give.
    return { items: [...open.items, ...recent], more: open.more || (merged.more && recent.length === merged.items.length) };
  }

  #call(scope: readonly string[], route: string, signal: AbortSignal, query?: unknown): Promise<Record<string, unknown>> {
    if (!this.#client) throw new ProviderError('signedOut', NOT_CONNECTED);
    return this.#client.call(scope, route, signal, query);
  }

  /** The repository's id: some calls do not take a name. */
  async #repository(signal: AbortSignal): Promise<string> {
    const { project, repository } = this.#target;
    this.#id ??= this.#call([project], `git/repositories/${segment(repository)}`, signal).then((found) => {
      const id = str(found.id, 40);
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ProviderError('unexpected', 'Azure DevOps described this repository in a form this does not know.');
      return id;
    });
    try {
      return await this.#id;
    } catch (err) {
      this.#id = undefined;
      throw err;
    }
  }

  async #git(route: string, signal: AbortSignal): Promise<Record<string, unknown>> {
    return this.#call([this.#target.project], `git/repositories/${await this.#repository(signal)}/${route}`, signal);
  }

  async pull(number: number, signal: AbortSignal): Promise<PullDetail> {
    const raw = await this.#git(`pullrequests/${number}?includeWorkItemRefs=true`, signal);
    const description = typeof raw.description === 'string' ? raw.description : '';
    const ids = list(raw.workItemRefs).map((r) => (isObj(r) ? Number(r.id) : NaN)).filter(isId);
    const [items, checks] = await Promise.all([this.#items([...new Set(ids)].slice(0, MAX_LINKED), signal), this.#checks(number, signal)]);
    return {
      reviewers: toReviewers(raw.reviewers).slice(0, MAX_REVIEWERS),
      items,
      checks: checks?.slice(0, RUNS) ?? null,
      moreChecks: !!checks && checks.length > RUNS,
      description: description.replace(/\r\n?/g, '\n').slice(0, MAX_DETAIL_CHARS),
      cut: description.length > MAX_DETAIL_CHARS,
    };
  }

  /** The linked items' titles. A pull request only has their numbers, and they can be in another project. */
  async #items(ids: number[], signal: AbortSignal): Promise<LinkedItem[]> {
    if (!ids.length) return [];
    const found = new Map<number, LinkedItem>();
    try {
      const body = { ids, fields: ['System.Id', 'System.WorkItemType', 'System.Title', 'System.State'], errorPolicy: 'Omit' };
      for (const raw of list((await this.#call([], 'wit/workitemsbatch', signal, body)).value)) {
        if (!isObj(raw) || !isId(raw.id) || !isObj(raw.fields)) continue;
        const f = raw.fields;
        found.set(raw.id, { id: raw.id, type: str(f['System.WorkItemType']), title: str(f['System.Title']), state: str(f['System.State']) });
      }
    } catch (err) {
      // Someone may read code and not the backlog: the numbers are still worth showing.
      if (!(err instanceof ProviderError) || err.failure === 'signedOut') throw err;
    }
    return ids.map((id) => found.get(id) ?? { id, type: '', title: '', state: '' });
  }

  /** The runs that checked it, newest first, which Azure DevOps runs on a branch of their own. `assumption`: it is
   *  always this one. */
  async #checks(number: number, signal: AbortSignal): Promise<CheckRun[] | null> {
    const branch = encodeURIComponent(`refs/pull/${number}/merge`);
    const route = `build/builds?branchName=${branch}&repositoryId=${await this.#repository(signal)}&repositoryType=TfsGit&queryOrder=queueTimeDescending&$top=${RUNS + 1}`;
    try {
      return list((await this.#call([this.#target.project], route, signal)).value)
        .filter(isObj)
        .filter((b) => isId(b.id))
        .map((b) => ({
          id: b.id as number,
          pipeline: (isObj(b.definition) ? str(b.definition.name) : '') || 'A pipeline',
          number: str(b.buildNumber, 260) || String(b.id),
          outcome: outcomeOf(b.status, b.result),
        }));
    } catch (err) {
      // As with items: the pull request is still worth showing.
      if (!(err instanceof ProviderError) || err.failure === 'signedOut') throw err;
      return null;
    }
  }

  url(number: number): string {
    const { organization, project, repository } = this.#target;
    return `${HOST}/${segment(organization)}/${segment(project)}/_git/${segment(repository)}/pullrequest/${number}`;
  }
}
