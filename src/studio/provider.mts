// What a source of live project data promises, whoever provides it. Azure DevOps is the first (azureDevOps.mts); the
// tests use a made-up one. Pure, so it runs in the webview too. Reading only: nothing here can change a work item.

export const CATEGORIES = ['proposed', 'inProgress', 'resolved', 'completed', 'removed', 'unknown'] as const;
/** Where a state stands, whatever the project calls it. `unknown` when the provider does not say. */
export type Category = (typeof CATEGORIES)[number];

export interface WorkItem {
  id: number;
  type: string;
  title: string;
  /** The provider's own word for it, always shown as it is. */
  state: string;
  category: Category;
  assignedTo: string | null;
}

export interface WorkItemDetail extends WorkItem {
  iteration: string;
  area: string;
  tags: string[];
  parent: number | null;
  changedAt: string | null;
  /** Plain text: formatting, links and pictures are left at the provider. */
  description: string;
  criteria: string;
  /** Whether either text was cut to size. */
  cut: boolean;
}

export interface Sprint {
  name: string;
  /** Days, YYYY-MM-DD. */
  start: string | null;
  end: string | null;
}

export interface BacklogPage {
  /** Null when the team has no sprint now; the items are then the open ones, newest change first. */
  sprint: Sprint | null;
  items: WorkItem[];
  /** Whether there are more than could be read. */
  more: boolean;
}

export interface BacklogProvider {
  /** Where the data comes from, in words: "Azure DevOps, Atlas". */
  readonly source: string;
  backlog(signal: AbortSignal): Promise<BacklogPage>;
  item(id: number, signal: AbortSignal): Promise<WorkItemDetail>;
}

export const FAILURES = ['signedOut', 'denied', 'notFound', 'offline', 'busy', 'unexpected'] as const;
export type Failure = (typeof FAILURES)[number];

/** Why a provider could not answer. The message is shown to the person, so it never holds an address or a token. */
export class ProviderError extends Error {
  readonly failure: Failure;

  constructor(failure: Failure, message: string) {
    super(message);
    this.failure = failure;
  }
}

/** Access is gone, so what was read with it must go too. */
export const endsAccess = (failure: Failure) => failure === 'signedOut' || failure === 'denied';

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

export const MAX_ITEMS = 400;
export const MAX_DETAIL_CHARS = 20_000;
