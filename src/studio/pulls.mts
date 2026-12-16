// Pull requests as the Overview shows them, whoever hosts them, and what is counted from them. Pure.

import { Feed, type Found, type Live, type Ready, type Unread } from './feed.mts';
import type { Outcome } from './pipelines.mts';
import type { Failure } from './provider.mts';

export const MERGED_DAYS = 14;
/** Read from one repository, of each kind. */
export const MAX_PULLS_EACH = 100;
/** Shown in all, newest first. */
export const MAX_PULLS = 200;
export const MAX_REVIEWERS = 50;
export const MAX_LINKED = 50;
export const MAX_CHECKS = 100;

export const HOSTS = ['azure', 'github'] as const;
/** Where a repository lives. */
export type Host = (typeof HOSTS)[number];

export const PULL_STATUSES = ['open', 'merged'] as const;
export const VOTES = ['approved', 'suggestions', 'none', 'waiting', 'rejected', 'declined'] as const;
export type Vote = (typeof VOTES)[number];
/** Where a review stands. `awaiting` while an approval is missing and nobody has asked for changes. */
export const REVIEW_STATES = ['awaiting', 'approved', 'changes', 'rejected'] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];

export interface Reviewer {
  name: string;
  vote: Vote;
  required: boolean;
}

export interface Pull {
  /** Opaque: which of the project's repositories, and the number there. */
  key: string;
  host: Host;
  number: number;
  /** The project file's name for the repository. */
  repository: string;
  title: string;
  status: (typeof PULL_STATUSES)[number];
  draft: boolean;
  conflicts: boolean;
  review: ReviewState;
  author: string | null;
  from: string;
  into: string;
  openedAt: string;
  mergedAt: string | null;
}

export interface LinkedItem {
  id: number;
  /** Empty when this account may not see the item. */
  type: string;
  title: string;
  state: string;
}

/** Something that checked a pull request: a pipeline run on Azure DevOps, a check or status on GitHub. */
export interface CheckRun {
  /** An Azure DevOps run's own, by which the Pipelines card can be found to list it. */
  id: number | null;
  pipeline: string;
  number: string | null;
  outcome: Outcome;
}

export interface PullDetail {
  reviewers: Reviewer[];
  items: LinkedItem[];
  /** Null when this account may not see them. */
  checks: CheckRun[] | null;
  moreChecks: boolean;
  /** As it was written: formatting and pictures are left at the provider. */
  description: string;
  cut: boolean;
}

export interface PullsPage {
  items: Pull[];
  unread: Unread[];
  more: boolean;
}

export interface PullsShown extends PullsPage {
  open: number;
  awaiting: number;
  merged: number;
}

export type PullsState = Live<PullsShown>;
export type PullsReady = Ready<PullsShown>;
export type PullState = { key: string } & Found<PullDetail>;

export interface PullsProvider {
  readonly source: string;
  pulls(signal: AbortSignal): Promise<PullsPage>;
  pull(key: string, signal: AbortSignal): Promise<PullDetail>;
}

export const isAwaiting = (p: Pull) => p.status === 'open' && !p.draft && p.review === 'awaiting';

export function reviewOf(reviewers: readonly Reviewer[]): ReviewState {
  const some = (...votes: Vote[]) => reviewers.some((r) => votes.includes(r.vote));
  if (some('rejected')) return 'rejected';
  if (some('waiting')) return 'changes';
  const missing = reviewers.some((r) => r.required && r.vote !== 'approved' && r.vote !== 'suggestions');
  return some('approved', 'suggestions') && !missing ? 'approved' : 'awaiting';
}

/** Every number counted from the list it describes. */
export function countedPulls(page: PullsPage): PullsShown {
  return {
    ...page,
    open: page.items.filter((p) => p.status === 'open').length,
    awaiting: page.items.filter(isAwaiting).length,
    merged: page.items.filter((p) => p.status === 'merged').length,
  };
}

export class PullsFeed extends Feed<PullsProvider, PullsShown> {
  protected async read(provider: PullsProvider, signal: AbortSignal): Promise<PullsShown> {
    return countedPulls(await provider.pulls(signal));
  }

  /** Only a pull request in the list now can be asked for. */
  async pull(key: string): Promise<PullState | undefined> {
    const found = await this.detail(
      (s) => s.items.some((p) => p.key === key),
      (p, signal) => p.pull(key, signal),
    );
    return found && { key, ...found };
  }

  /** One repository can be closed to someone who may read the others, so the list is read again instead. */
  protected override losesAll(failure: Failure): boolean {
    if (failure === 'denied') void this.refresh();
    return failure === 'signedOut';
  }
}
