// Reads one repository's pull requests from GitHub. The client it is given can only read.

import { GitHubClient } from './githubClient.mts';
import { isId, isObj, list, momentOf, str, type Access, type Obj } from './http.mts';
import type { Outcome } from './pipelines.mts';
import type { ProjectFile } from './projectFile.mts';
import type { FoundPull, PullRepository } from './projectPulls.mts';
import { MAX_DETAIL_CHARS, ProviderError } from './provider.mts';
import { MAX_REVIEWERS, type CheckRun, type LinkedItem, type PullDetail, type Reviewer, type ReviewState, type Vote } from './pulls.mts';

export interface GitHubTarget {
  /** The project file's name for it. */
  label: string;
  owner: string;
  name: string;
}

/** The project's repositories on GitHub, by their addresses. */
export function githubTargets(project: ProjectFile): GitHubTarget[] {
  return project.repositories.flatMap((r): GitHubTarget[] => {
    const [, owner, name] = /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/.exec(r.remote) ?? [];
    return owner && name ? [{ label: r.id, owner, name }] : [];
  });
}

const nodes = (x: unknown): Obj[] => (isObj(x) ? list(x.nodes).filter(isObj) : []);
const hasMore = (x: unknown) => isObj(x) && isObj(x.pageInfo) && x.pageInfo.hasNextPage === true;
/** GitHub gives no account for someone who has left. */
const login = (x: unknown) => (isObj(x) ? str(x.login, 200) : '') || null;

const DECISION: Record<string, ReviewState> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes', REVIEW_REQUIRED: 'awaiting' };

/** GitHub decides where the branch's rules ask for a review. Elsewhere one approval from anyone counts, as it does for
 *  Azure DevOps. */
function reviewOf(raw: Obj): ReviewState {
  const decided = DECISION[str(raw.reviewDecision)];
  if (decided) return decided;
  const states = nodes(raw.latestOpinionatedReviews).map((r) => r.state);
  return states.includes('CHANGES_REQUESTED') ? 'changes' : states.includes('APPROVED') ? 'approved' : 'awaiting';
}

function toPull(raw: Obj, status: FoundPull['status']): FoundPull | undefined {
  const openedAt = momentOf(raw.createdAt);
  const mergedAt = status === 'merged' ? momentOf(raw.mergedAt) : null;
  if (!isId(raw.number) || !openedAt || (status === 'merged' && !mergedAt)) return undefined;
  return {
    number: raw.number,
    title: str(raw.title) || 'Untitled',
    status,
    draft: raw.isDraft === true,
    conflicts: raw.mergeable === 'CONFLICTING',
    // Nothing is awaited once it is merged.
    review: status === 'merged' ? 'approved' : reviewOf(raw),
    author: login(raw.author),
    from: str(raw.headRefName, 300) || 'unknown',
    into: str(raw.baseRefName, 300) || 'unknown',
    openedAt,
    mergedAt,
  };
}

const VOTE: Record<string, Vote> = { APPROVED: 'approved', CHANGES_REQUESTED: 'waiting' };

/** Who has been asked, then who has reviewed. Someone asked again has not answered yet, whatever they said before.
 *  GitHub does not say whether one of them is required. */
function toReviewers(raw: Obj): Reviewer[] {
  const found = new Map<string, Vote>();
  for (const r of nodes(raw.reviewRequests)) {
    const who = r.requestedReviewer;
    // A team's name needs a wider sign-in than is asked for.
    found.set(login(who) ?? (isObj(who) && /Team$/.test(str(who.__typename)) ? 'A team' : 'Someone'), 'none');
  }
  for (const r of nodes(raw.latestOpinionatedReviews)) {
    const name = login(r.author) ?? 'Someone';
    if (!found.has(name)) found.set(name, VOTE[str(r.state)] ?? 'none');
  }
  return [...found].slice(0, MAX_REVIEWERS).map(([name, vote]) => ({ name, vote, required: false }));
}

const CONCLUSION: Record<string, Outcome> = {
  SUCCESS: 'succeeded',
  FAILURE: 'failed',
  TIMED_OUT: 'failed',
  STARTUP_FAILURE: 'failed',
  CANCELLED: 'canceled',
  SKIPPED: 'skipped',
  // It ran, and passes no judgement.
  NEUTRAL: 'skipped',
  ACTION_REQUIRED: 'waiting',
};
const STATUS: Record<string, Outcome> = { SUCCESS: 'succeeded', FAILURE: 'failed', ERROR: 'failed', PENDING: 'waiting', EXPECTED: 'waiting' };

function toCheck(raw: Obj): CheckRun {
  if (raw.__typename !== 'CheckRun') return { id: null, pipeline: str(raw.context) || 'A check', number: null, outcome: STATUS[str(raw.state)] ?? 'unknown' };
  const outcome = raw.status === 'COMPLETED' ? (CONCLUSION[str(raw.conclusion)] ?? 'unknown') : raw.status === 'IN_PROGRESS' ? 'running' : 'waiting';
  return { id: null, pipeline: str(raw.name) || 'A check', number: null, outcome };
}

export class GitHubPulls implements PullRepository {
  readonly host = 'github';
  readonly label: string;
  readonly #target: GitHubTarget;
  readonly #client: GitHubClient;

  constructor(target: GitHubTarget, access: Access) {
    this.label = target.label;
    this.#target = target;
    this.#client = new GitHubClient(access);
  }

  async pulls(since: Date, signal: AbortSignal): Promise<{ items: FoundPull[]; more: boolean }> {
    const { owner, name } = this.#target;
    const { open, merged } = await this.#client.ask('pulls', { owner, name }, signal);
    const from = since.toISOString();
    const recent = nodes(merged).map((raw) => toPull(raw, 'merged')).filter((p) => p !== undefined && p.mergedAt! >= from) as FoundPull[];
    // Last changed first, and merging is a change: once one is older than that, so is the rest.
    const last = momentOf(nodes(merged).at(-1)?.updatedAt);
    return {
      items: [...nodes(open).map((raw) => toPull(raw, 'open')).filter((p) => p !== undefined), ...recent],
      more: hasMore(open) || (hasMore(merged) && last !== null && last >= from),
    };
  }

  async pull(number: number, signal: AbortSignal): Promise<PullDetail> {
    const { owner, name } = this.#target;
    const repository = await this.#client.ask('pull', { owner, name, number }, signal);
    const raw = repository.pullRequest;
    if (!isObj(raw)) throw new ProviderError('notFound', 'GitHub has no such pull request, or this account cannot see it.');
    const issues = nodes(raw.closingIssuesReferences).flatMap((i): LinkedItem[] => {
      if (!isId(i.number)) return [];
      const where = isObj(i.repository) ? str(i.repository.nameWithOwner) : '';
      return [{ id: i.number, type: where && where !== repository.nameWithOwner ? `${where} issue` : 'Issue', title: str(i.title) || 'Untitled', state: i.state === 'CLOSED' ? 'Closed' : 'Open' }];
    });
    const contexts = isObj(raw.statusCheckRollup) ? raw.statusCheckRollup.contexts : undefined;
    const checks = nodes(contexts).map(toCheck);
    const body = typeof raw.body === 'string' ? raw.body : '';
    return {
      reviewers: toReviewers(raw),
      items: issues,
      // What failed first, as there can be many.
      checks: [...checks.filter((c) => c.outcome === 'failed'), ...checks.filter((c) => c.outcome !== 'failed')],
      moreChecks: hasMore(contexts),
      description: body.replace(/\r\n?/g, '\n').slice(0, MAX_DETAIL_CHARS),
      cut: body.length > MAX_DETAIL_CHARS,
    };
  }

  url(number: number): string {
    const { owner, name } = this.#target;
    return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/pull/${number}`;
  }
}
