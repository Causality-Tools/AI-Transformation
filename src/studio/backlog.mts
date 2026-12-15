// The Backlog card's state, and the feed that keeps it: one reading at a time, the last good one kept and marked out of
// date when a later one fails, and dropped at once when the person signs out or loses access. Pure: the provider and
// the clock are passed in, so it is tested without VS Code or a network.

import {
  CATEGORIES,
  ProviderError,
  endsAccess,
  type BacklogPage,
  type BacklogProvider,
  type Category,
  type Failure,
  type Sprint,
  type WorkItem,
  type WorkItemDetail,
} from './provider.mts';

export const ABSENCES = ['noProject', 'notListed'] as const;

export type BacklogState =
  /** There is no backlog to read: no project file, or one that names none. */
  | { status: 'absent'; why: (typeof ABSENCES)[number] }
  /** `note` is why signing in did not work, if it was tried. */
  | { status: 'signedOut'; source: string; note: string | null }
  | { status: 'reading'; source: string }
  | { status: 'failed'; source: string; failure: Failure; message: string }
  | {
      status: 'ready';
      source: string;
      observedAt: string;
      refreshing: boolean;
      /** Why the last reading failed, when what is shown is older than that. */
      outOfDate: string | null;
      sprint: Sprint | null;
      /** Everything but removed items, and how many of those are done. */
      inScope: number;
      done: number;
      byCategory: { category: Category; count: number }[];
      items: WorkItem[];
      more: boolean;
    };

/** One work item's details, or why they could not be read. */
export type ItemState = { id: number; detail: WorkItemDetail; problem: null } | { id: number; detail: null; problem: string };

type Ready = Extract<BacklogState, { status: 'ready' }>;

/** Every number counted from the list it describes. */
export function counted(page: BacklogPage): Pick<Ready, 'sprint' | 'inScope' | 'done' | 'byCategory' | 'items' | 'more'> {
  const items = page.items.filter((w) => w.category !== 'removed');
  return {
    sprint: page.sprint,
    items,
    more: page.more,
    inScope: items.length,
    done: items.filter((w) => w.category === 'completed').length,
    byCategory: CATEGORIES.map((category) => ({ category, count: items.filter((w) => w.category === category).length })).filter((c) => c.count),
  };
}

function problem(err: unknown): { failure: Failure; message: string } {
  if (err instanceof ProviderError) return { failure: err.failure, message: err.message };
  return { failure: 'unexpected', message: 'Something unexpected went wrong. Details are in the extension log.' };
}

export class BacklogFeed {
  readonly #changed: () => void;
  readonly #now: () => Date;
  #provider: BacklogProvider | undefined;
  #state: BacklogState = { status: 'absent', why: 'noProject' };
  #abort = new AbortController();
  #reading: Promise<void> | undefined;

  constructor(changed: () => void, now: () => Date = () => new Date()) {
    this.#changed = changed;
    this.#now = now;
  }

  get state(): BacklogState {
    return this.#state;
  }

  #set(state: BacklogState): void {
    this.#state = state;
    this.#changed();
  }

  /** Stops anything under way, so a late answer for one project is never shown for another. */
  #restart(provider: BacklogProvider | undefined): void {
    this.#abort.abort();
    this.#abort = new AbortController();
    this.#reading = undefined;
    this.#provider = provider;
  }

  absent(why: (typeof ABSENCES)[number]): void {
    this.#restart(undefined);
    this.#set({ status: 'absent', why });
  }

  /** Not signed in. Anything read before is dropped. */
  signedOut(source: string, note: string | null = null): void {
    this.#restart(undefined);
    this.#set({ status: 'signedOut', source, note });
  }

  /** Another project, or another account: what was read before is dropped, and an answer is on its way. */
  starting(source: string): void {
    this.#restart(undefined);
    this.#set({ status: 'reading', source });
  }

  /** Signed in: reads from this provider from now on. */
  connect(provider: BacklogProvider): Promise<void> {
    this.#restart(provider);
    this.#state = { status: 'reading', source: provider.source };
    return this.refresh();
  }

  /** Reads again. A second call while one is under way waits for it. */
  refresh(): Promise<void> {
    const provider = this.#provider;
    if (!provider) return Promise.resolve();
    this.#reading ??= this.#read(provider, this.#abort.signal);
    return this.#reading;
  }

  /** Reads again only if the last reading is older than this, for a panel that comes back into view. */
  refreshAfter(ms: number): void {
    if (this.#state.status === 'ready' && this.#now().getTime() - Date.parse(this.#state.observedAt) > ms) void this.refresh();
  }

  async #read(provider: BacklogProvider, signal: AbortSignal): Promise<void> {
    const { source } = provider;
    const before = this.#state;
    this.#set(before.status === 'ready' ? { ...before, refreshing: true } : { status: 'reading', source });
    try {
      const page = await provider.backlog(signal);
      if (signal.aborted) return;
      this.#reading = undefined;
      this.#set({ status: 'ready', source, observedAt: this.#now().toISOString(), refreshing: false, outOfDate: null, ...counted(page) });
    } catch (err) {
      if (signal.aborted) return;
      this.#reading = undefined;
      this.#failed(source, err);
    }
  }

  #failed(source: string, err: unknown): void {
    if (!(err instanceof ProviderError)) console.error('[ai-transformation] reading the backlog failed', err);
    const { failure, message } = problem(err);
    const before = this.#state;
    if (failure === 'signedOut') this.signedOut(source, message);
    else if (before.status === 'ready' && !endsAccess(failure)) this.#set({ ...before, refreshing: false, outOfDate: message });
    else this.#set({ status: 'failed', source, failure, message });
  }

  /** One item's details. Only an item in the list now can be asked for. */
  async item(id: number): Promise<ItemState | undefined> {
    const provider = this.#provider;
    const { signal } = this.#abort;
    if (!provider || this.#state.status !== 'ready' || !this.#state.items.some((w) => w.id === id)) return undefined;
    try {
      const detail = await provider.item(id, signal);
      return signal.aborted ? undefined : { id, detail, problem: null };
    } catch (err) {
      if (signal.aborted) return undefined;
      const { failure, message } = problem(err);
      if (endsAccess(failure)) this.#failed(provider.source, err);
      else if (!(err instanceof ProviderError)) console.error('[ai-transformation] reading a work item failed', err);
      return { id, detail: null, problem: message };
    }
  }

  dispose(): void {
    this.#abort.abort();
  }
}
