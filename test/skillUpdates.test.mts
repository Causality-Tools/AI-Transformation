// Keeping a project's copied skills up to date: what is asked when a project opens, what the person is told, and what
// an update writes and leaves alone. Real files in a temporary folder, a made-up library, and a stand-in for VS Code.

import './withVscode.mts';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, afterEach, beforeEach, test } from 'node:test';
import type * as vscode from 'vscode';
import { LIBRARY, OpenLibrary } from '../src/studio/skillLibrary.mts';
import { copySkill, stageSkill } from '../src/studio/skillFiles.mts';
import { ORIGIN_FILE, readOrigin } from '../src/studio/skills.mts';
import type { GitHubAccounts } from '../src/studio/githubAccounts.mts';
import type { ProjectSource } from '../src/studio/projectSource.mts';
import { EventEmitter, forget, person, seen, shown } from './fakeVscode.mts';
import { fakeOpenGitHub, type Fetched, type Files } from './fakeGitHub.mts';

const { SkillSource, SKILL_SCHEME } = await import('../src/studio/skillSource.mts');

const md = (name: string, version: string, more = '') => `---\nname: ${name}\ndescription: Does ${name}.\nmetadata:\n  category: Made up\n  version: "${version}"\n---\n\n# ${name}\n${more}`;
const FIRST: Files = {
  'tally/SKILL.md': md('tally', '0.1'),
  'tally/scripts/tally.py': 'import sys\n# --in <folder>  --all\n',
  'chart/SKILL.md': md('chart', '0.1'),
  'chart/references/old.md': 'Old.\n',
  'review/SKILL.md': md('review', '0.1'),
  'unused/SKILL.md': md('unused', '0.1'),
};
const SECOND: Files = {
  ...FIRST,
  'tally/SKILL.md': md('tally', '0.2', '\nCounts by group.\n'),
  'tally/scripts/tally.py': 'import sys\n# --in <folder>  --by <column>\n',
  'chart/SKILL.md': md('chart', '0.3'),
  'chart/references/new.md': 'New.\n',
  'review/SKILL.md': md('review', '0.2'),
};
delete SECOND['chart/references/old.md'];

const realFetch = globalThis.fetch;
const realHome = process.env.CLAUDE_CONFIG_DIR;
let root: string;
let files: Files;
let asked: Fetched[];
let answer: (one: Fetched) => { status?: number } | Error | undefined;
let sources: InstanceType<typeof SkillSource>[];

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'at-updates-')));
  process.env.CLAUDE_CONFIG_DIR = join(root, 'mine');
  files = FIRST;
  answer = () => undefined;
  sources = [];
  forget();
  const github = fakeOpenGitHub(LIBRARY, () => files, { answer: (one) => answer(one) });
  asked = github.asked;
  globalThis.fetch = github.fetch as typeof fetch;
});
afterEach(() => {
  for (const s of sources) s.dispose();
  rmSync(root, { recursive: true, force: true });
});
after(() => {
  globalThis.fetch = realFetch;
  if (realHome === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = realHome;
});

const at = (id: string, ...path: string[]) => join(root, 'project', '.claude', 'skills', id, ...path);
const read = (id: string, ...path: string[]) => readFileSync(at(id, ...path), 'utf8');

/** Copies skills of the library as it is now into the project, as switching them on does. */
async function copied(...ids: string[]): Promise<void> {
  const library = new OpenLibrary(globalThis.fetch as never);
  const signal = new AbortController().signal;
  const listing = await library.list(signal);
  for (const id of ids) {
    const from = join(root, 'staged', listing.commit, id);
    await stageSkill((await library.skill(listing, id, signal)).files, from);
    mkdirSync(dirname(at(id)), { recursive: true });
    await copySkill(from, at(id), { from: 'github', id, repo: library.repo, commit: listing.commit, tree: listing.skills.find((k) => k.id === id)!.tree });
  }
  asked.length = 0;
}

/** VS Code's memory of a workspace, kept from one opening to the next. */
const memory = () => {
  const kept = new Map<string, unknown>();
  return { get: (key: string) => kept.get(key), update: async (key: string, x: unknown) => void kept.set(key, x), keys: () => [...kept.keys()] } as unknown as vscode.Memento;
};
/** Opens the project in a window of its own: its file is found a moment later, as in VS Code. */
function open(kept = memory(), classification = 'internal') {
  mkdirSync(join(root, 'project'), { recursive: true });
  const changed = new EventEmitter<void>();
  const project = { found: { status: 'reading' } as unknown, onDidChange: changed.event };
  const github = { state: () => ({ status: 'out', note: null, turn: 0 }), access: () => undefined, onDidChange: new EventEmitter<void>().event };
  const uri = (path: string) => ({ fsPath: path }) as vscode.Uri;
  const source = new SkillSource(project as unknown as ProjectSource, uri(join(root, 'extension')), kept, github as unknown as GitHubAccounts, uri(join(root, 'storage')));
  sources.push(source);
  project.found = { status: 'ready', folder: join(root, 'project'), project: { displayName: 'Made up', classification } };
  changed.fire();
  return source;
}
const until = async (what: () => unknown, why: string) => {
  for (let i = 0; i < 400; i++) {
    if (what()) return;
    await new Promise((done) => setTimeout(done, 5));
  }
  assert.fail(`${why}: ${JSON.stringify({ said: seen.said, asked: asked.map((a) => a.url) }, null, 1)}`);
};
const pause = () => new Promise((done) => setTimeout(done, 60));
const row = (source: InstanceType<typeof SkillSource>, id: string) => source.state().rows.find((r) => r.place === 'project' && r.id === id);
const paths = () => asked.map((a) => a.url.replace(/^https:\/\/[^/]+\/(?:repos\/)?Causality-Tools\/Agentic-Skills-Library\//, '').replace(/[0-9a-f]{40}/, '*'));

test('skill updates: opening a project says which of its skills are newer, asking GitHub only about those it has', async () => {
  await copied('tally', 'review');
  files = SECOND;
  open();
  await until(() => seen.said.length, 'nothing was said');
  assert.deepEqual(seen.said, [
    { kind: 'info', text: '2 skills of this project have newer versions in the skills library: review (0.1 to 0.2), tally (0.1 to 0.2).', modal: false, detail: '', buttons: ['Update All', 'See What Changed'] },
  ]);
  assert.deepEqual(paths().sort(), ['*/skills/review/SKILL.md', '*/skills/tally/SKILL.md', 'commits/main', 'git/trees/*:skills?recursive=1', '*/skills/review/SKILL.md', '*/skills/tally/SKILL.md', '*/skills/tally/scripts/tally.py'].sort());
  assert.equal(read('tally', 'SKILL.md'), FIRST['tally/SKILL.md'], 'nothing is written without a yes');
});

test('skill updates: nothing is asked of GitHub on opening for a project with no copies, a restricted one, or with the setting off', async () => {
  open();
  await pause();
  mkdirSync(at('own'), { recursive: true });
  writeFileSync(at('own', 'SKILL.md'), md('own', '1'));
  open();
  await pause();
  assert.deepEqual([paths(), seen.said], [[], []], 'asked for a project with no copies');
  await copied('tally');
  files = SECOND;
  open(memory(), 'restricted');
  person.settings = { 'aiTransformation.skills.tellWhenNewer': false };
  const quiet = open();
  await pause();
  assert.deepEqual([paths(), seen.said], [[], []]);
  // With the setting off the page still shows it, once the Studio asks.
  quiet.state();
  await until(() => row(quiet, 'tally')?.change, 'the page does not show it');
  assert.deepEqual(seen.said, []);
});

test('skill updates: each newer version is told once, and again only if nobody answered or a newer one comes', async () => {
  await copied('tally');
  open();
  await until(() => paths().length >= 3, 'the library was not read');
  await pause();
  assert.equal(seen.said.length, 0, 'nothing is newer');

  files = SECOND;
  const kept = memory();
  person.answer = () => new Promise(() => {});
  open(kept);
  await until(() => seen.said.length === 1, 'not told');
  person.answer = () => undefined;
  open(kept);
  await until(() => seen.said.length === 2, 'not told again, though nobody answered');
  await pause();
  const third = open(kept);
  await until(() => third.state().library.status === 'ready' && row(third, 'tally')?.change, 'not read');
  await pause();
  assert.equal(seen.said.length, 2, 'told again of the same version');
  files = { ...SECOND, 'tally/SKILL.md': md('tally', '0.3') };
  open(kept);
  await until(() => seen.said.length === 3, 'not told of the next version');
  assert.match(seen.said[2]!.text, /^A skill of this project has a newer version in the skills library: tally \(0\.1 to 0\.3\)\.$/);
  assert.deepEqual(seen.said[2]!.buttons, ['Update', 'See What Changed']);
});

test('skill updates: the Studio then reads the whole library, and says what changed in each', async () => {
  await copied('tally', 'chart');
  files = SECOND;
  person.answer = (said) => said.buttons.at(-1);
  const source = open();
  await until(() => seen.ran.length, 'the page was not opened');
  assert.deepEqual(seen.ran, [{ command: 'aiTransformation.openSkills', args: [] }]);
  assert.deepEqual(source.state().rows.map((r) => [r.place, r.id]), [['project', 'chart'], ['project', 'tally']], 'one not fetched yet is not offered with nothing said of it');
  await until(() => source.state().rows.some((r) => r.id === 'unused') && row(source, 'chart')?.change, 'the library was not read whole');
  assert.equal(source.state().rows.find((r) => r.id === 'unused')!.description, 'Does unused.');
  assert.deepEqual(row(source, 'tally')!.change, {
    from: '0.1',
    to: '0.2',
    files: [{ path: 'SKILL.md', how: 'changed' }, { path: 'scripts/tally.py', how: 'changed' }],
    more: 0,
    commands: { added: ['tally.py --by'], removed: ['tally.py --all'] },
  });
  assert.deepEqual(row(source, 'chart')!.change!.files, [{ path: 'SKILL.md', how: 'changed' }, { path: 'references/new.md', how: 'added' }, { path: 'references/old.md', how: 'removed' }]);
  await pause();
  assert.equal(seen.said.length, 1, 'told a second time');

  // Side by side, in VS Code's own comparison: the project's file, and the library's as it is there.
  await source.changes('project', 'chart');
  const [title, resources] = seen.ran.at(-1)!.args as unknown as [string, { scheme: string; path: string; query: string }[][]];
  assert.equal(title, 'chart: here, and newer in the skills library');
  assert.deepEqual(resources.map(([, here, there]) => [here?.path ?? null, there?.path ?? null]), [
    [at('chart', 'SKILL.md'), '/chart/SKILL.md'],
    [null, '/chart/references/new.md'],
    [at('chart', 'references', 'old.md'), null],
  ]);
  const text = (u: unknown) => shown.get(SKILL_SCHEME)!.provideTextDocumentContent(u as never);
  assert.equal(text(resources[0]![2]), SECOND['chart/SKILL.md']);
  assert.equal(text(resources[1]![2]), 'New.\n');
});

test('skill updates: one yes updates every copy that is only newer, and leaves one changed here as it is', async () => {
  await copied('tally', 'chart', 'review');
  // Python leaves this beside a script it has run: it is not a change, and is not taken away.
  mkdirSync(at('tally', 'scripts', '__pycache__'));
  writeFileSync(at('tally', 'scripts', '__pycache__', 'tally.cpython-313.pyc'), 'made up');
  const mine = `${FIRST['review/SKILL.md']}\nOurs.\n`;
  writeFileSync(at('review', 'SKILL.md'), mine);
  files = SECOND;
  const source = open();
  source.state();
  await until(() => row(source, 'tally')?.change && row(source, 'chart')?.change, 'not read');
  assert.deepEqual(['tally', 'chart', 'review'].map((id) => row(source, id)!.drift), ['newer', 'newer', 'both']);
  await pause();
  seen.said.length = 0;

  // No yes, and nothing is written.
  assert.equal(await source.updateAll(), 0);
  assert.equal(read('tally', 'SKILL.md'), FIRST['tally/SKILL.md']);
  assert.equal(seen.said.length, 1);
  const [asks] = seen.said;
  assert.ok(asks!.modal && asks!.text === 'Update 2 skills?' && asks!.buttons.join() === 'Update All');
  assert.ok(asks!.detail.startsWith('chart (0.1 to 0.3), tally (0.1 to 0.2).') && asks!.detail.endsWith('Left as it is, because it was changed here: review.'), asks!.detail);

  // A second press while the first is answered does nothing.
  seen.said.length = 0;
  person.answer = (said) => said.buttons[0];
  assert.deepEqual(await Promise.all([source.updateAll(), source.updateAll()]), [2, 0]);
  assert.equal(read('tally', 'SKILL.md'), SECOND['tally/SKILL.md']);
  assert.equal(read('tally', 'scripts', 'tally.py'), SECOND['tally/scripts/tally.py']);
  assert.ok(existsSync(at('chart', 'references', 'new.md')) && !existsSync(at('chart', 'references', 'old.md')));
  assert.ok(existsSync(at('tally', 'scripts', '__pycache__', 'tally.cpython-313.pyc')));
  assert.equal(read('review', 'SKILL.md'), mine);
  assert.deepEqual(['tally', 'chart', 'review'].map((id) => row(source, id)!.drift), ['same', 'same', 'both']);
  assert.ok(readOrigin(read('tally', ORIGIN_FILE)));

  // The commands of one changed: Claude Code is opened with a request to find the pages that name them, for the person to send.
  await until(() => seen.opened.length, 'Claude Code was not opened');
  assert.deepEqual(seen.said.map((s) => [s.modal, s.text, s.buttons]), [
    [true, 'Update 2 skills?', ['Update All']],
    [false, '2 skills are up to date: chart, tally. The commands of tally changed, so pages of this project that name them may be out of date.', ['Find Pages with Claude']],
  ]);
  const prompt = new URL(seen.opened[0]!).searchParams.get('prompt')!;
  for (const part of ['"tally", in .claude/skills/tally, 0.1 to 0.2. No longer there: tally.py --all. New: tally.py --by.', 'Keep to this project\'s rules on what may be opened', 'Change nothing until I say so']) assert.ok(prompt.includes(part), prompt);
  assert.ok(!prompt.includes('chart') && !prompt.includes(root));

  seen.said.length = 0;
  assert.equal(await source.updateAll(), 0);
  assert.deepEqual(seen.said.map((s) => s.text), ['No skill of this project can be updated now.']);
});

test('skill updates: one that cannot be fetched, or changed meanwhile, is named and left; the others are updated', async () => {
  await copied('tally', 'chart', 'review');
  files = SECOND;
  const source = open();
  source.state();
  await until(() => ['tally', 'chart', 'review'].every((id) => row(source, id)?.change), 'not read');
  await pause();
  seen.said.length = 0;
  answer = (one) => (one.url.endsWith('/chart/references/new.md') ? { status: 500 } : undefined);
  person.answer = (said) => {
    // Edited while the question was open.
    if (said.modal) writeFileSync(at('review', 'SKILL.md'), 'Edited meanwhile.\n');
    return said.modal ? said.buttons[0] : undefined;
  };
  assert.equal(await source.updateAll(), 1);
  assert.equal(read('tally', 'SKILL.md'), SECOND['tally/SKILL.md']);
  assert.equal(read('chart', 'SKILL.md'), FIRST['chart/SKILL.md']);
  assert.ok(existsSync(at('chart', 'references', 'old.md')));
  assert.equal(read('review', 'SKILL.md'), 'Edited meanwhile.\n');
  const error = seen.said.find((s) => s.kind === 'error')!;
  assert.match(error.text, /^2 skills were left as they were\. chart: .+ review: it has changed since the table was read\.$/);
  assert.ok(!error.text.includes(root));
});

test('skill updates: one skill is updated by itself, and the pages are offered only if its commands changed', async () => {
  await copied('tally', 'chart');
  files = SECOND;
  const source = open();
  source.state();
  await until(() => row(source, 'tally')?.change && row(source, 'chart')?.change, 'not read');
  await pause();
  seen.said.length = 0;
  person.answer = (said) => (said.modal ? said.buttons[0] : undefined);
  assert.equal(await source.update('project', 'chart'), true);
  // Update All with one left asks as its own Update does.
  assert.equal(await source.updateAll(), 1);
  assert.deepEqual(seen.said.map((s) => [s.modal, s.text, s.buttons]), [
    [true, 'Update the skill “chart”, 0.1 to 0.3, from the skills library?', ['Update']],
    [false, 'The skill “chart” is up to date.', []],
    [true, 'Update the skill “tally”, 0.1 to 0.2, from the skills library?', ['Update']],
    [false, 'The skill “tally” is up to date. Its commands changed, so pages of this project that name them may be out of date.', ['Find Pages with Claude']],
  ]);
  assert.deepEqual(seen.opened, []);
});

test('skill updates: with no connection, opening a project says nothing, and the page says why', async () => {
  await copied('tally');
  answer = () => new Error('no network');
  const source = open();
  await until(() => paths().length, 'not asked');
  await pause();
  assert.deepEqual(seen.said, []);
  await until(() => source.state().library.status === 'failed', 'not said on the page');
  assert.equal(row(source, 'tally')!.drift, 'same');
});
