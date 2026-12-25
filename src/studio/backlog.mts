// The Backlog card's state: what is counted from a reading, and one item's details.

import { Feed, type Live, type Ready } from './feed.mts';
import { CATEGORIES, type BacklogPage, type BacklogProvider, type BuiltMilestone, type Category, type ItemId, type Sprint, type WorkItem, type WorkItemDetail } from './provider.mts';

export interface BacklogShown {
  sprint: Sprint | null;
  /** Everything but removed items, and how many of those are done. */
  inScope: number;
  done: number;
  byCategory: { category: Category; count: number }[];
  items: WorkItem[];
  more: boolean;
  built: BuiltMilestone[];
}

export type BacklogState = Live<BacklogShown>;
export type BacklogReady = Ready<BacklogShown>;

/** One work item's details, or why they could not be read. */
export type ItemState = { id: ItemId; detail: WorkItemDetail; problem: null } | { id: ItemId; detail: null; problem: string };

/** Every number counted from the list it describes. */
export function counted(page: BacklogPage): BacklogShown {
  const items = page.items.filter((w) => w.category !== 'removed');
  return {
    sprint: page.sprint,
    items,
    more: page.more,
    built: page.built ?? [],
    inScope: items.length,
    done: items.filter((w) => w.category === 'completed').length,
    byCategory: CATEGORIES.map((category) => ({ category, count: items.filter((w) => w.category === category).length })).filter((c) => c.count),
  };
}

export class BacklogFeed extends Feed<BacklogProvider, BacklogShown> {
  protected async read(provider: BacklogProvider, signal: AbortSignal): Promise<BacklogShown> {
    return counted(await provider.backlog(signal));
  }

  /** One item's details. Only an item in the list now can be asked for. */
  async item(id: ItemId): Promise<ItemState | undefined> {
    const found = await this.detail(
      (s) => s.items.some((w) => w.id === id),
      (p, signal) => p.item(id, signal),
    );
    return found && { id, ...found };
  }
}
