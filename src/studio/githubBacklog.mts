// Reads a backlog from GitHub: one repository's issues, with the open milestone due next standing in for the sprint.
// The client it is given can only read. Only what GitHub itself says is shown: an open issue is open, nothing more.

import { GitHubClient } from './githubClient.mts';
import type { GitHubTarget } from './githubPulls.mts';
import { dayNow, dayOf, isId, isObj, list, momentOf, str, type Access, type Obj } from './http.mts';
import { MAX_DETAIL_CHARS, ProviderError, type BacklogPage, type BacklogProvider, type Category, type WorkItem, type WorkItemDetail } from './provider.mts';

/** Where the data comes from, in words. */
export const sourceOfIssues = (target: GitHubTarget) => `GitHub, ${target.owner}/${target.name}`;

/** An issue's page, for the person's own browser. */
export const issueUrl = (target: GitHubTarget, number: number) => `https://github.com/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.name)}/issues/${number}`;

const nodes = (x: unknown): Obj[] => (isObj(x) ? list(x.nodes).filter(isObj) : []);
const hasMore = (x: unknown) => isObj(x) && isObj(x.pageInfo) && x.pageInfo.hasNextPage === true;

/** GitHub's own words for how an issue was closed. */
const CLOSED: Record<string, string> = { COMPLETED: 'Closed as completed', NOT_PLANNED: 'Closed as not planned', DUPLICATE: 'Closed as a duplicate' };

function toIssue(raw: Obj): WorkItem | undefined {
  if (!isId(raw.number)) return undefined;
  const reason = str(raw.stateReason);
  const [category, state]: [Category, string] =
    raw.state === 'OPEN'
      ? ['proposed', 'Open']
      : raw.state === 'CLOSED'
        ? // Closed as not planned, or as one already raised, is not done.
          [reason === 'NOT_PLANNED' || reason === 'DUPLICATE' ? 'removed' : 'completed', CLOSED[reason] ?? 'Closed']
        : ['unknown', str(raw.state, 100) || 'Unknown'];
  const people = nodes(raw.assignees)
    .map((a) => str(a.login, 200))
    .filter(Boolean);
  return { id: raw.number, type: 'Issue', title: str(raw.title) || 'Untitled', state, category, assignedTo: people.join(', ') || null };
}

const issuesIn = (connection: unknown) => nodes(connection).flatMap((raw) => toIssue(raw) ?? []);

export class GitHubBacklog implements BacklogProvider {
  readonly source: string;
  readonly #target: GitHubTarget;
  readonly #client: GitHubClient;
  readonly #now: () => Date;

  constructor(target: GitHubTarget, access: Access, now: () => Date = () => new Date()) {
    this.source = sourceOfIssues(target);
    this.#target = target;
    this.#client = new GitHubClient(access);
    this.#now = now;
  }

  async backlog(signal: AbortSignal): Promise<BacklogPage> {
    const { owner, name } = this.#target;
    const repository = await this.#client.ask('issues', { owner, name }, signal);
    if (repository.hasIssuesEnabled === false) throw new ProviderError('notFound', 'Issues are switched off for this repository on GitHub.');
    // The open milestone due next, on or after today. One with no date, or one whose day has passed, is not it.
    const today = dayNow(this.#now());
    const next = nodes(repository.milestones)
      .map((m) => ({ number: m.number, title: str(m.title), end: dayOf(m.dueOn) }))
      .filter((m): m is { number: number; title: string; end: string } => isId(m.number) && m.end !== null && m.end >= today)
      .sort((a, b) => a.end.localeCompare(b.end))[0];
    if (!next) {
      const open = issuesIn(repository.issues).filter((w) => w.category === 'proposed');
      return { sprint: null, items: open, more: hasMore(repository.issues) };
    }
    const answer = await this.#client.ask('milestone', { owner, name, number: next.number }, signal);
    if (!isObj(answer.milestone)) throw new ProviderError('unexpected', 'The milestone changed on GitHub while it was being read. Try again.');
    const { issues } = answer.milestone;
    return { sprint: { name: next.title || 'Next milestone', start: null, end: next.end }, items: issuesIn(issues), more: hasMore(issues) };
  }

  async item(id: number, signal: AbortSignal): Promise<WorkItemDetail> {
    const { owner, name } = this.#target;
    const { issue: raw } = await this.#client.ask('issue', { owner, name, number: id }, signal);
    const item = isObj(raw) ? toIssue(raw) : undefined;
    if (!isObj(raw) || !item) throw new ProviderError('notFound', 'GitHub has no such issue, or this account cannot see it.');
    const body = typeof raw.body === 'string' ? raw.body.replace(/\r\n?/g, '\n') : '';
    return {
      ...item,
      iteration: isObj(raw.milestone) ? str(raw.milestone.title, 1000) : '',
      area: '',
      tags: nodes(raw.labels)
        .map((l) => str(l.name, 200))
        .filter(Boolean)
        .slice(0, 100),
      parent: null,
      changedAt: momentOf(raw.updatedAt),
      description: body.slice(0, MAX_DETAIL_CHARS),
      criteria: '',
      cut: body.length > MAX_DETAIL_CHARS,
    };
  }
}
