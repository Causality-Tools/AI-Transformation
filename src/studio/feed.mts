// One card's live data, whatever it is about: one reading at a time, the last good one kept and marked out of date when
// a later one fails, and dropped at once when the person signs out or loses access. Pure: the provider and the clock
// are passed in, so it is tested without VS Code or a network.

import { ProviderError, endsAccess, type Failure } from './provider.mts';

/** A project file can list this many repositories, and this many pipelines. */
export const MAX_UNREAD = 200;

export const ABSENCES = ['noProject', 'notListed'] as const;
export type Absence = (typeof ABSENCES)[number];

export type Live<Shown extends object> =
  /** There is nothing to read: no project file, or one that names none of this. */
  | { status: 'absent'; why: Absence }
  /** `note` is why signing in did not work, if it was tried. */
  | { status: 'signedOut'; source: string; note: string | null }
  | { status: 'reading'; source: string }
  | { status: 'failed'; source: string; failure: Failure; message: string }
  | Ready<Shown>;

export type Ready<Shown extends object> = {
  status: 'ready';
  source: string;
  observedAt: string;
  refreshing: boolean;
  /** Why the last reading failed, when what is shown is older than that. */
  outOfDate: string | null;
} & Shown;

export function problem(err: unknown): { failure: Failure; message: string } {
  if (err instanceof ProviderError) return { failure: err.failure, message: err.message };
  return { failure: 'unexpected', message: 'Something unexpected went wrong. Details are in the extension log.' };
}

/** A repository, project or pipeline that could not be read, and why. */
export interface Unread {
  name: string;
  why: string;
}

/** What is behind one row, or why it could not be read. */
export type Found<Detail> = { detail: Detail; problem: null } | { detail: null; problem: string };

export abstract class Feed<Provider extends { readonly source: string }, Shown extends object> {
  readonly #changed: () => void;
  readonly #now: () => Date;
  #provider: Provider | undefined;
  #state: Live<Shown> = { status: 'absent', why: 'noProject' };
  #abort = new AbortController();
  #reading: Promise<void> | undefined;

  constructor(changed: () => void, now: () => Date = () => new Date()) {
    this.#changed = changed;
    this.#now = now;
  }

  /** One reading, as the card shows it. */
  protected abstract read(provider: Provider, signal: AbortSignal): Promise<Shown>;

  get state(): Live<Shown> {
    return this.#state;
  }

  #set(state: Live<Shown>): void {
    this.#state = state;
    this.#changed();
  }

  /** Stops anything under way, so a late answer for one project is never shown for another. */
  #restart(provider: Provider | undefined): void {
    this.#abort.abort();
    this.#abort = new AbortController();
    this.#reading = undefined;
    this.#provider = provider;
  }

  absent(why: Absence): void {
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
  connect(provider: Provider): Promise<void> {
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

  async #read(provider: Provider, signal: AbortSignal): Promise<void> {
    const { source } = provider;
    const before = this.#state;
    this.#set(before.status === 'ready' ? { ...before, refreshing: true } : { status: 'reading', source });
    try {
      const shown = await this.read(provider, signal);
      if (signal.aborted) return;
      this.#reading = undefined;
      this.#set({ status: 'ready', source, observedAt: this.#now().toISOString(), refreshing: false, outOfDate: null, ...shown });
    } catch (err) {
      if (signal.aborted) return;
      this.#reading = undefined;
      this.#failed(source, err);
    }
  }

  #failed(source: string, err: unknown): void {
    if (!(err instanceof ProviderError)) console.error('[ai-transformation] reading live data failed', err);
    const { failure, message } = problem(err);
    const before = this.#state;
    if (failure === 'signedOut') this.signedOut(source, message);
    else if (before.status === 'ready' && !endsAccess(failure)) this.#set({ ...before, refreshing: false, outOfDate: message });
    else this.#set({ status: 'failed', source, failure, message });
  }

  /** What is behind one row. `listed` says whether the list now has it: nothing else can be asked for. */
  protected async detail<Detail>(
    listed: (state: Ready<Shown>) => boolean,
    ask: (provider: Provider, signal: AbortSignal) => Promise<Detail>,
  ): Promise<Found<Detail> | undefined> {
    const provider = this.#provider;
    const { signal } = this.#abort;
    if (!provider || this.#state.status !== 'ready' || !listed(this.#state)) return undefined;
    try {
      const detail = await ask(provider, signal);
      return signal.aborted ? undefined : { detail, problem: null };
    } catch (err) {
      if (signal.aborted) return undefined;
      const { failure, message } = problem(err);
      if (this.losesAll(failure)) this.#failed(provider.source, err);
      else if (!(err instanceof ProviderError)) console.error('[ai-transformation] reading details failed', err);
      return { detail: null, problem: message };
    }
  }

  /** Whether being refused one row means that the whole list must go. */
  protected losesAll(failure: Failure): boolean {
    return endsAccess(failure);
  }

  dispose(): void {
    this.#abort.abort();
  }
}
