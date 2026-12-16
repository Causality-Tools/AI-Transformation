import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readAddress, readAddresses, written, type Address } from '../src/studio/address.mts';
import { AzureDiscovery } from '../src/studio/azureDiscovery.mts';
import { cloneInto } from '../src/studio/cloneInto.mts';
import { draft, originOf, slug, withBranch, type Chosen, type Draft } from '../src/studio/draft.mts';
import { readSource } from '../src/studio/jsonSource.mts';
import { checkProject } from '../src/studio/projectFile.mts';
import { fakeAzure } from './fakeAzure.mts';

const SECRET = 'made-up-secret-0000';
const azure = (what: string, name: string | null = null, project: string | null = 'Atlas Two') => ({ on: 'azure', organization: 'example-org', project, what, name });

test('new project: an address is read however a browser or Git shows it', () => {
  const A = 'https://dev.azure.com/example-org';
  const cases: [string, unknown][] = [
    [A, azure('project', null, null)],
    [`${A}/Atlas%20Two`, azure('project')],
    [`${A}/Atlas%20Two/_git/front%20end?path=/a.ts&version=GBmain`, azure('repository', 'front end')],
    ['https://example-org@dev.azure.com/example-org/Atlas%20Two/_git/frontend', azure('repository', 'frontend')],
    [`${A}/_git/frontend`, azure('repository', 'frontend', 'frontend')],
    [`${A}/Atlas%20Two/_git/Atlas-Two.wiki`, azure('wiki', 'Atlas-Two.wiki')],
    [`${A}/Atlas%20Two/_wiki/wikis/Atlas-Two.wiki/12/Home`, azure('wiki', 'Atlas-Two.wiki')],
    [`${A}/Atlas%20Two/_sprints/backlog/Web%20Team/Atlas%20Two/Sprint%203`, azure('team', 'Web Team')],
    [`${A}/Atlas%20Two/_boards/board/t/Web%20Team/Stories`, azure('team', 'Web Team')],
    [`${A}/Atlas%20Two/_backlogs/backlog/Web%20Team/Stories`, azure('team', 'Web Team')],
    [`${A}/Atlas%20Two/_build?definitionId=12&_a=summary`, { on: 'azure', organization: 'example-org', project: 'Atlas Two', what: 'pipeline', id: 12 }],
    [`${A}/Atlas%20Two/_build`, azure('project')],
    ['git@ssh.dev.azure.com:v3/example-org/Atlas%20Two/frontend', azure('repository', 'frontend')],
    ['dev.azure.com/example-org/Atlas%20Two/', azure('project')],
    ['https://github.com/example-org/backend', { on: 'github', owner: 'example-org', repository: 'backend', wiki: false }],
    ['https://github.com/example-org/backend/pull/7/files', { on: 'github', owner: 'example-org', repository: 'backend', wiki: false }],
    ['git@github.com:example-org/backend.git', { on: 'github', owner: 'example-org', repository: 'backend', wiki: false }],
    ['https://github.com/example-org/backend/wiki/Home', { on: 'github', owner: 'example-org', repository: 'backend', wiki: true }],
    ['https://github.com/example-org/backend.wiki.git', { on: 'github', owner: 'example-org', repository: 'backend', wiki: true }],
  ];
  for (const [text, expected] of cases) {
    const one = readAddress(text);
    assert.deepEqual(one, expected, text);
    // Written out again, it is read as the same thing.
    assert.deepEqual(readAddress(written(one as Address)), one, text);
  }
});

test('new project: an address that cannot be used says what to do, and never repeats it', () => {
  for (const text of [`https://me:${SECRET}@dev.azure.com/example-org/Atlas/_git/frontend`, `https://example.com/${SECRET}`, `file:///${SECRET}`, `https://github.com/${SECRET}`, 'https://github.com/', 'https://dev.azure.com', 'https://dev.azure.com.example.com/example-org/Atlas', 'not an address', 'https://dev.azure.com/example-org/%E0%A4%A']) {
    const { found, problem } = readAddresses(text);
    assert.deepEqual(found, [], text);
    assert.ok(problem && !problem.includes(SECRET), text);
  }
  const two = readAddresses('https://github.com/example-org/backend,\nhttps://github.com/Example-Org/backend.git  https://github.com/example-org/other');
  assert.equal(two.found.length, 2);
});

const chosen = (over: Partial<Chosen> = {}): Chosen => ({
  name: 'Project Atlas',
  classification: 'internal',
  azure: [{ organization: 'example-org', project: 'Atlas Two', wikis: [{ name: 'Atlas-Two.wiki', branch: 'wikiMaster' }], repositories: [{ name: 'Front End', branch: 'develop' }, { name: 'front-end', branch: '' }], pipelines: [{ id: 11, name: 'Web\u202e checks' }] }],
  github: [{ owner: 'example-org', repository: 'backend', wiki: false }, { owner: 'Example-Org', repository: 'backend', wiki: true }, { owner: 'other-org', repository: 'backend', wiki: false }],
  backlog: { azure: 0, team: 'Web Team' },
  here: [],
  ...over,
});
const made = (over?: Partial<Chosen>) => {
  const d = draft(chosen(over)) as Draft;
  assert.ok(d.project, JSON.stringify(d));
  return d;
};

test('new project: what is chosen becomes a project file that passes the check', () => {
  const { project, text, fileName, leftOut } = made();
  assert.deepEqual(checkProject(text).problems, []);
  assert.equal(fileName, 'project-atlas.ai-project.json');
  assert.deepEqual(leftOut, []);
  assert.deepEqual(project.repositories.map((r) => [r.id, r.provider, r.path, r.branch]), [
    ['front-end', 'ado', 'Front-End', 'develop'],
    ['front-end-2', 'ado', 'front-end-2', 'main'],
    ['backend', 'github', 'backend', 'main'],
    ['backend-2', 'github-2', 'backend-2', 'main'],
  ]);
  assert.deepEqual(project.wikis.map((w) => [w.remote, w.path, w.branch]), [
    ['https://dev.azure.com/example-org/Atlas%20Two/_git/Atlas-Two.wiki', 'Atlas-Two.wiki', 'wikiMaster'],
    ['https://github.com/example-org/backend.wiki.git', 'backend.wiki', 'master'],
  ]);
  assert.deepEqual([project.backlog, project.pipelines], [{ provider: 'ado', team: 'Web Team' }, [{ provider: 'ado', definitionId: 11, label: 'Web checks' }]]);
});

test('new project: a clone already in the folder keeps its place, and no other takes it', () => {
  const { project } = made({ here: [{ folder: 'web', remote: 'git@ssh.dev.azure.com:v3/example-org/Atlas%20Two/Front%20End' }, { folder: 'backend', remote: 'https://github.com/example-org/unrelated' }] });
  assert.equal(project.repositories[0]!.path, 'web');
  assert.equal(project.repositories.find((r) => r.id === 'backend')!.path, 'backend-2');
});

test('new project: a name a project file cannot hold is left out and named, and the rest kept', () => {
  const odd = chosen();
  odd.azure[0]!.repositories.push({ name: 'caf\u00e9', branch: 'main' });
  assert.deepEqual((draft(odd) as Draft).leftOut, ['caf\u00e9']);
  assert.ok('problem' in draft(chosen({ name: '\u202e' })));
  assert.deepEqual([slug('  Caf\u00e9 & Co. ', 'x'), slug('\u4e16', 'x'), slug('a'.repeat(80), 'x').length], ['cafe-co', 'x', 36]);
});

test('new project: a clone’s address is read without what is before the @', () => {
  const config = `[core]\n\tbare = false\n[remote "upstream"]\n\turl = https://github.com/other-org/x\n[remote "origin"]\n\turl = https://me:${SECRET}@dev.azure.com/example-org/Atlas/_git/frontend\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch "main"]\n\tremote = origin\n`;
  assert.equal(originOf(config), 'https://dev.azure.com/example-org/Atlas/_git/frontend');
  assert.equal(originOf('[core]\n'), undefined);
});

test('new project: putting one branch right changes nothing else in the file', () => {
  const { text } = made();
  const at = readSource(text).find(['repositories', 2, 'branch']).start;
  const after = withBranch(text, at, 'trunk')!;
  assert.equal(checkProject(after).project!.repositories[2]!.branch, 'trunk');
  assert.equal(after.replace('"trunk"', '"main"'), text);
});

test('new project: what an organisation has is listed, only by reading', async () => {
  const { fetch, calls } = fakeAzure();
  const discovery = new AzureDiscovery('example-org', { fetch, token: async () => 'made-up' });
  const signal = new AbortController().signal;
  assert.deepEqual(await discovery.projects(signal), ['Atlas', 'Other']);
  const offer = await discovery.offer('Atlas', signal);
  assert.deepEqual(offer.teams, ['Atlas Team', 'A Team']);
  assert.deepEqual([offer.wikis, offer.repositories.map((r) => r.name), offer.pipelines.map((p) => p.id)], [[{ name: 'Atlas.wiki', branch: 'wikiMaster' }], ['Back End', 'frontend'], [12, 13, 11]]);
  assert.ok(calls.every((c) => c.method === 'GET'));
  // A part that is refused is empty, and a project that is not there is an error.
  const { fetch: partly } = fakeAzure((c) => (c.path.includes('/build/') ? { status: 403 } : undefined));
  assert.deepEqual((await new AzureDiscovery('example-org', { fetch: partly, token: async () => 'x' }).offer('Atlas', signal)).pipelines, []);
  await assert.rejects(discovery.offer('Missing', signal), /no such project/);
});

test('clone what is missing: a clone lands whole in its place, and nothing that is there is touched', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'clone-')));
  const folder = join(root, 'project');
  const outside = join(root, 'outside');
  await Promise.all([mkdir(join(folder, 'mine'), { recursive: true }), mkdir(join(outside, 'known'), { recursive: true })]);
  await writeFile(join(folder, 'mine', 'kept'), '');
  await symlink(outside, join(folder, 'link'));
  const good = async (parent: string) => {
    await mkdir(join(parent, 'frontend'));
    await writeFile(join(parent, 'frontend', 'whole'), '');
    return join(parent, 'frontend');
  };
  try {
    assert.equal(await cloneInto(folder, 'repos/web', good), join(folder, 'repos', 'web'));
    assert.deepEqual(await readdir(join(folder, 'repos', 'web')), ['whole']);
    let asked = 0;
    const counted = (parent: string) => (asked++, good(parent));
    await assert.rejects(cloneInto(folder, 'mine', counted), /already/);
    await assert.rejects(cloneInto(folder, 'link/deep/web', counted), /leads out/);
    assert.equal(asked, 0);
    // Cancelled, stopped halfway, or a clone kept elsewhere was chosen instead.
    assert.equal(await cloneInto(folder, 'one', async () => undefined), undefined);
    await assert.rejects(cloneInto(folder, 'one', async (parent) => (await good(parent), Promise.reject(new Error('stopped')))), /stopped/);
    await assert.rejects(cloneInto(folder, 'one', async () => join(outside, 'known')), /clone you already have/);
    await assert.rejects(cloneInto(folder, 'one', async (parent) => (await mkdir(join(folder, 'one')), good(parent))), /already/);
    assert.deepEqual((await readdir(folder)).sort(), ['link', 'mine', 'one', 'repos']);
    assert.deepEqual([await readdir(outside), await readdir(join(folder, 'mine')), await readdir(join(folder, 'one'))], [['known'], ['kept'], []]);
  } finally {
    await rm(root, { recursive: true });
  }
});
