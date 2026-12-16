import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tenantOf } from '../src/studio/azureClient.mts';
import { AzureBacklog, itemUrl, plainText, type Target } from '../src/studio/azureDevOps.mts';
import { ProviderError, type Failure } from '../src/studio/provider.mts';
import { ITEMS, fakeAzure, type Call } from './fakeAzure.mts';

const TARGET: Target = { organization: 'example-org', project: 'Two Words' };
const TOKEN = 'made-up-token-0000';
const signal = () => new AbortController().signal;
function backlog(answer?: Parameters<typeof fakeAzure>[0], target = TARGET, now = new Date(2026, 11, 18, 23)) {
  const { fetch, calls } = fakeAzure(answer);
  const waits: number[] = [];
  return { provider: new AzureBacklog(target, { token: async () => TOKEN, fetch, sleep: async (ms) => void waits.push(ms) }, () => now), calls, waits };
}
async function failure(work: Promise<unknown>): Promise<ProviderError> {
  try {
    await work;
  } catch (err) {
    assert.ok(err instanceof ProviderError, String(err));
    assert.ok(!err.message.includes(TOKEN) && !err.message.includes('https://'), err.message);
    return err;
  }
  throw new Error('it did not fail');
}

test('azure devops: the current sprint, with each state’s own kind, and unknown ones kept as they are', async () => {
  const { provider, calls } = backlog();
  const page = await provider.backlog(signal());
  assert.deepEqual(page.sprint, { name: 'Sprint 12', start: '2026-12-07', end: '2026-12-18' });
  assert.deepEqual(
    page.items.map((w) => [w.id, w.state, w.category, w.assignedTo]),
    [
      [101, 'Active', 'inProgress', 'Developer A'],
      [102, 'Closed', 'completed', null],
      [103, 'Resolved', 'resolved', null],
      [104, 'Waiting', 'unknown', null],
      [105, 'Removed', 'removed', null],
    ],
  );
  assert.equal(page.more, false);
  assert.equal(provider.source, 'Azure DevOps, Two Words');
  assert.ok(calls.every((c) => c.path.startsWith('/example-org/Two%20Words/_apis/') && c.path.includes('api-version=7.1')));
});

test('azure devops: it only reads, from one host, with the token in its header and nowhere else', async () => {
  const { provider, calls } = backlog();
  await provider.backlog(signal());
  await provider.item(101, signal());
  for (const c of calls) {
    assert.equal(c.headers.Authorization, `Bearer ${TOKEN}`);
    assert.ok(!c.url.includes(TOKEN) && !JSON.stringify(c.body ?? '').includes(TOKEN));
    // The two POSTs are Azure DevOps' way to ask for a list.
    if (c.method !== 'GET') assert.match(c.path, /\/_apis\/wit\/(workitemsbatch|wiql)\?/);
  }
});

test('azure devops: a named team is used for the sprint, and no name can climb out of its place', async () => {
  const { provider, calls } = backlog(undefined, { ...TARGET, team: 'Web / Phone' });
  await provider.backlog(signal());
  const team = calls.filter((c) => c.path.includes('/teamsettings/'));
  assert.ok(team.length === 2 && team.every((c) => c.path.startsWith('/example-org/Two%20Words/Web%20%2F%20Phone/_apis/work/')));
  const climbing = backlog(undefined, { organization: 'example-org', project: '..' });
  assert.equal((await failure(climbing.provider.backlog(signal()))).failure, 'notFound');
  assert.equal(climbing.calls.length, 0);
  assert.equal(itemUrl(TARGET, 101), 'https://dev.azure.com/example-org/Two%20Words/_workitems/edit/101');
});

test('azure devops: with no sprint now, the open items, each judged by its own type', async () => {
  for (const none of [{ status: 404, body: { typeKey: 'CurrentIterationDoesNotExistException' } }, { body: { count: 0, value: [] } }]) {
    const { provider, calls } = backlog((c) => (c.path.includes('/teamsettings/iterations?') ? none : undefined));
    const page = await provider.backlog(signal());
    assert.equal(page.sprint, null);
    assert.deepEqual(page.items.map((w) => w.id), [101, 103, 104]);
    const { query } = calls.find((c) => c.path.includes('/wit/wiql'))!.body;
    assert.match(query, /NOT IN \('Closed', 'Removed', 'Won''t do'\)/);
  }
});

test('azure devops: a sprint that has ended is not one now, though Azure DevOps still calls it current', async () => {
  const last = await backlog().provider.backlog(signal());
  assert.equal(last.sprint?.name, 'Sprint 12', 'its last day is still part of it');
  const after = await backlog(undefined, TARGET, new Date(2026, 11, 19)).provider.backlog(signal());
  assert.deepEqual([after.sprint, after.items.map((w) => w.id)], [null, [101, 103, 104]]);
});

test('azure devops: a team that is not there is said, and not taken for a project between sprints', async () => {
  const missing: Parameters<typeof fakeAzure>[0] = (c) => (c.path.includes('/teamsettings/') ? { status: 404, body: { typeKey: 'TeamNotFoundException' } } : undefined);
  assert.equal((await failure(backlog(missing, { ...TARGET, team: 'Gone' }).provider.backlog(signal()))).failure, 'notFound');
  assert.equal((await backlog(missing).provider.backlog(signal())).sprint, null);
});

test('azure devops: a long list is read in parts, to a limit that is said', async () => {
  const links = Array.from({ length: 450 }, (_, i) => ({ target: { id: i + 1 } }));
  const { provider, calls } = backlog((c) => {
    if (/iterations\/[^/]+\/workitems/.test(c.path)) return { body: { workItemRelations: links } };
    if (c.path.includes('workitemsbatch')) {
      assert.equal(c.body.errorPolicy, 'Omit');
      return { body: { value: c.body.ids.map((id: number) => (id === 7 ? null : { ...ITEMS[0], id })) } };
    }
    return undefined;
  });
  const page = await provider.backlog(signal());
  assert.deepEqual(calls.filter((c) => c.path.includes('workitemsbatch')).map((c) => c.body.ids.length), [200, 200]);
  // One the person may not see is left out, and the rest still come.
  assert.deepEqual([page.items.length, page.more], [399, true]);
});

test('azure devops: each failure is named for what it is', async () => {
  const cases: [string, Parameters<typeof fakeAzure>[0], Failure][] = [
    ['not signed in', () => ({ status: 401 }), 'signedOut'],
    ['a sign-in page', () => ({ status: 203, body: '<html>Sign in</html>' }), 'signedOut'],
    ['sent elsewhere', () => ({ status: 302, headers: { location: 'https://example.com/' } }), 'signedOut'],
    ['no right', () => ({ status: 403 }), 'denied'],
    ['no such project', () => ({ status: 404, body: { typeKey: 'ProjectDoesNotExistWithNameException' } }), 'notFound'],
    ['no network', () => new TypeError(`fetch failed ${TOKEN}`), 'offline'],
    ['broken inside', () => ({ status: 500, body: 'oops' }), 'unexpected'],
    ['not JSON', () => ({ body: '<html>' }), 'unexpected'],
    ['asked to wait long', () => ({ status: 429, headers: { 'retry-after': '300' } }), 'busy'],
    ['still busy', () => ({ status: 503 }), 'busy'],
  ];
  for (const [name, answer, expected] of cases) assert.equal((await failure(backlog(answer).provider.backlog(signal()))).failure, expected, name);
});

test('azure devops: a short wait is waited out, once', async () => {
  let refused = 0;
  const { provider, waits } = backlog((c) => (c.path.includes('workitemsbatch') && refused++ === 0 ? { status: 429, headers: { 'retry-after': '2' } } : undefined));
  assert.equal((await provider.backlog(signal())).items.length, 5);
  assert.deepEqual(waits, [2000]);
});

test('azure devops: an item’s text is plain, whichever way it was written', async () => {
  const { provider } = backlog();
  const story = await provider.item(101, signal());
  assert.equal(story.description, 'As a visitor,\nI book one visit & get a note.\n\n• By phone\n• On the web');
  assert.equal(story.criteria, '- [ ] The note has the time\n- [ ] 5 < 6 & so on');
  assert.deepEqual([story.tags, story.parent, story.iteration, story.changedAt, story.cut], [['bookings', 'phone'], 90, 'Atlas\\Sprint 12', '2026-12-14T16:20:31.123Z', false]);
  assert.equal((await provider.item(103, signal())).description, 'Open it in Lisbon.');
  const long = backlog(() => ({ body: { ...ITEMS[0], fields: { ...ITEMS[0]!.fields, 'System.Description': 'x'.repeat(30_000) } } }));
  const cut = await long.provider.item(101, signal());
  assert.deepEqual([cut.description.length, cut.cut], [20_000, true]);
});

test('azure devops: odd text cannot make the conversion slow', () => {
  const started = performance.now();
  for (const odd of ['<a', '<li ', '<', ' \n', '&#', '&nbsp;', '<script>', '\n']) plainText(`<p>${odd.repeat(200_000 / odd.length)}`);
  assert.ok(performance.now() - started < 2000);
  assert.equal(plainText('&lt;b&gt; &#8364; &#x20AC; &bogus; &#0; &#x110000;'), '<b> € € &bogus; &#0; &#x110000;');
});

test('azure devops: an organisation’s directory is asked for without a token, and only a real one is used', async () => {
  const tenant = '11111111-2222-3333-4444-555555555555';
  const ask = async (value: string | undefined) => {
    const headers: Record<string, string> = value === undefined ? {} : { 'x-vss-resourcetenant': value };
    const { fetch, calls } = fakeAzure(() => ({ status: 401, headers }));
    const found = await tenantOf('example-org', fetch);
    assert.ok(calls.every((c: Call) => !('Authorization' in c.headers)));
    return found;
  };
  assert.equal(await ask(tenant.toUpperCase()), tenant);
  for (const bad of [undefined, '', 'common', '00000000-0000-0000-0000-000000000000', `${tenant},x`]) assert.equal(await ask(bad), undefined, bad);
  assert.equal(await tenantOf('example-org', fakeAzure(() => new TypeError('offline')).fetch), undefined);
});
