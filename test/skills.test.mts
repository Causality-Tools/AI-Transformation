import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { overviewState } from '../src/studio/overview.mts';
import { PROTOCOL_VERSION, parseToExtension, parseToWebview } from '../src/studio/protocol.mts';
import { MAX_CHANGED, MAX_PER_PLACE, NO_LIBRARY, changeOf, commandsSaid, compareRequest, filesSaid, newerNotice, pagesRequest, versionOf, versions, type SkillFile, createRequest, driftOf, improveRequest, matches, shortly, originText, overridesOf, readOrigin, readSkill, skillRows, switched, switchTo, withOverride, type Found } from '../src/studio/skills.mts';
import { copySkill, hashSkill, replaceSkill, skillTexts } from '../src/studio/skillFiles.mts';
import { claudeLink } from '../src/studio/teamBrief.mts';

const skill = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;
const found = (id: string, text: string | null = skill(id, `Does ${id}.`)): Found => ({ id, text });
const rows = (over: Partial<Parameters<typeof skillRows>[0]> = {}) => skillRows({ project: [], personal: [], team: [], library: [], offered: [], overrides: {}, ...over });

test('skills: the name and description are read from the top of SKILL.md, plain, quoted or folded', () => {
  assert.deepEqual(readSkill(skill('wiki-page', 'Edits a wiki page.')), { name: 'wiki-page', description: 'Edits a wiki page.', category: null });
  assert.deepEqual(readSkill('---\r\nname: "a-b"\r\ndescription: \'It\'\'s quoted\'\r\n---  \r\nbody'), { name: 'a-b', description: "It's quoted", category: null });
  assert.deepEqual(readSkill('---\nname: x\ndescription: >\n  Folded over\n  two lines.\nallowed-tools: Read\n---\n'), { name: 'x', description: 'Folded over two lines.', category: null });
  assert.deepEqual(readSkill('---\ndescription: Runs on\n  to the next line.\n---\n'), { name: null, description: 'Runs on to the next line.', category: null });
  for (const bad of [null, '', 'no front matter', '---\nname: x\n', '---\nname: ../up\n---\n']) assert.equal(readSkill(bad).name, null, String(bad));
  assert.equal(readSkill(`---\ndescription: ${'x'.repeat(5000)}\n---\n`).description!.length, 1000);
});

test('skills: the person’s own skill of a name is used in place of the project’s, as Claude Code does', () => {
  const r = rows({ project: [found('review'), found('deploy')], personal: [found('review', skill('review', 'Mine.'))] });
  assert.deepEqual(r.map((x) => [x.place, x.id, x.usedInstead]), [['project', 'review', true], ['project', 'deploy', false], ['personal', 'review', false]]);
  assert.equal(r[2]!.description, 'Mine.');
});

test('skills: one to add is listed once, and not once the project has it by folder or by name', () => {
  const r = rows({
    project: [found('local', skill('wiki-page', 'Renamed here.'))],
    team: [found('backlog'), found('shared')],
    offered: [found('backlog'), found('wiki-page'), found('local'), found('pull-request-review')],
  });
  assert.deepEqual(r.map((x) => [x.place, x.id, x.state]), [
    ['project', 'local', 'on'],
    ['team', 'backlog', 'notAdded'],
    ['team', 'shared', 'notAdded'],
    ['offered', 'pull-request-review', 'notAdded'],
  ]);
});

test('skills: the switches are read by name, the local settings winning over the shared', () => {
  const read = overridesOf('{"skillOverrides":{"a":"off","b":"off","c":"name-only"}}', '{"permissions":{},"skillOverrides":{"b":"on"}}');
  assert.ok('overrides' in read);
  const r = rows({ project: [found('a'), found('b'), found('c'), found('d')], overrides: read.overrides });
  assert.deepEqual(r.map((x) => [x.id, x.state, x.setting]), [['a', 'off', null], ['b', 'on', null], ['c', 'limited', 'name-only'], ['d', 'on', null]]);
  assert.deepEqual(overridesOf(null, null), { overrides: {} });
  assert.ok('problem' in overridesOf(null, '{ not json'));
  assert.ok('problem' in overridesOf('{"skillOverrides":["a"]}', null));
});

test('protocol: a skill is named by where it is and its folder, never a path', () => {
  const v = PROTOCOL_VERSION;
  assert.ok(parseToExtension({ v, requestId: 'q1', type: 'skills.create' }));
  assert.ok(parseToExtension({ v, requestId: 'q2', type: 'skills.improve', payload: { place: 'project', id: 'x' } }));
  assert.ok(parseToExtension({ v, requestId: 'r0', type: 'skills.off', payload: { place: 'personal', id: 'deploy' } }));
  assert.deepEqual(parseToExtension({ v, requestId: 'r1', type: 'skills.on', payload: { place: 'offered', id: 'wiki-page' } }), {
    v,
    requestId: 'r1',
    type: 'skills.on',
    payload: { place: 'offered', id: 'wiki-page' },
  });
  // Adding is not its own request: switching on does it.
  assert.equal(parseToExtension({ v, requestId: 'r1', type: 'skills.add', payload: { place: 'offered', id: 'wiki-page' } }), undefined);
  for (const payload of [{ place: 'elsewhere', id: 'x' }, { place: 'project', id: '../x' }, { place: 'project', id: 'a/b' }, { place: 'project' }, { place: 'project', id: 'x', path: '/' }]) {
    assert.equal(parseToExtension({ v, requestId: 'r2', type: 'skills.open', payload }), undefined, JSON.stringify(payload));
  }
});

test('protocol: the Overview accepts the skills table and nothing that strays from its shape', () => {
  const rowsNow = rows({ project: [found('a')], offered: [found('b')] });
  const state = (skills: unknown) => ({ v: PROTOCOL_VERSION, requestId: 's1', type: 'overview.state', payload: { ...overviewState({ wikis: [], workspace: 'w', observedAt: undefined, look: 'dark' }), skills } });
  const library = NO_LIBRARY;
  assert.ok(parseToWebview(state({ status: 'ready', installed: true, rows: rowsNow, problem: null, library })));
  assert.equal(parseToWebview(state({ status: 'ready', installed: true, rows: [{ ...rowsNow[0], id: '../a' }], problem: null, library })), undefined);
  assert.equal(parseToWebview(state({ status: 'ready', installed: true, rows: [{ ...rowsNow[0], path: '/x' }], problem: null, library })), undefined);
  // The skills library says when it was read, or why not, and names no folder or address.
  const at = '2026-12-20T09:00:00.000Z';
  for (const ok of [{ status: 'reading', at: null, problem: null }, { status: 'ready', at, problem: null }, { status: 'failed', at, problem: 'No access.' }]) {
    assert.ok(parseToWebview(state({ status: 'ready', installed: true, rows: rowsNow, problem: null, library: ok })), JSON.stringify(ok));
  }
  for (const bad of [{ status: 'lost', at: null, problem: null }, { status: 'signedOut', at: null, problem: null }, { status: 'ready', at: 'yesterday', problem: null }, { status: 'ready', at, problem: null, url: 'https://x' }, undefined]) {
    assert.equal(parseToWebview(state({ status: 'ready', installed: true, rows: rowsNow, problem: null, library: bad })), undefined, JSON.stringify(bad));
  }
  assert.ok(parseToWebview(state({ status: 'ready', installed: true, rows: [{ ...rowsNow[1], place: 'github', copied: null }], problem: null, library })));
  assert.ok(parseToExtension({ v: PROTOCOL_VERSION, requestId: 'g1', type: 'skills.on', payload: { place: 'github', id: 'forecast' } }));
  assert.ok(parseToExtension({ v: PROTOCOL_VERSION, requestId: 'g2', type: 'skills.refresh' }));
  assert.equal(parseToExtension({ v: PROTOCOL_VERSION, requestId: 'g3', type: 'skills.refresh', payload: { repo: 'x/y' } }), undefined);
});

test('skills: a switch changes only its own line of the local settings, and leaves a file it cannot read alone', () => {
  const was = '{\n  "permissions": { "allow": ["Bash(npm *)"] },\n  "skillOverrides": { "other": "name-only" }\n}\n';
  const off = withOverride(was, 'deploy', 'off');
  assert.ok('text' in off);
  assert.deepEqual(JSON.parse(off.text), { permissions: { allow: ['Bash(npm *)'] }, skillOverrides: { other: 'name-only', deploy: 'off' } });
  const back = withOverride(off.text, 'deploy', null);
  assert.ok('text' in back);
  assert.deepEqual(JSON.parse(back.text), JSON.parse(was));
  const only = withOverride(null, 'deploy', 'off');
  assert.ok('text' in only);
  assert.equal(only.text, '{\n  "skillOverrides": {\n    "deploy": "off"\n  }\n}\n');
  const empty = withOverride(only.text, 'deploy', null);
  assert.ok('text' in empty);
  assert.equal(empty.text, '{}\n');
  for (const bad of ['// a comment\n{}', '[]', '{"skillOverrides":"off"}']) assert.ok('problem' in withOverride(bad, 'deploy', 'off'), bad);
});

test('skills: switching on says "on" locally only when the shared settings would keep the skill off', () => {
  assert.equal(switchTo(true, undefined), 'off');
  assert.equal(switchTo(false, undefined), null);
  assert.equal(switchTo(false, 'on'), null);
  assert.equal(switchTo(false, 'off'), 'on');
  assert.equal(switchTo(false, 'name-only'), 'on');
});

test('skills: the requests to improve or write a skill name the right folder, ask first, and stay short', () => {
  const project = improveRequest({ place: 'project', id: 'wiki-page', name: 'wiki-page' });
  assert.ok(project.includes('.claude/skills/wiki-page/SKILL.md'));
  assert.ok(improveRequest({ place: 'personal', id: 'mine', name: 'mine' }).includes('~/.claude/skills/mine/SKILL.md'));
  assert.ok(improveRequest({ place: 'personal', id: 'mine', name: 'mine' }, '/made/up/claude').includes('/made/up/claude/skills/mine/SKILL.md'));
  const create = createRequest();
  for (const r of [project, create]) {
    assert.match(r, /ask me/);
    assert.match(r, /description that says what the skill does and when to use it/);
    assert.ok(claudeLink('vscode', r).length < 3000, 'the link is long');
  }
  assert.ok(!project.includes('/Users/'));
});

test('skills: the extension ships no skills of its own; AI Transformation’s are in the skills library', () => {
  assert.ok(!existsSync(new URL('../skills/', import.meta.url)));
  assert.ok(!readFileSync(new URL('../.vscodeignore', import.meta.url), 'utf8').includes('skills/'));
});

test('skills: a category comes from metadata at the top of SKILL.md, or a plain category field, and is never guessed', () => {
  assert.equal(readSkill('---\nname: a\ndescription: d\nmetadata:\n  category: Clean data\n  version: "1.2"\n---\n').category, 'Clean data');
  assert.equal(readSkill('---\nname: a\ncategory: "Model & analyse"\n---\n').category, 'Model & analyse');
  assert.equal(readSkill('---\nname: a\ndescription: d\n---\n').category, null);
  assert.equal(readSkill(`---\nmetadata:\n  category: ${'x'.repeat(90)}\n---\n`).category!.length, 40);
});

test('skills: switching off then on again leaves the local settings as they were, whatever the shared ones say', () => {
  const text = (r: ReturnType<typeof switched>) => {
    assert.ok('text' in r);
    return r.text;
  };
  const off = text(switched(null, null, ['deploy'], true));
  assert.equal(text(switched(null, off, ['deploy'], false)), '{}\n');
  const shared = '{"skillOverrides":{"deploy":"off"}}';
  assert.deepEqual(JSON.parse(text(switched(shared, null, ['deploy'], false))), { skillOverrides: { deploy: 'on' } });
  assert.deepEqual(JSON.parse(text(switched(shared, text(switched(shared, null, ['deploy'], false)), ['deploy'], true))), { skillOverrides: { deploy: 'off' } });
  assert.ok('problem' in switched('{ bad', null, ['deploy'], true));
});

test('skills: several switches are one change to the local settings', () => {
  const text = (r: { text: string } | { problem: string }) => ('text' in r ? r.text : assert.fail(r.problem));
  const local = '{"model":"made-up","skillOverrides":{"keep":"name-only"}}';
  const off = text(switched('{"skillOverrides":{"b":"off"}}', local, ['a', 'b', 'c'], true));
  assert.deepEqual(JSON.parse(off), { model: 'made-up', skillOverrides: { keep: 'name-only', a: 'off', b: 'off', c: 'off' } });
  assert.deepEqual(JSON.parse(text(switched('{"skillOverrides":{"b":"off"}}', off, ['a', 'b', 'c'], false))), { model: 'made-up', skillOverrides: { keep: 'name-only', b: 'on' } });
  assert.ok('problem' in switched(null, '{ bad', ['a', 'b'], true));
});

test('protocol: a category switch names the category and nothing else', () => {
  const v = PROTOCOL_VERSION;
  assert.deepEqual(parseToExtension({ v, requestId: 'c1', type: 'skills.allOn', payload: { category: 'Docs & diagrams' } }), { v, requestId: 'c1', type: 'skills.allOn', payload: { category: 'Docs & diagrams' } });
  assert.deepEqual(parseToExtension({ v, requestId: 'c2', type: 'skills.allOff', payload: { category: '' } }), { v, requestId: 'c2', type: 'skills.allOff', payload: { category: '' } });
  for (const payload of [{}, { category: 7 }, { category: 'x'.repeat(41) }, { category: 'a\nb' }, { category: 'Analyse', names: ['deploy'] }, { category: 'Analyse', id: 'deploy' }]) {
    assert.equal(parseToExtension({ v, requestId: 'c3', type: 'skills.allOn', payload }), undefined, JSON.stringify(payload));
  }
});

test('skills: a library\'s skills are offered, after the team\'s and before ours, each listed once', () => {
  const got = rows({ project: [found('have')], team: [found('shared')], library: [found('shared'), found('have'), found('forecast')], offered: [found('forecast'), found('backlog')] });
  assert.deepEqual(got.map((r) => [r.place, r.id, r.state]), [
    ['project', 'have', 'on'],
    ['team', 'shared', 'notAdded'],
    ['library', 'forecast', 'notAdded'],
    ['offered', 'backlog', 'notAdded'],
  ]);
  assert.ok(parseToExtension({ v: PROTOCOL_VERSION, requestId: 'l1', type: 'skills.on', payload: { place: 'library', id: 'forecast' } }));
});

test('skills: a copy remembers where it came from, with no folder named, and says how the two compare now', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((x) => x.repeat(64)) as [string, string, string];
  const origin = { from: 'library', id: 'forecast', hash: a } as const;
  const text = originText(origin);
  assert.deepEqual(readOrigin(text), origin);
  assert.ok(!/[\\/]/.test(text), text);
  for (const bad of [null, '', '{', '[]', '{"from":"elsewhere","id":"x","hash":"' + a + '"}', '{"from":"library","id":"../x","hash":"' + a + '"}', '{"from":"library","id":"x","hash":"short"}']) {
    assert.equal(readOrigin(bad), null, String(bad));
  }
  assert.equal(driftOf(origin, a, a), 'same');
  assert.equal(driftOf(origin, a, b), 'newer');
  assert.equal(driftOf(origin, b, a), 'changed');
  assert.equal(driftOf(origin, b, c), 'both');
  assert.equal(driftOf(origin, b, b), 'same', 'changed here to what it is there now');
  assert.equal(driftOf(origin, a, null), 'same', 'no longer offered, and unchanged here');
  assert.equal(driftOf(origin, b, null), 'changed');
  assert.equal(driftOf(origin, null, b), null, 'a copy that cannot be read says nothing');

  const got = rows({ project: [{ ...found('forecast'), origin: text, hash: a }, found('own'), { ...found('odd'), origin: '{ not ours', hash: a }], hashes: { 'library/forecast': b } });
  assert.deepEqual(got.map((r) => [r.id, r.copied, r.drift]), [['forecast', 'library', 'newer'], ['own', null, null], ['odd', null, null]]);
  const state = (skills: unknown) => ({ v: PROTOCOL_VERSION, requestId: 's2', type: 'overview.state', payload: { ...overviewState({ wikis: [], workspace: 'w', observedAt: undefined, look: 'dark' }), skills } });
  assert.ok(parseToWebview(state({ status: 'ready', installed: true, rows: got, problem: null, library: NO_LIBRARY })));
  assert.equal(parseToWebview(state({ status: 'ready', installed: true, rows: [{ ...got[0], drift: 'stale' }], problem: null, library: NO_LIBRARY })), undefined);
  assert.ok(parseToExtension({ v: PROTOCOL_VERSION, requestId: 'u1', type: 'skills.update', payload: { place: 'project', id: 'forecast' } }));

  const ask = compareRequest({ id: 'forecast', name: 'forecast' }, '/made/up/library/skills/forecast', { hash: b });
  for (const part of ['.claude/skills/forecast', '/made/up/library/skills/forecast', 'Change nothing until I say so', 'never the folder it came from', `set "hash" to "${b}", and change nothing else`]) assert.ok(ask.includes(part), part);
  assert.ok(claudeLink('vscode', ask).length < 2000);
  // A copy from GitHub records the commit and Git's name for the folder too, once compared.
  const git = compareRequest({ id: 'forecast', name: 'forecast' }, '/made/up/storage/skill-compare/forecast', { hash: b, commit: '1'.repeat(40), tree: '2'.repeat(40) });
  assert.ok(git.includes(`set "hash" to "${b}", "commit" to "${'1'.repeat(40)}" and "tree" to "${'2'.repeat(40)}", and change nothing else`), git);
  assert.ok(claudeLink('vscode', git).length < 2000);
});

test('skills: a copy is noted, told apart from where it came from once either changes, and updated only by plain files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'at-skills-'));
  try {
    const from = join(root, 'library', 'forecast');
    const to = join(root, 'project', 'forecast');
    mkdirSync(join(from, 'scripts'), { recursive: true });
    writeFileSync(join(from, 'SKILL.md'), '---\nname: forecast\n---\n');
    writeFileSync(join(from, 'scripts', 'run.py'), 'print(1)\n');
    writeFileSync(join(from, 'scripts', 'old.py'), 'print(0)\n');
    writeFileSync(join(from, '.DS_Store'), 'x');
    writeFileSync(join(from, '.skill-origin.json'), 'someone else\'s note');

    await copySkill(from, to, { from: 'library', id: 'forecast' });
    const origin = readOrigin(readFileSync(join(to, '.skill-origin.json'), 'utf8'));
    const was = await hashSkill(from);
    assert.ok(was && origin && origin.hash === was && origin.from === 'library' && origin.id === 'forecast');
    assert.ok(!existsSync(join(to, '.DS_Store')));
    assert.equal(await hashSkill(to), was, 'the note is not part of what is compared');
    await assert.rejects(copySkill(from, to), 'nothing already there is replaced');

    // The same text with the other line endings is the same skill; a changed word is not.
    writeFileSync(join(to, 'scripts', 'run.py'), 'print(1)\r\n');
    assert.equal(await hashSkill(to), was);
    writeFileSync(join(to, 'scripts', 'run.py'), 'print(2)\n');
    assert.equal(driftOf(origin, await hashSkill(to), await hashSkill(from)), 'changed');
    writeFileSync(join(to, 'scripts', 'run.py'), 'print(1)\n');

    // Newer where it came from: a file changed, one added in a new folder, one gone.
    writeFileSync(join(from, 'SKILL.md'), '---\nname: forecast\n---\n\nNewer.\n');
    mkdirSync(join(from, 'references'));
    writeFileSync(join(from, 'references', 'method.md'), 'New.\n');
    rmSync(join(from, 'scripts', 'old.py'));
    assert.equal(driftOf(origin, await hashSkill(to), await hashSkill(from)), 'newer');
    await replaceSkill(from, to, { from: 'library', id: 'forecast' });
    const now = readOrigin(readFileSync(join(to, '.skill-origin.json'), 'utf8'));
    assert.ok(now && driftOf(now, await hashSkill(to), await hashSkill(from)) === 'same');
    assert.ok(readFileSync(join(to, 'SKILL.md'), 'utf8').includes('Newer.') && existsSync(join(to, 'references', 'method.md')) && !existsSync(join(to, 'scripts', 'old.py')));

    // A link on the way stops it before anything is written: writing through one would change a file elsewhere.
    const elsewhere = join(root, 'elsewhere');
    mkdirSync(elsewhere);
    rmSync(join(to, 'references'), { recursive: true });
    symlinkSync(elsewhere, join(to, 'references'));
    writeFileSync(join(from, 'SKILL.md'), '---\nname: forecast\n---\n\nNewest.\n');
    await assert.rejects(replaceSkill(from, to, { from: 'library', id: 'forecast' }), /not a plain folder/);
    assert.ok(readFileSync(join(to, 'SKILL.md'), 'utf8').includes('Newer.') && readdirSync(elsewhere).length === 0);
    assert.equal(await hashSkill(join(root, 'nowhere')), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('skills: a library of more than fifty is listed whole, each long description by its start, and found by words', () => {
  assert.ok(MAX_PER_PLACE >= 200);
  const library = Array.from({ length: 120 }, (_, i) => found(`made-up-${String(i).padStart(3, '0')}`));
  const got = rows({ library });
  assert.equal(got.length, 120);
  const state = { v: PROTOCOL_VERSION, requestId: 's3', type: 'overview.state', payload: { ...overviewState({ wikis: [], workspace: 'w', observedAt: undefined, look: 'dark' }), skills: { status: 'ready', installed: true, rows: got, problem: null, library: NO_LIBRARY } } };
  assert.ok(parseToWebview(state));

  assert.equal(shortly('Does one thing. Use when asked.'), null);
  const long = `Projects a count forward. ${'Use when asked what to expect next week or month, and more. '.repeat(4)}`;
  assert.equal(shortly(long), 'Projects a count forward.');
  const oneSentence = `Analyses the time between two dated events (lead time, cycle time) - ${'counts unfinished items as longer than so far, '.repeat(6)}and more.`;
  const start = shortly(oneSentence)!;
  assert.ok(start.length <= 161 && start.endsWith('…') && oneSentence.startsWith(start.slice(0, -1)) && !/[\s,(-]…$/.test(start), start);

  const row = { name: 'forecast', description: 'Projects a count forward.', category: 'Analyse' };
  assert.ok(matches(row, '') && matches(row, '  ') && matches(row, 'FORE') && matches(row, 'count analyse') && !matches(row, 'count wiki'));
  assert.ok(matches({ name: 'x', description: null, category: null }, 'x'));
});

const file = (path: string, text: string): SkillFile => ({ path, text });
const versioned = (version: string) => `---\nname: tally\ndescription: Tallies.\nmetadata:\n  category: Made up\n  version: "${version}"\n---\n`;

test('skills: what an update would change is the versions, the files, and what the skill’s own scripts can be asked', () => {
  assert.deepEqual([versionOf(versioned('0.2')), versionOf('---\nname: x\nversion: 1.4.0\n---\n'), versionOf(skill('x', 'y')), versionOf('---\nversion: 1 of <b>many</b>\n---\n'), versionOf(null)], ['0.2', '1.4.0', null, null, null]);
  const here = [file('SKILL.md', versioned('0.1')), file('scripts/tally.py', 'ap.add_argument("--in"); ap.add_argument("--all")\r\n'), file('scripts/old.sh', 'echo --loud\n'), file('references/same.md', 'One.\r\nTwo.\r\n')];
  const there = [
    // A page names other tools' options, which are not the skill's.
    file('SKILL.md', `${versioned('0.2')}\nRun \`git log --oneline\`.\n`),
    file('scripts/tally.py', 'ap.add_argument("--in"); ap.add_argument("--by-group")\nSTYLE = "a{--ink: #123; color: var(--ink)}"  # x--y ---z\n'),
    file('scripts/draw.py', 'ap.add_argument("--out")\n'),
    file('references/same.md', 'One.\nTwo.\n'),
  ];
  const change = changeOf(here, there);
  assert.deepEqual(change, {
    from: '0.1',
    to: '0.2',
    files: [{ path: 'SKILL.md', how: 'changed' }, { path: 'scripts/draw.py', how: 'added' }, { path: 'scripts/old.sh', how: 'removed' }, { path: 'scripts/tally.py', how: 'changed' }],
    more: 0,
    commands: { added: ['draw.py', 'tally.py --by-group'], removed: ['old.sh', 'tally.py --all'] },
  });
  assert.equal(versions(change), '0.1 to 0.2');
  assert.equal(filesSaid(change), 'Changed: SKILL.md, scripts/tally.py. New: scripts/draw.py. No longer there: scripts/old.sh.');
  assert.equal(commandsSaid(change), 'New commands: draw.py, tally.py --by-group. Commands no longer there: old.sh, tally.py --all.');
  assert.deepEqual(changeOf(here, here), { from: '0.1', to: '0.1', files: [], more: 0, commands: { added: [], removed: [] } });
  assert.equal(versions(changeOf(here, here)), null);

  // A great many are counted, and a script is named once for the options that follow it.
  const lots = changeOf([file('tally.py', '')], [file('tally.py', Array.from({ length: 30 }, (_, i) => `--o${String(i).padStart(2, '0')}`).join(' ')), ...Array.from({ length: 30 }, (_, i) => file(`r/${String(i).padStart(2, '0')}.md`, 'x'))]);
  assert.deepEqual([lots.files.length, lots.more, lots.commands.added.length], [MAX_CHANGED, 31 - MAX_CHANGED, MAX_CHANGED]);
  assert.ok(filesSaid(lots).endsWith('19 more files differ.') && commandsSaid(lots).startsWith('New commands: tally.py --o00, --o01, --o02,'), commandsSaid(lots));

  assert.equal(newerNotice([{ name: 'tally', change }]), 'A skill of this project has a newer version in the skills library: tally (0.1 to 0.2).');
  const many = Array.from({ length: 9 }, (_, i) => ({ name: `s${i}`, change: null }));
  assert.equal(newerNotice(many), '9 skills of this project have newer versions in the skills library: s0, s1, s2, s3, s4, s5, and 3 more.');
  // The request stays short however much changed, and names no folder of the computer.
  const ask = pagesRequest(Array.from({ length: 40 }, (_, i) => ({ id: `made-up-${i}`, name: `made-up-${i}`, change: lots })));
  assert.ok(claudeLink('vscode', ask).length < 4000 && ask.includes('--o05, and more.') && ask.includes('- And made-up-6, made-up-7'), String(claudeLink('vscode', ask).length));
});

test('skills: what Python leaves beside a script it ran is no part of a skill: not copied, not a change, not taken away', async () => {
  const root = mkdtempSync(join(tmpdir(), 'at-skills-'));
  try {
    const [from, to] = [join(root, 'library', 'tally'), join(root, 'project', 'tally')];
    const ran = (dir: string, word: string) => {
      mkdirSync(join(dir, 'scripts', '__pycache__'), { recursive: true });
      writeFileSync(join(dir, 'scripts', '__pycache__', 'tally.cpython-313.pyc'), word);
      writeFileSync(join(dir, 'scripts', 'tally.pyc'), word);
    };
    mkdirSync(join(from, 'scripts'), { recursive: true });
    writeFileSync(join(from, 'SKILL.md'), versioned('0.1'));
    writeFileSync(join(from, 'scripts', 'tally.py'), 'print(1)\n');
    ran(from, 'theirs');
    await copySkill(from, to, { from: 'library', id: 'tally' });
    assert.ok(!existsSync(join(to, 'scripts', '__pycache__')) && !existsSync(join(to, 'scripts', 'tally.pyc')));
    const origin = readOrigin(readFileSync(join(to, '.skill-origin.json'), 'utf8'))!;
    ran(to, 'ours');
    assert.equal(driftOf(origin, await hashSkill(to), await hashSkill(from)), 'same');
    writeFileSync(join(from, 'SKILL.md'), versioned('0.2'));
    assert.equal(driftOf(origin, await hashSkill(to), await hashSkill(from)), 'newer');
    assert.deepEqual((await skillTexts(to))!.map((f) => f.path), ['SKILL.md', 'scripts/tally.py']);
    await replaceSkill(from, to, { from: 'library', id: 'tally' });
    assert.equal(readFileSync(join(to, 'scripts', '__pycache__', 'tally.cpython-313.pyc'), 'utf8'), 'ours');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('protocol: what an update would change is checked field by field, and updating all names nothing', () => {
  const v = PROTOCOL_VERSION;
  assert.ok(parseToExtension({ v, requestId: 'a1', type: 'skills.updateAll' }));
  assert.equal(parseToExtension({ v, requestId: 'a2', type: 'skills.updateAll', payload: { category: 'x' } }), undefined);
  assert.ok(parseToExtension({ v, requestId: 'a3', type: 'skills.changes', payload: { place: 'project', id: 'tally' } }));
  const change = changeOf([file('SKILL.md', versioned('0.1'))], [file('SKILL.md', versioned('0.2')), file('scripts/tally.py', '--in')]);
  const [one] = rows({ project: [found('tally')] });
  const state = (c: unknown) => ({ v, requestId: 's3', type: 'overview.state', payload: { ...overviewState({ wikis: [], workspace: 'w', observedAt: undefined, look: 'dark' }), skills: { status: 'ready', installed: true, rows: [{ ...one, copied: 'github', drift: 'newer', change: c }], problem: null, library: NO_LIBRARY } } });
  for (const ok of [null, change, { ...change, from: null, to: null }]) assert.ok(parseToWebview(state(ok)), JSON.stringify(ok));
  const bad = [undefined, {}, { ...change, dir: '/x' }, { ...change, from: 1 }, { ...change, files: [{ path: 'x', how: 'lost' }] }, { ...change, files: [{ path: 'x', how: 'added', text: 'y' }] }, { ...change, more: -1 }, { ...change, commands: { added: [] } }, { ...change, commands: { added: [1], removed: [] } }, { ...change, files: Array.from({ length: MAX_CHANGED + 1 }, () => ({ path: 'x', how: 'added' })) }];
  for (const c of bad) assert.equal(parseToWebview(state(c)), undefined, JSON.stringify(c));
});
