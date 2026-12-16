// Pipelines and their runs as the Overview shows them, whoever hosts them, and what is counted from them. Pure.

import { Feed, type Found, type Live, type Ready, type Unread } from './feed.mts';
import type { Failure } from './provider.mts';

export const MAX_PIPELINES = 50;
/** The latest runs of each pipeline. */
export const MAX_RUNS = 10;
export const MAX_STAGES = 100;

export const OUTCOMES = ['waiting', 'running', 'succeeded', 'partiallySucceeded', 'failed', 'canceled', 'skipped', 'unknown'] as const;
/** How a run, or a part of one, went or is going. `unknown` when the provider's word for it is not one of these. */
export type Outcome = (typeof OUTCOMES)[number];
const FINISHED: readonly Outcome[] = ['succeeded', 'partiallySucceeded', 'failed', 'canceled'];

export const REASONS = ['manual', 'push', 'schedule', 'pullRequest', 'pipeline', 'other'] as const;
export type Reason = (typeof REASONS)[number];

export interface Run {
  /** Opaque: which of the project's places, and the run there. */
  key: string;
  id: number;
  /** The provider's own name for it, such as 20261216.3. */
  number: string;
  outcome: Outcome;
  branch: string;
  /** The pull request it checked. */
  pull: number | null;
  commit: string | null;
  reason: Reason;
  by: string | null;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface Pipeline {
  key: string;
  name: string;
  /** The project file's name for the repository it builds, when that is one of the project's. */
  repository: string | null;
  lastSucceededAt: string | null;
  /** Newest first. */
  runs: Run[];
}

export interface Step {
  name: string;
  outcome: Outcome;
}

/** Where a pipeline is described: in a file, or on the provider's website. `here` when the file is in a clone on this
 *  computer. */
export type Definition = { kind: 'file'; path: string; repository: string | null; here: boolean } | { kind: 'website' } | { kind: 'unknown' };

export interface RunDetail {
  /** A pipeline without stages of its own has its jobs listed instead. */
  parts: 'stages' | 'jobs';
  steps: Step[];
  definition: Definition;
}

export interface PipelinesPage {
  items: Pipeline[];
  unread: Unread[];
  more: boolean;
}

export interface PipelinesShown extends PipelinesPage {
  /** Pipelines whose latest finished run failed. */
  failing: number;
  /** Whether the project file names the pipelines, or they were found by the repositories they build. */
  listed: boolean;
}

export type PipelinesState = Live<PipelinesShown>;
export type PipelinesReady = Ready<PipelinesShown>;
export type RunState = { key: string } & Found<RunDetail>;

export interface PipelinesProvider {
  readonly source: string;
  readonly listed: boolean;
  pipelines(signal: AbortSignal): Promise<PipelinesPage>;
  run(key: string, signal: AbortSignal): Promise<RunDetail>;
}

/** The latest run that has ended, which a newer one still going can hide. */
export const lastFinished = (p: Pipeline) => p.runs.find((r) => FINISHED.includes(r.outcome));
export const isFailing = (p: Pipeline) => lastFinished(p)?.outcome === 'failed';

/** Every number counted from the list it describes, with what failed first. */
export function countedPipelines(page: PipelinesPage, listed: boolean): PipelinesShown {
  const items = [...page.items].sort((a, b) => Number(isFailing(b)) - Number(isFailing(a)) || a.name.localeCompare(b.name));
  return { ...page, items, failing: items.filter(isFailing).length, listed };
}

export class PipelinesFeed extends Feed<PipelinesProvider, PipelinesShown> {
  protected async read(provider: PipelinesProvider, signal: AbortSignal): Promise<PipelinesShown> {
    return countedPipelines(await provider.pipelines(signal), provider.listed);
  }

  /** Only a run in the list now can be asked for. */
  async run(key: string): Promise<RunState | undefined> {
    const found = await this.detail(
      (s) => s.items.some((p) => p.runs.some((r) => r.key === key)),
      (p, signal) => p.run(key, signal),
    );
    return found && { key, ...found };
  }

  /** One project can be closed to someone who may read the others, so the list is read again instead. */
  protected override losesAll(failure: Failure): boolean {
    if (failure === 'denied') void this.refresh();
    return failure === 'signedOut';
  }
}
