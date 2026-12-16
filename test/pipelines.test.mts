import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { outcomeOf } from '../src/studio/azureClient.mts';
import { AzurePipelines, pipelinesOf, stepsOf, type PipelinePlan } from '../src/studio/azurePipelines.mts';
import { counted } from '../src/studio/backlog.mts';
import { fileInClone } from '../src/studio/cloneFile.mts';
import { overviewState } from '../src/studio/overview.mts';
import { MAX_PIPELINES, MAX_RUNS, PipelinesFeed, countedPipelines, type Pipeline, type PipelinesState, type Run } from '../src/studio/pipelines.mts';
import type { Access } from '../src/studio/http.mts';
import type { ProjectFile } from '../src/studio/projectFile.mts';
import { PROTOCOL_VERSION, parseToExtension, parseToWebview } from '../src/studio/protocol.mts';
import { MAX_ITEMS, ProviderError } from '../src/studio/provider.mts';
import { MAX_PULLS, countedPulls, type Pull } from '../src/studio/pulls.mts';
import { fakeAzure } from './fakeAzure.mts';
import { SPRINT } from './fakeProvider.mts';

const REPOS = [{ label: 'web', repository: 'Frontend' }, { label: 'api', repository: 'Back End' }];
const place = (over: Partial<PipelinePlan['places'][0]> = {}) => ({ organization: 'example-org', project: 'Two Words', wanted: [], repos: REPOS, ...over });
const PLAN: PipelinePlan = { listed: false, places: [place()], github: {} };
const signal = () => new AbortController().signal;

function reader(answer?: Parameters<typeof fakeAzure>[0], plan = PLAN) {
  const { fetch, calls } = fakeAzure(answer);
  const access = (): Access => ({ token: async () => 'made-up-token-0000', fetch, sleep: async () => {} });
  return { provider: new AzurePipelines(plan, access), calls };
}

test('pipelines: the project file’s own come first; with none named, they are looked for by repository', () => {
  const checkout = (id: string, remote: string) => ({ id, remote, provider: 'ado', path: id, branch: 'main' });
  const ado = (project: string) => ({ type: 'azure-devops-services', organization: 'example-org', project });
  const project = {
    providers: { ado: ado('Atlas'), other: ado('Two Words') },
    repositories: [
      checkout('web', 'https://dev.azure.com/example-org/Atlas/_git/frontend'),
      checkout('api', 'https://dev.azure.com/example-org/Two%20Words/_git/Back%20End'),
      checkout('tools', 'https://github.com/example-org/Tools.git'),
    ],
  } as unknown as ProjectFile;
  const found = pipelinesOf(project);
  assert.deepEqual([found.listed, found.places.map((p) => [p.project, p.repos.map((r) => r.label), p.wanted])], [false, [['Atlas', ['web'], []], ['Two Words', ['api'], []]]]);
  assert.deepEqual(found.github, { 'example-org/tools': 'tools' });
  const named = pipelinesOf({ ...project, pipelines: [{ provider: 'other', definitionId: 11, label: 'CI' }] });
  assert.deepEqual([named.listed, named.places.map((p) => [p.project, p.repos.map((r) => r.label), p.wanted])], [true, [['Two Words', ['api'], [{ id: 11, label: 'CI' }]]]]);
});

test('pipelines: each one’s runs newest first, its last success, and what failed put first', async () => {
  const { provider, calls } = reader();
  const shown = countedPipelines(await provider.pipelines(signal()), provider.listed);
  assert.deepEqual(
    shown.items.map((p) => [p.key, p.name, p.repository, p.lastSucceededAt, p.runs.map((r) => [r.id, r.outcome])]),
    [
      // Its latest run is still going, and the one before it failed.
      ['d0-11', 'Web checks', 'web', '2026-12-15T01:09:00.000Z', [[203, 'running'], [202, 'failed'], [201, 'succeeded']]],
      ['d0-12', 'Nightly', 'web', null, [[205, 'unknown'], [204, 'partiallySucceeded']]],
      ['d0-13', 'Old build', 'api', null, []],
    ],
  );
  assert.deepEqual([shown.failing, shown.listed, shown.more, shown.unread], [1, false, false, []]);
  const checked = shown.items[0]!.runs[1]!;
  assert.deepEqual([checked.pull, checked.reason, checked.by, checked.commit, checked.number], [41, 'pullRequest', 'Developer A', 'a1b2c3d4', '20261215.2']);
  assert.deepEqual([shown.items[1]!.runs[0]!.reason, shown.items[1]!.runs[0]!.by], ['other', null]);
  assert.ok(calls.every((c) => c.method === 'GET'), 'something other than a read was sent');
  assert.ok(calls.some((c) => c.path.includes('resultFilter=succeeded')));
});

test('pipelines: those the file names keep its names, and one that is not there is said', async () => {
  const plan = { ...PLAN, listed: true, places: [place({ wanted: [{ id: 11, label: 'CI' }, { id: 99, label: 'Release' }] })] };
  const page = await reader(undefined, plan).provider.pipelines(signal());
  assert.deepEqual([page.items.map((p) => [p.name, p.repository]), page.unread.map((u) => u.name)], [[['CI', 'web']], ['Release']]);
  // Someone can see pipelines and not code; then only the repository's name is missing.
  const noCode = await reader((c) => (c.path.includes('/git/') ? { status: 403 } : undefined), plan).provider.pipelines(signal());
  assert.deepEqual(noCode.items.map((p) => [p.name, p.repository]), [['CI', null]]);
});

test('pipelines: a project or repository that cannot be read is named and the rest shown', async () => {
  const plan = { ...PLAN, places: [place(), place({ project: 'Closed', repos: [{ label: 'x', repository: 'x' }] }), place({ project: 'Third', repos: [{ label: 'gone', repository: 'gone' }] })] };
  const page = await reader((c) => (c.path.includes('/Closed/') ? { status: 403 } : undefined), plan).provider.pipelines(signal());
  assert.deepEqual([page.items.length, page.unread.map((u) => u.name)], [3, ['Closed', 'gone']]);
  const err = await reader(() => ({ status: 403 })).provider.pipelines(signal()).catch((e) => e);
  assert.ok(err instanceof ProviderError && err.failure === 'denied');
});

test('pipelines: one run has its stages in order, or its jobs, and its definition kept apart', async () => {
  const { provider } = reader();
  await provider.pipelines(signal());
  const run = await provider.run('b0-202', signal());
  assert.deepEqual([run.parts, run.steps], ['stages', [{ name: 'Build', outcome: 'partiallySucceeded' }, { name: 'Test', outcome: 'failed' }, { name: 'Deploy', outcome: 'skipped' }]]);
  assert.deepEqual(run.definition, { kind: 'file', path: '.azure/web checks.yml', repository: 'web', here: false });
  // Nothing has happened yet, so there is no timeline.
  assert.deepEqual((await provider.run('b0-204', signal())).steps, []);
  const jobs = stepsOf({ records: [{ type: 'Stage', name: '__default', state: 'completed', result: 'succeeded' }, { type: 'Job', name: 'Job', state: 'inProgress' }] });
  assert.deepEqual(jobs, { parts: 'jobs', steps: [{ name: 'Job', outcome: 'running' }] });
  const deleted = reader((c) => (/definitions\/11\?/.test(c.path) ? { status: 404 } : undefined)).provider;
  await deleted.pipelines(signal());
  assert.deepEqual((await deleted.run('b0-202', signal())).definition, { kind: 'unknown' });
  const website = reader((c) => (/definitions\/11\?/.test(c.path) ? { body: { process: { type: 1 } } } : undefined)).provider;
  await website.pipelines(signal());
  assert.deepEqual((await website.run('b0-202', signal())).definition, { kind: 'website' });
  assert.equal(provider.url('b0-202'), 'https://dev.azure.com/example-org/Two%20Words/_build/results?buildId=202');
  assert.throws(() => provider.url('b9-1'), ProviderError);
  assert.deepEqual([outcomeOf('completed', 'none'), outcomeOf('cancelling', undefined), outcomeOf('notStarted', undefined), outcomeOf('new', undefined)], ['unknown', 'running', 'waiting', 'unknown']);
});

test('pipelines: a definition file is opened only from inside the clone, whatever path the pipeline gives', async () => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'ai-transformation-clone-')));
  after(() => rmSync(scratch, { recursive: true, force: true }));
  const clone = join(scratch, 'clone');
  mkdirSync(join(clone, '.azure'), { recursive: true });
  writeFileSync(join(clone, '.azure', 'web checks.yml'), 'made up');
  writeFileSync(join(scratch, 'outside.yml'), 'made up');
  symlinkSync(join(scratch, 'outside.yml'), join(clone, 'link.yml'));
  mkdirSync(join(scratch, 'clone-two'));
  writeFileSync(join(scratch, 'clone-two', 'ci.yml'), 'made up');
  assert.equal(await fileInClone(clone, '.azure/web checks.yml'), join(clone, '.azure', 'web checks.yml'));
  for (const bad of ['../outside.yml', 'link.yml', '/etc/hosts', '.azure', '', '.', 'a\\..\\b', '../clone-two/ci.yml', 'missing.yml', 'a//b', `x\u0000`]) assert.equal(await fileInClone(clone, bad), undefined, bad);
});

test('protocol: pipelines cross only in the shape the extension builds, and a full Overview still fits', async () => {
  const v = PROTOCOL_VERSION;
  const { provider } = reader();
  const feed = new PipelinesFeed(() => {}, () => new Date('2026-12-16T12:00:00Z'));
  await feed.connect(provider);
  const ready = feed.state as Extract<PipelinesState, { status: 'ready' }>;
  const state = (pipelines: unknown, more: Partial<Parameters<typeof overviewState>[0]> = {}) => ({
    v,
    requestId: 's',
    type: 'overview.state',
    payload: { ...overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark', ...more }), pipelines },
  });
  assert.ok(parseToWebview(state(ready)));
  const [pipeline] = ready.items as [Pipeline];
  const run = pipeline.runs[0] as Run;
  for (const bad of [{ ...run, url: 'https://example.com' }, { ...run, outcome: 'none' }, { ...run, commit: 'main' }, { ...run, key: 'b0' }]) {
    assert.equal(parseToWebview(state({ ...ready, items: [{ ...pipeline, runs: [bad] }] })), undefined);
  }

  // Everything at its limit, with long names throughout.
  const wide = (n: number) => 'é'.repeat(n);
  const live = { status: 'ready', source: 'made up', observedAt: '2026-12-16T12:00:00.000Z', refreshing: false, outOfDate: null } as const;
  const runs = Array.from({ length: MAX_RUNS }, () => ({ ...run, number: wide(260), branch: wide(300), by: wide(200) }));
  const full = { ...ready, items: Array.from({ length: MAX_PIPELINES }, () => ({ ...pipeline, name: wide(400), runs })) };
  const sprint = counted({ ...SPRINT, items: Array.from({ length: MAX_ITEMS }, (_, i) => ({ ...SPRINT.items[0]!, id: i + 1, title: wide(255), assignedTo: wide(200) })) });
  const pull: Pull = { key: 'p0-1', host: 'azure', number: 1, repository: 'web', title: wide(400), status: 'open', draft: false, conflicts: false, review: 'awaiting', author: wide(200), from: wide(300), into: wide(300), openedAt: live.observedAt, mergedAt: null };
  const pulls = countedPulls({ items: Array.from({ length: MAX_PULLS }, () => pull), unread: [], more: true });
  assert.ok(parseToWebview(state(full, { backlog: { ...live, ...sprint }, pulls: { ...live, ...pulls } })), 'a full Overview is too big to send');

  const answer = (payload: unknown) => parseToWebview({ v, requestId: 's', type: 'run.state', payload });
  const found = (await feed.run('b0-202'))!;
  assert.ok(answer(found) && answer({ key: 'b0-202', detail: null, problem: 'made up' }));
  for (const definition of [{ kind: 'website' }, { kind: 'unknown' }]) assert.ok(answer({ ...found, detail: { ...found.detail, definition } }));
  assert.equal(answer({ ...found, detail: { ...found.detail, definition: { kind: 'file', path: 'x', repository: null, here: true, folder: '/made/up' } } }), undefined);
  assert.equal(await feed.run('b0-999'), undefined);
  for (const type of ['pipelines.run', 'pipelines.browse', 'pipelines.file']) {
    assert.ok(parseToExtension({ v, requestId: 'r', type, payload: { key: 'b0-202' } }));
    assert.equal(parseToExtension({ v, requestId: 'r', type, payload: { key: 'b0-202', file: '/etc/hosts' } }), undefined);
  }
});
