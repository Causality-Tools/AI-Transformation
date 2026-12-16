import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AzurePulls, azureTargets, sourceOfProjects } from '../src/studio/azurePulls.mts';
import { counted } from '../src/studio/backlog.mts';
import type { Access } from '../src/studio/http.mts';
import { overviewState } from '../src/studio/overview.mts';
import type { ProjectFile } from '../src/studio/projectFile.mts';
import { ProjectPulls } from '../src/studio/projectPulls.mts';
import { PROTOCOL_VERSION, parseToExtension, parseToWebview } from '../src/studio/protocol.mts';
import { MAX_ITEMS, ProviderError } from '../src/studio/provider.mts';
import { MAX_PULLS, MAX_PULLS_EACH, PullsFeed, countedPulls, reviewOf, type PullsState, type Vote } from '../src/studio/pulls.mts';
import { PULLS, fakeAzure, repoId } from './fakeAzure.mts';
import { SPRINT } from './fakeProvider.mts';

const NOW = new Date('2026-12-16T12:00:00Z');
const TOKEN = 'made-up-token-0000';
const target = (label: string, repository: string, organization = 'example-org') => ({ label, organization, project: 'Two Words', repository });
const PLAN = [target('web', 'frontend'), target('api', 'Back End')];

function reader(answer?: Parameters<typeof fakeAzure>[0], plan = PLAN, connected: (org: string) => boolean = () => true) {
  const { fetch, calls } = fakeAzure(answer);
  const refused: string[] = [];
  const access = (org: string): Access | undefined => (connected(org) ? { token: async () => TOKEN, fetch, refused: (m) => refused.push(m), sleep: async () => {} } : undefined);
  const repositories = plan.map((t) => new AzurePulls(t, access(t.organization)));
  return { provider: new ProjectPulls(sourceOfProjects(plan), repositories, () => NOW), calls, refused };
}
const signal = () => new AbortController().signal;

test('pulls: a project’s repositories on Azure DevOps come from their addresses', () => {
  const checkout = (id: string, remote: string) => ({ id, remote, provider: 'ado', path: id, branch: 'main' });
  const plan = azureTargets({
    repositories: [checkout('web', 'https://dev.azure.com/example-org/Two%20Words/_git/Front%20End'), checkout('tools', 'https://github.com/example-org/tools.git')],
  } as ProjectFile);
  assert.deepEqual(plan, [target('web', 'Front End')]);
});

test('pulls: open and recently merged ones, from every repository, newest first within each', async () => {
  const { provider, calls } = reader();
  const page = await provider.pulls(signal());
  assert.deepEqual(
    page.items.map((p) => [p.key, p.repository, p.status, p.draft, p.conflicts, p.review]),
    [
      ['p0-41', 'web', 'open', false, false, 'awaiting'],
      ['p0-42', 'web', 'open', true, false, 'awaiting'],
      ['p0-43', 'web', 'open', false, true, 'changes'],
      ['p1-51', 'api', 'open', false, false, 'approved'],
      ['p0-40', 'web', 'merged', false, false, 'approved'],
    ],
  );
  const c = countedPulls(page);
  // A draft is not awaiting review, and one merged in October is not recent.
  assert.deepEqual([c.open, c.awaiting, c.merged, c.more, c.unread], [4, 1, 1, false, []]);
  const [first] = page.items;
  assert.deepEqual([first!.author, first!.from, first!.into, first!.openedAt, first!.mergedAt], ['Developer A', 'feature/one', 'main', '2026-12-14T09:00:00.123Z', null]);
  assert.equal(provider.source, 'Azure DevOps, Two Words');
  // Names are turned into ids first, and what was merged is asked for by when.
  const lists = calls.filter((x) => x.path.includes('/pullrequests?'));
  assert.ok(lists.length === 4 && lists.every((x) => x.path.includes(repoId('frontend')) || x.path.includes(repoId('Back End'))));
  assert.ok(lists.some((x) => x.path.includes('searchCriteria.queryTimeRangeType=closed&searchCriteria.minTime=2026-12-02T12%3A00%3A00.000Z')));
  assert.ok(calls.every((x) => x.method === 'GET' && x.headers.Authorization === `Bearer ${TOKEN}` && !x.url.includes(TOKEN)));
  await provider.pulls(signal());
  assert.equal(calls.filter((x) => /repositories\/[^/]+\?/.test(x.path)).length, 2, 'the ids were asked for again');
});

test('pulls: a review stands where its votes put it', () => {
  const of = (...votes: [Vote, boolean?][]) => reviewOf(votes.map(([vote, required = false]) => ({ name: 'x', vote, required })));
  assert.equal(of(), 'awaiting');
  assert.equal(of(['none'], ['approved']), 'approved');
  assert.equal(of(['none', true], ['approved']), 'awaiting');
  assert.equal(of(['suggestions', true]), 'approved');
  assert.equal(of(['approved'], ['waiting']), 'changes');
  assert.equal(of(['waiting'], ['rejected']), 'rejected');
  assert.equal(of(['declined']), 'awaiting');
});

test('pulls: one has its whole text, its reviewers and its items; an item that cannot be seen keeps its number', async () => {
  const { provider, calls } = reader();
  const detail = await provider.pull('p0-41', signal());
  assert.equal(detail.description, 'The whole text\nwith <b>marks</b>');
  assert.deepEqual(detail.reviewers, [{ name: 'Developer B', vote: 'none', required: true }]);
  assert.deepEqual(detail.items, [
    { id: 101, type: 'User Story', title: 'Book a visit', state: 'Active' },
    { id: 999, type: '', title: '', state: '' },
  ]);
  // The run that checked it is found by the branch Azure DevOps makes for that.
  assert.deepEqual(detail.checks, [{ id: 202, pipeline: 'Web checks', number: '20261215.2', outcome: 'failed' }]);
  const unseen = reader((c) => (c.path.includes('/build/') ? { status: 403 } : undefined));
  assert.equal((await unseen.provider.pull('p0-41', signal())).checks, null);
  for (const c of calls) if (c.method !== 'GET') assert.match(c.path, /^\/example-org\/_apis\/wit\/workitemsbatch\?/);
  const noItems = reader((c) => (c.path.includes('workitemsbatch') ? { status: 403 } : undefined));
  assert.deepEqual((await noItems.provider.pull('p0-41', signal())).items.map((w) => [w.id, w.title]), [[101, ''], [999, '']]);
  assert.equal(provider.url('p1-51'), 'https://dev.azure.com/example-org/Two%20Words/_git/Back%20End/pullrequest/51');
  for (const key of ['p7-1', 'x', '../1']) assert.throws(() => provider.url(key), ProviderError);
});

test('pulls: a repository that cannot be read is named and the rest shown; when none can be, the card says why', async () => {
  const gone = reader((c) => (c.path.includes('/repositories/frontend?') ? { status: 404 } : undefined));
  const page = await gone.provider.pulls(signal());
  assert.deepEqual([page.items.map((p) => p.key), page.unread.map((u) => u.name)], [['p1-51'], ['web']]);
  assert.match(page.unread[0]!.why, /no such repository/);

  const half = reader(undefined, [...PLAN, target('other', 'frontend', 'organisation')], (org) => org === 'example-org');
  assert.deepEqual((await half.provider.pulls(signal())).unread, [{ name: 'other', why: 'Its organisation is not connected.' }]);

  const fails = async (answer: Parameters<typeof fakeAzure>[0]) => {
    const r = reader(answer);
    const err = await r.provider.pulls(signal()).then(() => assert.fail('it did not fail'), (e) => e);
    assert.ok(err instanceof ProviderError);
    return [err.failure, r.refused.length > 0];
  };
  assert.deepEqual(await fails(() => ({ status: 403 })), ['denied', false]);
  assert.deepEqual(await fails(() => new TypeError('offline')), ['offline', false]);
  // The sign-in itself was refused, which every card has to hear.
  assert.deepEqual(await fails((c) => (c.path.includes('frontend') ? { status: 500 } : { status: 401 })), ['signedOut', true]);
});

test('pulls: a long list is cut to a limit that is said, with open ones kept first', async () => {
  const many = (status: string) => Array.from({ length: MAX_PULLS_EACH + 1 }, (_, i) => ({ ...PULLS.frontend![status === 'active' ? 0 : 3]!, pullRequestId: i + 1 }));
  const { provider } = reader((c) => (c.path.includes('/pullrequests?') ? { body: { value: many(c.path.includes('status=active') ? 'active' : 'completed') } } : undefined));
  const page = await provider.pulls(signal());
  assert.deepEqual([page.items.length, page.more, page.items.every((p) => p.status === 'open')], [MAX_PULLS, true, true]);
});

test('pulls: being refused one repository’s pull request reads the list again and does not clear it', async () => {
  let closed = false;
  const { provider } = reader((c) => (closed && c.path.includes(repoId('frontend')) ? { status: 403 } : undefined));
  const f = new PullsFeed(() => {}, () => NOW);
  await f.connect(provider);
  assert.equal(await f.pull('p0-999'), undefined);
  closed = true;
  assert.match((await f.pull('p0-41'))!.problem!, /may not read this repository/);
  await f.refresh();
  const s = f.state as Extract<PullsState, { status: 'ready' }>;
  assert.deepEqual([s.status, s.items.map((p) => p.key), s.unread.map((u) => u.name)], ['ready', ['p1-51'], ['web']]);
  f.signedOut('made up');
  assert.ok(!JSON.stringify(f.state).includes('bookings'));
});

test('protocol: pull requests cross only in the shape the extension builds, and a full Overview still fits', async () => {
  const v = PROTOCOL_VERSION;
  const { provider } = reader();
  const ready = { status: 'ready', source: 'made up', observedAt: NOW.toISOString(), refreshing: false, outOfDate: null } as const;
  const shown = countedPulls(await provider.pulls(signal()));
  const base = { wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark' } as const;
  const state = (pulls: unknown, more: Partial<Parameters<typeof overviewState>[0]> = {}) => ({ v, requestId: 's', type: 'overview.state', payload: { ...overviewState({ ...base, ...more }), pulls } });
  assert.ok(parseToWebview(state({ ...ready, ...shown })));
  const pull = shown.items[0]!;
  for (const bad of [{ ...pull, url: 'https://example.com' }, { ...pull, key: '../x' }, { ...pull, review: 'fine' }, { ...pull, host: 'elsewhere' }, { ...pull, openedAt: 'today' }]) {
    assert.equal(parseToWebview(state({ ...ready, ...shown, items: [bad] })), undefined);
  }
  const wide = 'é'.repeat(400);
  const pulls = { ...ready, ...shown, items: Array.from({ length: MAX_PULLS }, () => ({ ...pull, title: wide, from: wide.slice(0, 300), into: wide.slice(0, 300) })) };
  const sprint = counted({ ...SPRINT, items: Array.from({ length: MAX_ITEMS }, (_, i) => ({ ...SPRINT.items[0]!, id: i + 1, title: wide })) });
  assert.ok(parseToWebview(state(pulls, { backlog: { ...ready, ...sprint } })), 'a full sprint and a full list are too big to send');

  const answer = (payload: unknown) => parseToWebview({ v, requestId: 's', type: 'pull.state', payload });
  const detail = await provider.pull('p0-41', signal());
  assert.ok(answer({ key: 'p0-41', detail, problem: null }) && answer({ key: 'p0-41', detail: null, problem: 'made up' }));
  const checks = [{ id: null, pipeline: 'build', number: null, outcome: 'failed' }];
  assert.ok(answer({ key: 'p0-7', detail: { ...detail, checks, moreChecks: true }, problem: null }));
  assert.equal(answer({ key: 'p0-41', detail: { ...detail, html: '' }, problem: null }), undefined);
  const ask = (type: string, payload: unknown) => parseToExtension({ v, requestId: 'r', type, payload });
  for (const type of ['pulls.pull', 'pulls.browse']) {
    assert.ok(ask(type, { key: 'p0-41' }));
    for (const payload of [{}, { key: 41 }, { key: 'https://example.com' }, { key: 'p0-41', url: 'x' }]) assert.equal(ask(type, payload), undefined);
  }
});
