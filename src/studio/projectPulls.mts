// A project's pull requests, repository by repository, wherever each one lives. One that cannot be read is named, and
// does not hide the rest.

import type { Unread } from './feed.mts';
import { eachOf } from './http.mts';
import { ProviderError, whyNot, worst } from './provider.mts';
import { MAX_PULLS, MERGED_DAYS, type Host, type Pull, type PullDetail, type PullsPage, type PullsProvider } from './pulls.mts';

const DAY_MS = 86_400_000;
const KEY = /^p(\d{1,3})-(\d{1,10})$/;

/** A pull request as its host gives it, before it has a place in the project. */
export type FoundPull = Omit<Pull, 'key' | 'repository' | 'host'>;

/** One repository's pull requests, whoever hosts them. */
export interface PullRepository {
  readonly host: Host;
  /** The project file's name for it. */
  readonly label: string;
  /** The open ones, and those merged since then. */
  pulls(since: Date, signal: AbortSignal): Promise<{ items: FoundPull[]; more: boolean }>;
  pull(number: number, signal: AbortSignal): Promise<PullDetail>;
  /** A pull request's own page, for the person's browser. */
  url(number: number): string;
}

export class ProjectPulls implements PullsProvider {
  readonly source: string;
  readonly #repositories: readonly (PullRepository | undefined)[];
  readonly #now: () => Date;

  /** A repository whose host is not connected is left as a gap, so that the others keep their places. */
  constructor(source: string, repositories: readonly (PullRepository | undefined)[], now: () => Date = () => new Date()) {
    this.source = source;
    this.#repositories = repositories;
    this.#now = now;
  }

  async pulls(signal: AbortSignal): Promise<PullsPage> {
    const since = new Date(this.#now().getTime() - MERGED_DAYS * DAY_MS);
    const unread: Unread[] = [];
    const errors: unknown[] = [];
    const pages = await eachOf(this.#repositories, async (repository, i) => {
      if (!repository) return undefined;
      const { host, label } = repository;
      try {
        const { items, more } = await repository.pulls(since, signal);
        return { items: items.map((p): Pull => ({ key: `p${i}-${p.number}`, host, repository: label, ...p })), more };
      } catch (err) {
        errors.push(err);
        unread.push({ name: label, why: whyNot(err) });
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

  #place(key: string): { repository: PullRepository; number: number } {
    const [, index, number] = KEY.exec(key) ?? [];
    const repository = index === undefined ? undefined : this.#repositories[Number(index)];
    if (!repository) throw new ProviderError('notFound', 'That pull request is not in the list.');
    return { repository, number: Number(number) };
  }

  async pull(key: string, signal: AbortSignal): Promise<PullDetail> {
    const { repository, number } = this.#place(key);
    return repository.pull(number, signal);
  }

  url(key: string): string {
    const { repository, number } = this.#place(key);
    return repository.url(number);
  }
}
