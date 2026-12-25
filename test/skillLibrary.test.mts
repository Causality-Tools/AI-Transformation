// The skills library on GitHub, read from a stand-in GitHub with made-up answers. Nothing here reaches a network.

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Access } from '../src/studio/http.mts';
import { ProviderError } from '../src/studio/provider.mts';
import { copySkill, hashSkill, replaceSkill, stageSkill } from '../src/studio/skillFiles.mts';
import { LIBRARY, OpenLibrary, SkillLibrary, choose, filesOf, treeOf, type Entry, type Where } from '../src/studio/skillLibrary.mts';
import { MAX_SKILL_BYTES, MAX_SKILL_CHARS, ORIGIN_FILE, driftOf, readOrigin, skillRows } from '../src/studio/skills.mts';
import { fakeGitHub, fakeOpenGitHub, type Asked, type Files } from './fakeGitHub.mts';

const WHERE: Where = { owner: 'example-org', name: 'made-up-skills', branch: 'main', folder: 'skills' };
const COMMIT = 'a1'.repeat(20);
const tree = (n: number) => n.toString(16).padStart(40, '0');
const signal = () => new AbortController().signal;

const blob = (text: string | null, more: object = {}) => ({ isBinary: false, isTruncated: false, byteSize: (text ?? '').length, text, ...more });
const file = (name: string, text: string | null, more: object = {}, mode = 33188) => ({ name, type: 'blob', mode, object: blob(text, more) });
const folder = (name: string, entries: object[], oid?: string) => ({ name, type: 'tree', mode: 16384, ...(oid && { oid }), object: { entries } });
const SKILL = '---\nname: forecast\ndescription: Makes up a forecast.\nmetadata:\n  category: Analyse\n---\n\n# Forecast\n';

/** The library's folder of skills, as the listing question gets it. */
const LISTED = {
  entries: [
    folder('forecast', [file('SKILL.md', SKILL), { name: 'scripts', type: 'tree', mode: 16384, object: {} }], tree(1)),
    { name: 'README.md', type: 'blob', mode: 33188, oid: tree(2), object: {} },
    folder('..', [file('SKILL.md', SKILL)], tree(3)),
    folder('huge', [file('SKILL.md', null, { isTruncated: true, byteSize: 9_000_000 })], tree(4)),
    folder('empty', [], tree(5)),
    folder('linked', [file('SKILL.md', SKILL, {}, 0o120000)], tree(6)),
  ],
};

/** One skill's folder, as the question for one skill gets it. */
const FORECAST = {
  entries: [
    file('SKILL.md', SKILL),
    folder('scripts', [file('run.py', 'print("made up")\r\n'), file('logo.png', null, { isBinary: true, byteSize: 10 }), file('shortcut', '../../x', {}, 0o120000)]),
    { name: 'vendor', type: 'commit', mode: 0o160000, object: null },
    file('.DS_Store', 'x'),
  ],
};

function library(answers: Record<string, unknown> = {}, status?: number) {
  const respond = ({ question }: Asked) => {
    if (status) return { status };
    const object = question && question in answers ? answers[question] : question === 'head' ? { __typename: 'Commit', oid: COMMIT } : question === 'skills' ? LISTED : FORECAST;
    return { body: { data: { repository: { object } } } };
  };
  const { fetch, asked } = fakeGitHub(respond, WHERE.name);
  const refused: string[] = [];
  const access: Access = { token: async () => 'made-up-token-0000', fetch, refused: (m) => refused.push(m) };
  return { lib: new SkillLibrary(access, WHERE), asked, refused };
}

test('skill library: read at one commit, each skill with its SKILL.md and Git’s name for its folder', async () => {
  const { lib, asked } = library();
  const listing = await lib.list(signal());
  assert.equal(listing.commit, COMMIT);
  // Not a folder, a name that is not a skill's, no SKILL.md, or one that is a link: left out. Too big to read: no text.
  assert.deepEqual(
    listing.skills.map((k) => [k.id, k.text?.slice(0, 3) ?? null, k.tree]),
    [
      ['forecast', '---', tree(1)],
      ['huge', null, tree(4)],
    ],
  );
  assert.deepEqual(
    asked.map((a) => [a.question, a.about.expression, a.about.owner, a.about.name]),
    [
      ['head', 'main', 'example-org', 'made-up-skills'],
      ['skills', `${COMMIT}:skills`, 'example-org', 'made-up-skills'],
    ],
  );
  assert.equal(lib.repo, 'example-org/made-up-skills');
  assert.equal(`${LIBRARY.owner}/${LIBRARY.name}`, new SkillLibrary({ token: async () => '', fetch: async () => new Response() }).repo);
  // Its rows are offered after the team's, each with its category, and none once the project has it.
  const rows = skillRows({ project: [], personal: [], team: [], library: [], github: listing.skills, offered: [], overrides: {} });
  assert.deepEqual(rows.map((r) => [r.place, r.id, r.category, r.state]), [['github', 'forecast', 'Analyse', 'notAdded'], ['github', 'huge', null, 'notAdded']]);
  assert.equal(skillRows({ project: [{ id: 'forecast', text: SKILL }], personal: [], team: [], library: [], github: listing.skills, offered: [], overrides: {} }).filter((r) => r.place === 'github').length, 1);
});

test('skill library: a skill switched on from a team folder before 0.14.0 shows once, in its category, and is not offered again from GitHub', () => {
  const [a, b] = ['a', 'b'].map((x) => x.repeat(64)) as [string, string];
  const before = JSON.stringify({ from: 'library', id: 'forecast', hash: a });
  for (const [hash, drift] of [[a, 'same'], [b, 'changed']] as const) {
    const rows = skillRows({ project: [{ id: 'forecast', text: SKILL, origin: before, hash }], personal: [], team: [], library: [], github: [{ id: 'forecast', text: SKILL }], offered: [], overrides: {} });
    // Copied, so not Directly installed; the team folder is no longer read, so it is never newer, and GitHub's is not offered beside it.
    assert.deepEqual(rows.map((r) => [r.place, r.id, r.category, r.copied, r.drift, r.state]), [['project', 'forecast', 'Analyse', 'library', drift, 'on']]);
  }
});

test('skill library: none at all is no failure, and a branch it does not have, a refusal or no sign-in each say why', async () => {
  assert.deepEqual((await library({ skills: null }).lib.list(signal())).skills, []);
  await assert.rejects(library({ head: null }).lib.list(signal()), (e: unknown) => e instanceof ProviderError && e.failure === 'notFound' && /has no branch “main”/.test(e.message));
  const out = library({}, 401);
  await assert.rejects(out.lib.list(signal()), (e: unknown) => e instanceof ProviderError && e.failure === 'signedOut');
  assert.equal(out.refused.length, 1);
  await assert.rejects(library({}, 403).lib.list(signal()), (e: unknown) => e instanceof ProviderError && e.failure === 'denied');
});

test('skill library: one skill’s text files are fetched at the commit it was listed at; the rest is named, not taken', async () => {
  const { lib, asked } = library();
  const got = await lib.skill(COMMIT, 'forecast', signal());
  assert.deepEqual(got.files.map((f) => f.path), ['SKILL.md', 'scripts/run.py']);
  assert.deepEqual(got.left, ['scripts/logo.png', 'scripts/shortcut (a link)', 'vendor (another repository)']);
  assert.equal(asked[0]!.about.expression, `${COMMIT}:skills/forecast`);
  // Nothing is asked for a commit or a skill that is not one.
  for (const [commit, id] of [['main', 'forecast'], [COMMIT, '../x'], [COMMIT, 'a/b']] as const) {
    const fresh = library();
    await assert.rejects(fresh.lib.skill(commit, id, signal()));
    assert.equal(fresh.asked.length, 0, `${commit} ${id}`);
  }
});

test('skill library: a name that could lead out of the folder, a file not read whole or a folder too deep refuses the whole skill', () => {
  const refused = (entries: object[] | null, why: RegExp) =>
    assert.throws(() => filesOf(entries && { entries }, 'forecast'), (e: unknown) => e instanceof ProviderError && /^The skill “forecast” was not copied: /.test(e.message) && why.test(e.message));
  for (const name of ['..', '.', 'a/b', 'a\\b', 'C:', 'tab\there']) refused([file('SKILL.md', SKILL), folder('scripts', [file(name, 'x')])], /could lead out of its folder/);
  refused([file('SKILL.md', SKILL), folder('a', [folder('b', [folder('c', [{ name: 'd', type: 'tree', mode: 16384 }])])])], /a\/b\/c\/d is deeper/);
  refused([file('SKILL.md', SKILL), file('big.md', null, { isTruncated: true })], /big\.md could not be read whole/);
  refused([file('notes.md', 'x')], /has no SKILL\.md/);
  refused(null, /has no such skill/);
  refused([file('SKILL.md', SKILL), ...Array.from({ length: 400 }, (_, i) => file(`f${i}.md`, 'x'))], /far larger than expected/);
});

test('skill library: a fetched skill is written to a folder of its own, copied with a note of the repository, commit and folder, and told apart once either changes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'at-library-'));
  try {
    const { lib } = library();
    const got = await lib.skill(COMMIT, 'forecast', signal());
    const staged = join(root, 'staged', 'forecast');
    await stageSkill(got.files, staged);
    assert.deepEqual(readdirSync(staged).sort(), ['SKILL.md', 'scripts']);
    await assert.rejects(stageSkill(got.files, staged), 'nothing already there is written over');
    // A path that would lead out is refused before anything is written.
    for (const path of ['../out.md', 'a/../../out.md', '/out.md', 'a\\..\\out.md']) {
      const at = join(root, 'bad', String(path.length));
      await assert.rejects(stageSkill([{ path: 'SKILL.md', text: 'x' }, { path, text: 'x' }], at), /would lead out/, path);
      assert.ok(!existsSync(at), path);
    }
    assert.ok(!existsSync(join(root, 'out.md')));

    const to = join(root, 'project', '.claude', 'skills', 'forecast');
    const where = { from: 'github', id: 'forecast', repo: lib.repo, commit: COMMIT, tree: tree(1) } as const;
    await copySkill(staged, to, where);
    const origin = readOrigin(readFileSync(join(to, ORIGIN_FILE), 'utf8'));
    assert.deepEqual(origin, { ...where, hash: await hashSkill(staged) });
    // An old note from a library in a team folder is not taken for one from GitHub.
    assert.equal(readOrigin(JSON.stringify({ ...where, hash: origin!.hash, tree: undefined })), null);
    assert.equal(readOrigin(JSON.stringify({ ...where, hash: origin!.hash, repo: '../x' })), null);
    assert.ok(readOrigin(JSON.stringify({ from: 'library', id: 'forecast', hash: origin!.hash }))?.tree === undefined);

    // Behind is told by Git's name for the folder there; changed here by what the files here are.
    const mine = await hashSkill(to);
    assert.equal(driftOf(origin!, mine, tree(1)), 'same');
    assert.equal(driftOf(origin!, mine, tree(9)), 'newer');
    assert.equal(driftOf(origin!, mine, null), 'same', 'no longer in the library, and unchanged here');
    rmSync(join(to, 'scripts', 'run.py'));
    assert.equal(driftOf(origin!, await hashSkill(to), tree(1)), 'changed');
    assert.equal(driftOf(origin!, await hashSkill(to), tree(9)), 'both');
    // Brought up to date from a fresh fetch, the note names the new commit and folder.
    await replaceSkill(staged, to, { ...where, tree: tree(9) });
    assert.equal(driftOf(readOrigin(readFileSync(join(to, ORIGIN_FILE), 'utf8'))!, await hashSkill(to), tree(9)), 'same');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The library is public, so it is read as anyone may read it: no sign-in, two questions of GitHub's API, then files.
const OPEN_FILES = (): Files => ({
  'forecast/SKILL.md': SKILL,
  'forecast/scripts/run.py': 'print("made up")\r\n',
  'forecast/scripts/logo.png': new Uint8Array([137, 80, 78, 71, 0, 1]),
  'forecast/.DS_Store': 'x',
  'chart/SKILL.md': SKILL.replace('forecast', 'chart'),
  'README.md': 'Not a skill.',
  'notes/readme.md': 'A folder with no SKILL.md.',
});
const made = (n: number) => `${n}`.padStart(40, 'b');
const EXTRA = [
  { path: 'linked', mode: '040000', type: 'tree', sha: made(1) },
  { path: 'linked/SKILL.md', mode: '120000', type: 'blob', sha: made(2), size: 9 },
  { path: 'bad name', mode: '040000', type: 'tree', sha: made(3) },
  { path: 'bad name/SKILL.md', mode: '100644', type: 'blob', sha: made(4), size: 9 },
  { path: 'huge', mode: '040000', type: 'tree', sha: made(5) },
  { path: 'huge/SKILL.md', mode: '100644', type: 'blob', sha: made(6), size: MAX_SKILL_CHARS + 1 },
  { path: 'forecast/shortcut', mode: '120000', type: 'blob', sha: made(7), size: 8 },
  { path: 'forecast/vendor', mode: '160000', type: 'commit', sha: made(8) },
];

function openLibrary(files: () => Files | null = OPEN_FILES, answer?: (url: string) => { status?: number; headers?: Record<string, string>; body?: unknown } | Error | undefined) {
  const texts = new Map<string, string | null>();
  const { fetch, asked } = fakeOpenGitHub(WHERE, files, { extra: EXTRA, answer: answer && ((a) => answer(a.url)) });
  return { lib: new OpenLibrary(fetch, texts, WHERE), asked, texts };
}

test('skill library, with no sign-in: every skill at one commit, with its SKILL.md and Git’s name for its folder; reading again fetches only what changed', async () => {
  let files = OPEN_FILES();
  const { lib, asked } = openLibrary(() => files);
  const listing = await lib.list(signal());
  assert.equal(lib.repo, 'example-org/made-up-skills');
  assert.match(listing.commit, /^[0-9a-f]{40}$/);
  // A folder holding a SKILL.md that is a file, with a name a skill may have; one too large to show is listed without its text.
  assert.deepEqual(listing.skills.map((k) => [k.id, k.text?.split('\n')[1] ?? null]), [['chart', 'name: chart'], ['forecast', 'name: forecast'], ['huge', null]]);
  assert.ok(listing.skills.every((k) => /^[0-9a-f]{40}$/.test(k.tree)));
  // Two questions of GitHub's API, then each SKILL.md from where GitHub serves files. Never a sign-in.
  const api = `https://api.github.com/repos/example-org/made-up-skills/`;
  const raw = `https://raw.githubusercontent.com/example-org/made-up-skills/${listing.commit}/skills/`;
  assert.deepEqual(asked.map((a) => a.url), [`${api}commits/main`, `${api}git/trees/${listing.commit}:skills?recursive=1`, `${raw}chart/SKILL.md`, `${raw}forecast/SKILL.md`]);
  assert.ok(asked.every((a) => a.headers['User-Agent'] === 'AI-Transformation' && !Object.keys(a.headers).some((h) => /authori[sz]ation|cookie/i.test(h))));
  // Read again: nothing changed, so no file is fetched; one changed, so only it is.
  asked.length = 0;
  await lib.list(signal());
  assert.equal(asked.length, 2);
  files = { ...files, 'chart/SKILL.md': `${files['chart/SKILL.md']}\nMore.\n` };
  asked.length = 0;
  const again = await lib.list(signal());
  assert.deepEqual(asked.map((a) => a.url.split('/').slice(-2).join('/')), ['commits/main', `trees/${again.commit}:skills?recursive=1`, 'chart/SKILL.md']);
  assert.notEqual(again.commit, listing.commit);
  assert.notEqual(again.skills[0]!.tree, listing.skills[0]!.tree);
  assert.equal(again.skills[1]!.tree, listing.skills[1]!.tree);
});

test('skill library, with no sign-in: read for a few skills, every skill is listed and only the text of those is fetched', async () => {
  const { lib, asked } = openLibrary(OPEN_FILES);
  const listing = await lib.list(signal(), new Set(['forecast', 'not-there']));
  assert.deepEqual(listing.skills.map((k) => [k.id, k.text?.split('\n')[1] ?? null]), [['chart', null], ['forecast', 'name: forecast'], ['huge', null]]);
  assert.deepEqual(asked.map((a) => a.url.split('/').slice(-2).join('/')), ['commits/main', `trees/${listing.commit}:skills?recursive=1`, 'forecast/SKILL.md']);
  assert.ok((await lib.skill(listing, 'chart', signal())).files.length, 'one whose text was not fetched can still be');
});

test('skill library, with no sign-in: one skill’s text files are fetched at its commit with no more of GitHub’s API; the rest is named, not taken', async () => {
  const { lib, asked } = openLibrary();
  const listing = await lib.list(signal());
  asked.length = 0;
  const { files, left } = await lib.skill(listing, 'forecast', signal());
  assert.deepEqual(files, [
    { path: 'SKILL.md', text: SKILL },
    { path: 'scripts/run.py', text: 'print("made up")\r\n' },
  ]);
  assert.deepEqual(left.sort(), ['scripts/logo.png', 'shortcut (a link)', 'vendor (another repository)']);
  assert.ok(asked.every((a) => a.url.startsWith(`https://raw.githubusercontent.com/example-org/made-up-skills/${listing.commit}/skills/forecast/`)));
  await assert.rejects(lib.skill(listing, 'nothing', signal()), /not one the library can be asked for/);
  await assert.rejects(lib.skill({ ...listing, commit: 'main' }, 'forecast', signal()), /not one the library can be asked for/);
});

test('skill library, with no sign-in: a name that could lead out, a skill far too large, a file other than Git names, or a list cut short refuses it', async () => {
  const entry = (path: string, size = 10, more: Partial<Entry> = {}): Entry => ({ path, mode: '100644', type: 'blob', sha: made(9), size, ...more });
  for (const bad of ['../x', 'a/../../x', 'C:x', 'a\\b']) assert.throws(() => choose([entry('SKILL.md'), entry(bad)], 'forecast'), /could lead out of its folder/, bad);
  assert.throws(() => choose([entry('SKILL.md'), entry('data.bin', MAX_SKILL_BYTES)], 'forecast'), /far larger than expected/);
  assert.throws(() => choose([entry('SKILL.md', 10, { size: null } as Partial<Entry>)], 'forecast'), /far larger than expected/);
  assert.throws(() => choose([entry('run.py')], 'forecast'), /has no SKILL.md/);
  assert.throws(() => choose([entry('SKILL.md'), entry('odd', 1, { type: 'tag' })], 'forecast'), /something unexpected/);
  assert.throws(() => treeOf({ tree: [], truncated: true }), /far larger than expected/);
  assert.throws(() => treeOf({ message: 'Not Found' }), /does not understand/);
  // What GitHub serves must be the file Git names, or nothing is taken.
  const { lib } = openLibrary(OPEN_FILES, (url) => (url.endsWith('/chart/SKILL.md') ? { body: 'Something else.' } : undefined));
  await assert.rejects(lib.list(signal()), /GitHub sent something other than chart\/SKILL.md/);
});

test('skill library, with no sign-in: too many requests, a library no longer public, no connection or a redirect each say why', async () => {
  const fails = async (answer: Parameters<typeof openLibrary>[1], files: () => Files | null = OPEN_FILES) => {
    const { lib } = openLibrary(files, answer);
    try {
      await lib.list(signal());
    } catch (err) {
      assert.ok(err instanceof ProviderError);
      return [err.failure, err.message];
    }
    assert.fail('it was read');
  };
  const [busy, why] = await fails(() => ({ status: 403, headers: { 'x-ratelimit-remaining': '0' } }));
  assert.equal(busy, 'busy');
  assert.match(why!, /too many requests from this computer without a sign-in.*connect to GitHub/);
  assert.equal((await fails((url) => (url.startsWith('https://raw') ? { status: 429 } : undefined)))[0], 'busy');
  assert.deepEqual(await fails(undefined, () => null), ['notFound', 'The skills library is not public on GitHub now, or has moved.']);
  assert.equal((await fails(() => ({ status: 401 })))[0], 'notFound');
  assert.equal((await fails(() => new TypeError('fetch failed')))[0], 'offline');
  assert.equal((await fails(() => ({ status: 302, headers: { location: 'https://example.com/' } })))[0], 'unexpected');
  assert.equal((await fails((url) => (url.endsWith('/commits/main') ? { body: 'not a commit' } : undefined)))[0], 'unexpected');
});

test('skill library: a copy of one of AI Transformation’s own skills, from before they moved to the library, is listed under the library’s category, once', () => {
  const hash = 'a'.repeat(64);
  const before = JSON.stringify({ from: 'offered', id: 'forecast', hash });
  const rows = skillRows({
    project: [{ id: 'forecast', text: SKILL.replace('Analyse', 'Delivery'), origin: before, hash }],
    personal: [],
    team: [],
    library: [],
    github: [{ id: 'forecast', text: SKILL.replace('Analyse', 'AI Transformation') }],
    offered: [],
    overrides: {},
  });
  assert.deepEqual(rows.map((r) => [r.place, r.id, r.category, r.copied, r.state]), [['project', 'forecast', 'AI Transformation', 'offered', 'on']]);
  // With the library not read, it keeps its own.
  const alone = skillRows({ project: [{ id: 'forecast', text: SKILL.replace('Analyse', 'Delivery'), origin: before, hash }], personal: [], team: [], library: [], offered: [], overrides: {} });
  assert.equal(alone[0]!.category, 'Delivery');
});
