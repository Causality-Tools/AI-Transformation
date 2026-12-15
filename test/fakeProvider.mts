// A made-up source of live data, for the tests: what it answers next is set by hand. Nothing is taken from a real backlog.

import type { BacklogPage, BacklogProvider, WorkItem, WorkItemDetail } from '../src/studio/provider.mts';

const item = (id: number, over: Partial<WorkItem>): WorkItem => ({
  id,
  type: 'User Story',
  title: `Made-up item ${id}`,
  state: 'New',
  category: 'proposed',
  assignedTo: null,
  ...over,
});

export const SPRINT: BacklogPage = {
  sprint: { name: 'Sprint 12', start: '2026-12-07', end: '2026-12-18' },
  items: [
    item(11, { title: 'Add <script> bookings', state: 'Active', category: 'inProgress', assignedTo: 'Developer A' }),
    item(12, { type: 'Task', state: 'Closed', category: 'completed' }),
    item(13, { type: 'Bug', state: 'Blocked by us', category: 'unknown' }),
    item(14, { state: 'Removed', category: 'removed' }),
  ],
  more: false,
};

export class FakeProvider implements BacklogProvider {
  readonly source: string;
  /** What the next readings give: a page, an error, or a promise of one. */
  next: BacklogPage | Error | Promise<BacklogPage>;
  readings = 0;

  constructor(next: FakeProvider['next'] = SPRINT, source = 'Made-up provider') {
    this.next = next;
    this.source = source;
  }

  async backlog(): Promise<BacklogPage> {
    this.readings++;
    if (this.next instanceof Error) throw this.next;
    return this.next;
  }

  async item(id: number): Promise<WorkItemDetail> {
    if (this.next instanceof Error) throw this.next;
    const found = (await this.next).items.find((w) => w.id === id)!;
    return { ...found, iteration: 'Sprint 12', area: 'Atlas', tags: [], parent: null, changedAt: null, description: 'Made up.', criteria: '', cut: false };
  }
}
