import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BacklogFeed, counted, type BacklogState } from '../src/studio/backlog.mts';
import { overviewState } from '../src/studio/overview.mts';
import { PROTOCOL_VERSION, parseToExtension, parseToWebview } from '../src/studio/protocol.mts';
import { MAX_DETAIL_CHARS, MAX_ITEMS, ProviderError, type BacklogPage } from '../src/studio/provider.mts';
import { FakeProvider, SPRINT } from './fakeProvider.mts';

const NOW = new Date('2026-12-15T12:00:00Z');
function feed() {
  const seen: BacklogState[] = [];
  let now = NOW;
  const f: BacklogFeed = new BacklogFeed(() => seen.push(f.state), () => now);
  return { f, seen, later: (minutes: number) => (now = new Date(now.getTime() + minutes * 60_000)) };
}
const ready = (s: BacklogState) => {
  assert.equal(s.status, 'ready');
  return s as Extract<BacklogState, { status: 'ready' }>;
};

test('backlog: every number is counted from the list shown, with removed items left out', () => {
  const c = counted(SPRINT);
  assert.deepEqual([c.inScope, c.done, c.items.map((w) => w.id)], [3, 1, [11, 12, 13]]);
  assert.equal(c.byCategory.reduce((n, x) => n + x.count, 0), c.inScope);
  assert.deepEqual(counted({ sprint: null, items: [], more: false }).byCategory, []);
});

test('backlog: a reading carries its source and time; a failed refresh keeps it and says it is out of date', async () => {
  const { f, seen, later } = feed();
  const provider = new FakeProvider();
  await f.connect(provider);
  assert.deepEqual(seen.map((s) => s.status), ['reading', 'ready']);
  assert.equal(ready(f.state).observedAt, NOW.toISOString());
  later(10);
  for (const failure of ['offline', 'busy', 'unexpected'] as const) {
    provider.next = new ProviderError(failure, `made-up ${failure}`);
    await f.refresh();
    const s = ready(f.state);
    assert.deepEqual([s.outOfDate, s.observedAt, s.items.length, s.refreshing], [`made-up ${failure}`, NOW.toISOString(), 3, false]);
  }
  provider.next = SPRINT;
  await f.refresh();
  assert.deepEqual([ready(f.state).outOfDate, ready(f.state).observedAt], [null, '2026-12-15T12:10:00.000Z']);
});

test('backlog: losing access drops everything that was read', async () => {
  for (const failure of ['signedOut', 'denied'] as const) {
    const { f } = feed();
    const provider = new FakeProvider();
    await f.connect(provider);
    provider.next = new ProviderError(failure, 'made-up reason');
    await f.refresh();
    assert.equal(f.state.status, failure === 'denied' ? 'failed' : 'signedOut');
    assert.ok(!JSON.stringify(f.state).includes('bookings'));
    // The same when it shows while opening an item.
    provider.next = SPRINT;
    await f.connect(provider);
    provider.next = new ProviderError(failure, 'made-up reason');
    assert.equal((await f.item(11))?.problem, 'made-up reason');
    assert.notEqual(f.state.status, 'ready');
  }
});

test('backlog: another project or account starts from nothing, even when its first reading fails', async () => {
  const { f, seen } = feed();
  await f.connect(new FakeProvider());
  ready(f.state);
  seen.length = 0;
  f.starting('Second project');
  await f.connect(new FakeProvider(new ProviderError('offline', 'made-up offline'), 'Second project'));
  assert.equal(f.state.status, 'failed');
  assert.ok(seen.length && !JSON.stringify(seen).includes('bookings') && seen.every((s) => s.status !== 'ready'));
});

test('backlog: readings do not overlap, and a late answer for one project is never shown for another', async () => {
  const { f } = feed();
  let answer!: (page: BacklogPage) => void;
  const slow = new FakeProvider(new Promise((r) => (answer = r)), 'First project');
  const first = f.connect(slow);
  void f.refresh();
  assert.equal(slow.readings, 1);
  await f.connect(new FakeProvider({ ...SPRINT, items: [] }, 'Second project'));
  answer(SPRINT);
  await first;
  const s = ready(f.state);
  assert.deepEqual([s.source, s.items], ['Second project', []]);
});

test('backlog: coming back into view reads again only when the last reading is old', async () => {
  const { f, later } = feed();
  const provider = new FakeProvider();
  f.refreshAfter(0);
  await f.connect(provider);
  f.refreshAfter(5 * 60_000);
  assert.equal(provider.readings, 1);
  later(6);
  f.refreshAfter(5 * 60_000);
  assert.equal(provider.readings, 2);
});

test('backlog: an unplanned error is not quoted, and only a listed item can be opened', async () => {
  const { f } = feed();
  const provider = new FakeProvider(new Error('token made-up-secret'));
  const log = console.error;
  console.error = () => {};
  try {
    await f.connect(provider);
  } finally {
    console.error = log;
  }
  assert.equal(f.state.status, 'failed');
  assert.ok(!JSON.stringify(f.state).includes('made-up-secret'));
  provider.next = SPRINT;
  await f.refresh();
  assert.equal((await f.item(11))?.detail?.title, 'Add <script> bookings');
  for (const id of [14, 999]) assert.equal(await f.item(id), undefined, String(id));
});

test('protocol: the Overview takes each backlog state and item the extension builds, and nothing that strays', async () => {
  const v = PROTOCOL_VERSION;
  const state = (backlog: unknown) => ({
    v,
    requestId: 's',
    type: 'overview.state',
    payload: { ...overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark' }), backlog },
  });
  const { f, seen } = feed();
  f.absent('notListed');
  f.signedOut('made up', 'why');
  const provider = new FakeProvider();
  await f.connect(provider);
  provider.next = new ProviderError('offline', 'made up');
  await f.refresh();
  provider.next = new ProviderError('denied', 'made up');
  await f.refresh();
  assert.deepEqual([...new Set(seen.map((s) => s.status))].sort(), ['absent', 'failed', 'reading', 'ready', 'signedOut']);
  for (const s of seen) assert.ok(parseToWebview(state(s)), s.status);

  const good = ready(seen.find((s) => s.status === 'ready')!);
  const full = { ...good, items: Array.from({ length: MAX_ITEMS }, (_, i) => ({ ...good.items[0]!, id: i + 1, title: 'é'.repeat(255) })) };
  assert.ok(parseToWebview(state(full)), 'a full sprint is too big to send');
  const item = good.items[0]!;
  for (const bad of [
    { ...good, token: 'x' },
    { ...good, items: [{ ...item, url: 'https://example.com' }] },
    { ...good, items: [{ ...item, id: '11' }] },
    { ...good, items: [{ ...item, category: 'done' }] },
    { ...good, items: [...full.items, item] },
    { ...good, sprint: { name: 'x', start: 'soon', end: null } },
    { status: 'signedOut', source: 'x' },
    { status: 'open' },
    null,
  ]) {
    assert.equal(parseToWebview(state(bad)), undefined, JSON.stringify(bad)?.slice(0, 60));
  }

  const detail = await new FakeProvider().item(11);
  const message = (payload: unknown) => ({ v, requestId: 's', type: 'item.state', payload });
  assert.ok(parseToWebview(message({ id: 11, detail, problem: null })));
  assert.ok(parseToWebview(message({ id: 11, detail: null, problem: 'made up' })));
  assert.equal(parseToWebview(message({ id: 11, detail: null, problem: null })), undefined);
  assert.equal(parseToWebview(message({ id: 11, detail: { ...detail, description: 'x'.repeat(MAX_DETAIL_CHARS + 1) }, problem: null })), undefined);

  const ask = (type: string, payload?: unknown) => parseToExtension({ v, requestId: 'r', type, ...(payload ? { payload } : {}) });
  for (const type of ['azure.connect', 'azure.otherAccount', 'azure.disconnect', 'github.connect', 'github.otherAccount', 'github.disconnect', 'backlog.refresh', 'pulls.refresh']) {
    assert.ok(ask(type), type);
    assert.equal(ask(type, { organization: 'other-org' }), undefined, type);
  }
  for (const type of ['backlog.item', 'backlog.browse']) {
    assert.ok(ask(type, { id: 11 }), type);
    for (const payload of [{}, { id: '11' }, { id: 0 }, { id: 1.5 }, { id: 11, url: 'https://example.com' }]) assert.equal(ask(type, payload), undefined);
  }
});
