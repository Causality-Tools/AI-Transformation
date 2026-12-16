// Reads pull requests from Azure DevOps, repository by repository. One that cannot be read is named, and does not hide
// the rest. The client it is given can only read.

import { AzureClient, HOST, eachOf, isId, isObj, list, momentOf, nameOf, outcomeOf, segment, str, type Access } from './azureClient.mts';
import type { Unread } from './feed.mts';
import type { ProjectFile } from './projectFile.mts';
import { MAX_DETAIL_CHARS, ProviderError, type Failure } from './provider.mts';
import {
  MAX_CHECKS,
  MAX_LINKED,
  MAX_PULLS,
  MAX_PULLS_EACH,
  MAX_REVIEWERS,
  MERGED_DAYS,
  reviewOf,
  type CheckRun,
  type LinkedItem,
  type Pull,
  type PullDetail,
  type PullsPage,
  type PullsProvider,
  type Reviewer,
  type Vote,
} from './pulls.mts';

const DAY_MS = 86_400_000;

/** A repository in Azure DevOps, by the names in its address. */
export interface RepoTarget {
  /** The project file's name for it. */
  label: string;
  organization: string;
  project: string;
  repository: string;
}

/** The project's repositories on Azure DevOps, and how many are elsewhere. The address decides where one is: its
 *  project can differ from the one its provider names. */
export function reposOf(project: ProjectFile): { targets: RepoTarget[]; elsewhere: number } {
  const targets = project.repositories.flatMap((r): RepoTarget[] => {
    const [, organization, inProject, repository] = /^https:\/\/dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/]+)$/.exec(r.remote) ?? [];
    if (!organization || !inProject || !repository) return [];
    return [{ label: r.id, organization, project: decodeURIComponent(inProject), repository: decodeURIComponent(repository) }];
  });
  return { targets, elsewhere: project.repositories.length - targets.length };
}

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

const KEY = /^p(\d{1,2})-(\d{1,10})$/;

function toPull(raw: unknown, index: number, repository: string): Pull | undefined {
  if (!isObj(raw) || !isId(raw.pullRequestId)) return undefined;
  const status = raw.status === 'active' ? 'open' : raw.status === 'completed' ? 'merged' : undefined;
  const openedAt = momentOf(raw.creationDate);
  if (!status || !openedAt) return undefined;
  return {
    key: `p${index}-${raw.pullRequestId}`,
    number: raw.pullRequestId,
    repository,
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

/** One failure for the whole card, when nothing at all could be read. Being signed out counts for most. */
export function worst(errors: readonly unknown[]): unknown {
  const order: Failure[] = ['signedOut', 'denied', 'offline', 'busy'];
  const rank = (e: unknown) => (e instanceof ProviderError && order.includes(e.failure) ? order.indexOf(e.failure) : order.length);
  return [...errors].sort((a, b) => rank(a) - rank(b))[0];
}

/** Why one part could not be read. An error that was not planned for is not excused as one. */
export function whyNot(err: unknown): string {
  if (err instanceof ProviderError) return err.message;
  throw err;
}

export const NOT_CONNECTED = 'Its organisation is not connected.';

/** A repository's page in the person's own browser. */
const repoUrl = (t: RepoTarget) => `${HOST}/${[t.organization, t.project].map(segment).join('/')}/_git/${segment(t.repository)}`;

export class AzurePulls implements PullsProvider {
  readonly source: string;
  readonly elsewhere: number;
  readonly #repos: { target: RepoTarget; client: AzureClient | undefined; id?: Promise<string> }[];
  readonly #now: () => Date;

  constructor(plan: { targets: RepoTarget[]; elsewhere: number }, access: (organization: string) => Access | undefined, now: () => Date = () => new Date()) {
    this.source = sourceOfProjects(plan.targets);
    this.elsewhere = plan.elsewhere;
    this.#now = now;
    this.#repos = plan.targets.map((target) => {
      const use = access(target.organization);
      const meanings = {
        denied: 'This account may not read this repository in Azure DevOps.',
        notFound: 'Azure DevOps has no such repository, or this account cannot see it.',
      };
      return { target, client: use && new AzureClient(target.organization, use, meanings) };
    });
  }

  async pulls(signal: AbortSignal): Promise<PullsPage> {
    const since = new Date(this.#now().getTime() - MERGED_DAYS * DAY_MS);
    const unread: Unread[] = [];
    const errors: unknown[] = [];
    const pages = await eachOf(this.#repos, async (_, i) => {
      try {
        return await this.#repository(i, since, signal);
      } catch (err) {
        errors.push(err);
        unread.push({ name: this.#repos[i]!.target.label, why: whyNot(err) });
        return undefined;
      }
    });
    const read = pages.filter((p) => p !== undefined);
    if (!read.length && errors.length) throw worst(errors);
    const at = (p: Pull) => p.mergedAt ?? p.openedAt;
    // Open ones first, so a limit never hides one behind something already merged.
    const items = read.flatMap((p) => p.items).sort((a, b) => Number(a.status === 'merged') - Number(b.status === 'merged') || at(b).localeCompare(at(a)));
    return {
      items: items.slice(0, MAX_PULLS),
      unread: unread.sort((a, b) => a.name.localeCompare(b.name)),
      more: items.length > MAX_PULLS || read.some((p) => p.more),
    };
  }

  async #repository(i: number, since: Date, signal: AbortSignal): Promise<{ items: Pull[]; more: boolean }> {
    const { target } = this.#repos[i]!;
    const ask = async (criteria: string) => {
      const answer = await this.#git(i, `pullrequests?${criteria}&$top=${MAX_PULLS_EACH + 1}`, signal);
      const all = list(answer.value);
      return { items: all.slice(0, MAX_PULLS_EACH).map((raw) => toPull(raw, i, target.label)).filter((p) => p !== undefined), more: all.length > MAX_PULLS_EACH };
    };
    const [open, merged] = await Promise.all([
      ask('searchCriteria.status=active'),
      ask(`searchCriteria.status=completed&searchCriteria.queryTimeRangeType=closed&searchCriteria.minTime=${encodeURIComponent(since.toISOString())}`),
    ]);
    const recent = merged.items.filter((p) => p.mergedAt !== null && p.mergedAt >= since.toISOString());
    // Older than the days asked for means that Azure DevOps had no more recent ones to give.
    return { items: [...open.items, ...recent], more: open.more || (merged.more && recent.length === merged.items.length) };
  }

  /** A call about one repository, by its id: some of them do not take a name. */
  async #git(i: number, route: string, signal: AbortSignal): Promise<Record<string, unknown>> {
    const repo = this.#repos[i]!;
    const { client, target } = repo;
    if (!client) throw new ProviderError('signedOut', NOT_CONNECTED);
    repo.id ??= client.call([target.project], `git/repositories/${segment(target.repository)}`, signal).then((found) => {
      const id = str(found.id, 40);
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ProviderError('unexpected', 'Azure DevOps described this repository in a form this does not know.');
      return id;
    });
    let id: string;
    try {
      id = await repo.id;
    } catch (err) {
      delete repo.id;
      throw err;
    }
    return client.call([target.project], `git/repositories/${id}/${route}`, signal);
  }

  #place(key: string): { index: number; number: number } {
    const [, index, number] = KEY.exec(key) ?? [];
    if (index === undefined || !this.#repos[Number(index)]) throw new ProviderError('notFound', 'That pull request is not in the list.');
    return { index: Number(index), number: Number(number) };
  }

  async pull(key: string, signal: AbortSignal): Promise<PullDetail> {
    const { index, number } = this.#place(key);
    const raw = await this.#git(index, `pullrequests/${number}?includeWorkItemRefs=true`, signal);
    const description = typeof raw.description === 'string' ? raw.description : '';
    const ids = list(raw.workItemRefs).map((r) => (isObj(r) ? Number(r.id) : NaN)).filter(isId);
    const [items, checks] = await Promise.all([this.#items(index, [...new Set(ids)].slice(0, MAX_LINKED), signal), this.#checks(index, number, signal)]);
    return {
      reviewers: toReviewers(raw.reviewers).slice(0, MAX_REVIEWERS),
      items,
      checks,
      description: description.replace(/\r\n?/g, '\n').slice(0, MAX_DETAIL_CHARS),
      cut: description.length > MAX_DETAIL_CHARS,
    };
  }

  /** The linked items' titles. A pull request only has their numbers, and they can be in another project. */
  async #items(index: number, ids: number[], signal: AbortSignal): Promise<LinkedItem[]> {
    if (!ids.length) return [];
    const { client } = this.#repos[index]!;
    const found = new Map<number, LinkedItem>();
    try {
      const body = { ids, fields: ['System.Id', 'System.WorkItemType', 'System.Title', 'System.State'], errorPolicy: 'Omit' };
      for (const raw of list((await client!.call([], 'wit/workitemsbatch', signal, body)).value)) {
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

  /** The runs that checked it, which Azure DevOps runs on a branch of their own. `assumption`: it is always this one. */
  async #checks(index: number, number: number, signal: AbortSignal): Promise<CheckRun[] | null> {
    const { client, target, id } = this.#repos[index]!;
    const route = `build/builds?branchName=${encodeURIComponent(`refs/pull/${number}/merge`)}&repositoryId=${await id}&repositoryType=TfsGit&queryOrder=queueTimeDescending&$top=${MAX_CHECKS}`;
    try {
      return list((await client!.call([target.project], route, signal)).value)
        .filter(isObj)
        .filter((b) => isId(b.id))
        .slice(0, MAX_CHECKS)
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

  /** The pull request's own page, for the person's browser. */
  url(key: string): string {
    const { index, number } = this.#place(key);
    return `${repoUrl(this.#repos[index]!.target)}/pullrequest/${number}`;
  }
}
