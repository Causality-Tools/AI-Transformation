import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AzurePulls } from '../src/studio/azurePulls.mts';
import { QUESTIONS } from '../src/studio/githubClient.mts';
import { GitHubPulls, githubTargets } from '../src/studio/githubPulls.mts';
import type { Access } from '../src/studio/http.mts';
import type { ProjectFile } from '../src/studio/projectFile.mts';
import { ProjectPulls } from '../src/studio/projectPulls.mts';
import { ProviderError, type Failure } from '../src/studio/provider.mts';
import { PullsFeed, countedPulls, type PullsState } from '../src/studio/pulls.mts';
import { fakeAzure } from './fakeAzure.mts';
import { GITHUB_PULLS, fakeGitHub } from './fakeGitHub.mts';

const NOW = new Date('2026-12-16T12:00:00Z');
const TOKEN = 'made-up-token-0000';
const TOOLS = { label: 'tools', owner: 'example-org', name: 'tools' };
const signal = () => new AbortController().signal;

function reader(answer?: Parameters<typeof fakeGitHub>[0], targets = [TOOLS]) {
  const { fetch, asked } = fakeGitHub(answer);
  const refused: string[] = [];
  const access: Access = { token: async () => TOKEN, fetch, refused: (m) => refused.push(m) };
  return { provider: new ProjectPulls('GitHub', targets.map((t) => new GitHubPulls(t, access)), () => NOW), asked, refused };
}

test('github: a project’s repositories come from their addresses, with or without .git', () => {
  const at = (id: string, remote: string) => ({ id, remote, provider: 'x', path: id, branch: 'main' });
  const project = { repositories: [at('web', 'https://dev.azure.com/example-org/Atlas/_git/web'), at('tools', 'https://github.com/example-org/tools.git'), at('docs', 'https://github.com/example-org/docs.io')] } as ProjectFile;
  assert.deepEqual(githubTargets(project), [TOOLS, { label: 'docs', owner: 'example-org', name: 'docs.io' }]);
});

test('github: open and recently merged ones, each where its review stands', async () => {
  const { provider, asked } = reader();
  const page = await provider.pulls(signal());
  assert.deepEqual(
    page.items.map((p) => [p.key, p.host, p.status, p.draft, p.conflicts, p.review, p.author]).sort(),
    [
      ['p0-10', 'github', 'open', false, false, 'awaiting', 'developer-a'],
      ['p0-11', 'github', 'open', false, false, 'changes', null],
      ['p0-6', 'github', 'merged', false, false, 'approved', 'developer-a'],
      ['p0-7', 'github', 'open', false, false, 'awaiting', 'developer-a'],
      ['p0-8', 'github', 'open', true, false, 'awaiting', 'developer-a'],
      ['p0-9', 'github', 'open', false, true, 'approved', 'developer-a'],
    ],
  );
  const c = countedPulls(page);
  assert.deepEqual([c.open, c.awaiting, c.merged, c.more], [5, 2, 1, false]);
  assert.equal(asked.length, 1, 'one repository took more than one question');
  assert.equal(provider.url('p0-7'), 'https://github.com/example-org/tools/pull/7');
});

test('github: only the fixed questions are sent, none can change anything, and the token is only in its header', async () => {
  for (const text of Object.values(QUESTIONS)) assert.ok(/^query \(/.test(text) && !/\b(mutation|subscription)\b/.test(text));
  const { provider, asked } = reader();
  await provider.pulls(signal());
  await provider.pull('p0-7', signal());
  // The made-up GitHub refuses any other text, address or field.
  assert.deepEqual(asked.map((a) => [a.question, a.about]), [['pulls', { owner: 'example-org', name: 'tools' }], ['pull', { owner: 'example-org', name: 'tools', number: 7 }]]);
  for (const a of asked) assert.ok(a.headers.Authorization === `Bearer ${TOKEN}` && !String(a.init.body).includes(TOKEN));
});

test('github: one has its reviewers, the issues it closes and its checks, failures first', async () => {
  const { provider } = reader();
  const detail = await provider.pull('p0-7', signal());
  assert.deepEqual(detail.reviewers, [
    // Asked again since they approved.
    { name: 'developer-d', vote: 'none', required: false },
    { name: 'A team', vote: 'none', required: false },
    { name: 'developer-b', vote: 'approved', required: false },
    { name: 'developer-c', vote: 'waiting', required: false },
  ]);
  assert.deepEqual(detail.items, [{ id: 101, type: 'Issue', title: 'Book a visit', state: 'Open' }, { id: 3, type: 'example-org/other issue', title: 'Tidy up', state: 'Closed' }]);
  assert.deepEqual(detail.checks!.map((c) => [c.pipeline, c.outcome]), [['made-up/deploy', 'failed'], ['test', 'failed'], ['build', 'succeeded'], ['lint', 'running'], ['docs', 'unknown']]);
  assert.deepEqual([detail.description, detail.cut, detail.moreChecks], ['What it does\nwith <b>marks</b>', false, false]);
  await assert.rejects(provider.pull('p0-999', signal()), (e) => e instanceof ProviderError && e.failure === 'notFound');
});

test('github: more than was read is said, but not for merges older than the days shown', async () => {
  const page = (nodes: object[], hasNextPage: boolean) => ({ pageInfo: { hasNextPage }, nodes });
  const more = async (openMore: boolean, merged: object[]) => {
    const body = { data: { repository: { open: page(GITHUB_PULLS.open, openMore), merged: page(merged, true) } } };
    return (await reader(() => ({ body })).provider.pulls(signal())).more;
  };
  const old = { ...GITHUB_PULLS.merged[0]!, updatedAt: '2026-11-01T00:00:00Z', mergedAt: '2026-11-01T00:00:00Z' };
  assert.deepEqual([await more(true, [old]), await more(false, [old]), await more(false, GITHUB_PULLS.merged)], [true, false, true]);
});

test('github: each failure is named for what it is, in plain words', async () => {
  const none = (type: string, more: object = {}) => () => ({ body: { data: { repository: null }, errors: [{ type, message: '', ...more }] } });
  const cases: [string, Parameters<typeof fakeGitHub>[0], Failure, RegExp][] = [
    ['not signed in', () => ({ status: 401 }), 'signedOut', /Connect again/],
    ['too many, as 403', () => ({ status: 403, headers: { 'x-ratelimit-remaining': '0' } }), 'busy', /too many/],
    ['too fast', () => ({ status: 403, headers: { 'retry-after': '60' } }), 'busy', /too many/],
    ['too many, as an answer', none('RATE_LIMITED'), 'busy', /too many/],
    ['single sign-on', () => ({ status: 403, headers: { 'x-github-sso': 'required' } }), 'denied', /single sign-on/],
    ['single sign-on, as an answer', none('FORBIDDEN', { extensions: { saml_failure: true } }), 'denied', /single sign-on/],
    ['not approved', none('FORBIDDEN', { message: 'the `example-org` organization has enabled OAuth App access restrictions' }), 'denied', /not approved/],
    ['no right', none('FORBIDDEN'), 'denied', /may not read/],
    ['private or gone', none('NOT_FOUND'), 'notFound', /cannot see it/],
    ['no network', () => new TypeError(`fetch failed ${TOKEN}`), 'offline', /could not be reached/],
    ['sent elsewhere', () => ({ status: 302, headers: { location: 'https://example.com/' } }), 'unexpected', /302/],
    ['not JSON', () => ({ body: '<html>' }), 'unexpected', /does not understand/],
    ['nothing at all', () => ({ body: {} }), 'unexpected', /could not answer/],
  ];
  for (const [name, answer, failure, words] of cases) {
    const { provider, refused } = reader(answer);
    const err = await provider.pulls(signal()).then(() => assert.fail(name), (e) => e);
    assert.ok(err instanceof ProviderError && err.failure === failure && words.test(err.message) && !err.message.includes(TOKEN), `${name}: ${err}`);
    assert.equal(refused.length, failure === 'signedOut' ? 1 : 0, name);
  }
});

test('pulls: both hosts share one list, and trouble at one is named and does not hide the other', async () => {
  const azure: Access = { token: async () => TOKEN, fetch: fakeAzure().fetch, sleep: async () => {} };
  const web = new AzurePulls({ label: 'web', organization: 'example-org', project: 'Two Words', repository: 'frontend' }, azure);
  const both = (answer?: Parameters<typeof fakeGitHub>[0]) => new ProjectPulls('made up', [web, undefined, new GitHubPulls(TOOLS, { token: async () => TOKEN, fetch: fakeGitHub(answer).fetch })], () => NOW);
  const all = await both().pulls(signal());
  assert.deepEqual([all.items.length, all.unread, new Set(all.items.map((p) => p.key.split('-')[0]))], [10, [], new Set(['p0', 'p2'])]);
  assert.throws(() => both().url('p1-1'), ProviderError, 'a gap was taken for a repository');

  for (const status of [401, 403, 500]) {
    const feed = new PullsFeed(() => {}, () => NOW);
    await feed.connect(both(() => ({ status })));
    const s = feed.state as Extract<PullsState, { status: 'ready' }>;
    assert.deepEqual([s.status, s.items.every((p) => p.host === 'azure'), s.items.length, s.unread.map((u) => u.name)], ['ready', true, 4, ['tools']], String(status));
  }
});
