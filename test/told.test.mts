import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { overviewState } from '../src/studio/overview.mts';
import { PROTOCOL_VERSION as v, parseToExtension, parseToWebview } from '../src/studio/protocol.mts';
import { importsOf, managedFile, memoryKey, withoutMemoryLine } from '../src/studio/told.mts';
import { findTold, gitRoot } from '../src/studio/toldFind.mts';

const require = createRequire(import.meta.url);
const { makeTree } = require('./tree.js');

const write = (path: string, text: string) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
};

test('told: @path pulls in a file, but not in code, a comment, quotes or an email address', () => {
  const text = [
    'See @docs/guide.md and `@docs/span.md`.',
    '```',
    '@docs/fenced.md',
    '```',
    '<!-- @docs/comment.md -->',
    'Mail a@b.md, or read "@docs/quoted.md".',
    '@~/notes/style.md and @My\\ Notes/one.md',
    '~~~~',
    '@docs/tilde.md',
    '~~~~',
    '@docs/guide.md again',
  ].join('\n');
  assert.deepEqual(importsOf(text), ['docs/guide.md', '~/notes/style.md', 'My Notes/one.md']);
});

test('told: a memory folder is named after the path, every character but letters and digits as "-"', () => {
  assert.equal(memoryKey('/home/person/work/atlas.v2'), '-home-person-work-atlas-v2');
  assert.equal(memoryKey('/home/person/My Project'), '-home-person-My-Project');
  assert.equal(managedFile('darwin'), '/Library/Application Support/ClaudeCode/CLAUDE.md');
  assert.equal(managedFile('linux'), '/etc/claude-code/CLAUDE.md');
});

test('told: deleting a memory takes out only its line in MEMORY.md, keeping the line ends', () => {
  const index = '# Memory\r\n- [Role](role.md) — the person\r\n- [Roles](roles.md) — not this\r\n- [Role again](./role.md)\r\n';
  assert.deepEqual(withoutMemoryLine(index, 'role.md'), { text: '# Memory\r\n- [Roles](roles.md) — not this\r\n', removed: 2 });
  assert.deepEqual(withoutMemoryLine('- [Tone](tone.md)\n', 'role.md'), { text: '- [Tone](tone.md)\n', removed: 0 });
});

test('told: a worktree keeps its memory with the main repository; a folder in none has no repository', async () => {
  const root = makeTree({ 'main/.git/HEAD': 'ref: refs/heads/main\n', 'main/src/a.md': '', 'wt/.git': 'gitdir: ../main/.git/worktrees/wt\n' });
  assert.equal(await gitRoot(join(root, 'main', 'src')), join(root, 'main'));
  assert.equal(await gitRoot(join(root, 'wt')), join(root, 'main'));
});

test('told: every file Claude Code reads here, by where it comes from and when it is read', async () => {
  const root = makeTree({
    'managed/CLAUDE.md': 'Set for everyone.\n',
    'home/.claude/CLAUDE.md': 'Mine.\n@~/notes/style.md\n',
    'home/.claude/rules/tone.md': 'Be brief.\n',
    'home/.claude/rules/web/typed.md': '---\npaths:\n  - "src/**"\n---\nUse TypeScript.\n',
    'home/.claude/agents/reviewer.md': '---\nname: reviewer\ndescription: Reviews a change.\n---\nYou review.\n',
    'home/.claude/commands/ship.md': '---\ndescription: "Ships it."\n---\n',
    'home/.claude/output-styles/plain.md': 'Plain.\n',
    'home/.claude/skills/x/SKILL.md': 'Not here: Agent Skills has it.\n',
    'home/notes/style.md': 'Plain words.\n',
    'home/code/CLAUDE.md': 'From above.\n',
    'home/code/CLAUDE.local.md': 'Mine, above.\n',
    'home/code/atlas/CLAUDE.md': 'See @docs/guide.md and `@docs/span.md` and @missing.md\nAlso @~/notes/style.md\n',
    'home/code/atlas/docs/guide.md': '@more.md\n',
    'home/code/atlas/docs/more.md': '@guide.md\n',
    'home/code/atlas/docs/span.md': '',
    'home/code/atlas/.claude/CLAUDE.md': '@../chain/1.md\n',
    'home/code/atlas/chain/1.md': '@2.md\n',
    'home/code/atlas/chain/2.md': '@3.md\n',
    'home/code/atlas/chain/3.md': '@4.md\n',
    'home/code/atlas/chain/4.md': '@5.md\n',
    'home/code/atlas/chain/5.md': 'Five hops: not read.\n',
    'home/code/atlas/CLAUDE.local.md': 'Mine here.\n',
    'home/code/atlas/.claude/rules/tests.md': 'Test first.\n',
    'home/code/atlas/.claude/agents/helper.md': '---\ndescription: Helps.\n---\n',
    'home/code/atlas/backend/CLAUDE.md': 'Backend.\n',
    'home/code/atlas/backend/.git/HEAD': 'ref: refs/heads/main\n',
    'home/code/atlas/backend/node_modules/x/CLAUDE.md': 'Not read.\n',
    'home/code/atlas/frontend/.claude/CLAUDE.md': 'Frontend.\n',
    'home/code/atlas/.hidden/CLAUDE.md': 'Not read.\n',
  });
  const home = join(root, 'home');
  const config = join(home, '.claude');
  const folder = join(home, 'code', 'atlas');
  const memory = join(config, 'projects', memoryKey(folder), 'memory');
  write(join(memory, 'MEMORY.md'), '- [Role](role.md)\n- [Tone](tone.md)\n');
  write(join(memory, 'role.md'), '---\nname: role\ndescription: "The person is a product owner."\nmetadata:\n  type: user\n---\nBody.\n');
  write(join(memory, 'tone.md'), 'No front matter.\n');
  write(join(config, 'projects', memoryKey(join(folder, 'backend')), 'memory', 'MEMORY.md'), '- [Build](build.md)\n');
  write(join(config, 'projects', memoryKey(join(home, 'elsewhere')), 'memory', 'MEMORY.md'), 'Another project: never shown.\n');

  const { files, cut } = await findTold({ folder, config, home, managed: join(root, 'managed', 'CLAUDE.md'), clones: [{ name: 'backend', path: join(folder, 'backend') }] });
  const rows = files.map((f) => [f.group, f.name, f.kind, f.when, f.by ?? f.of ?? f.description ?? '', f.canDelete].join(' | '));
  assert.deepEqual(rows, [
    'organisation | CLAUDE.md | instructions | always |  | false',
    'personal | CLAUDE.md | instructions | always |  | true',
    'personal | ~/notes/style.md | imported | always | CLAUDE.md | true',
    'personal | rules/tone.md | rule | always |  | true',
    'personal | rules/web/typed.md | rule | paths |  | true',
    'personal | agents/reviewer.md | agent | used | Reviews a change. | true',
    'personal | commands/ship.md | command | used | Ships it. | true',
    'personal | output-styles/plain.md | style | chosen |  | true',
    'above | ~/code/CLAUDE.md | instructions | always |  | true',
    'above | ~/code/CLAUDE.local.md | local | always |  | true',
    'workspace | CLAUDE.md | instructions | always |  | true',
    'workspace | docs/guide.md | imported | always | CLAUDE.md | true',
    'workspace | docs/more.md | imported | always | docs/guide.md | true',
    'workspace | .claude/CLAUDE.md | instructions | always |  | true',
    'workspace | chain/1.md | imported | always | .claude/CLAUDE.md | true',
    'workspace | chain/2.md | imported | always | chain/1.md | true',
    'workspace | chain/3.md | imported | always | chain/2.md | true',
    'workspace | chain/4.md | imported | always | chain/3.md | true',
    'workspace | CLAUDE.local.md | local | always |  | true',
    'workspace | .claude/rules/tests.md | rule | always |  | true',
    'workspace | backend/CLAUDE.md | instructions | folder |  | true',
    'workspace | frontend/.claude/CLAUDE.md | instructions | folder |  | true',
    'workspace | .claude/agents/helper.md | agent | used | Helps. | true',
    'memory | MEMORY.md | index | always |  | true',
    'memory | role.md | memory | needed | The person is a product owner. | true',
    'memory | tone.md | memory | needed |  | true',
    'memory | MEMORY.md | index | always | backend | true',
  ]);
  assert.equal(cut, false);
  assert.equal(new Set(files.map((f) => f.id)).size, files.length);

  // The page gets everything but the paths, and names a file only by its id.
  const told = { status: 'ready' as const, open: true, files: files.map(({ path: _, ...f }) => f), cut };
  assert.ok(parseToWebview({ v, requestId: 's1', type: 'overview.state', payload: overviewState({ wikis: [], workspace: 'atlas', observedAt: new Date(), look: null, told }) }));
  assert.ok(!JSON.stringify(told.files).includes(root));
  const id = files[1]!.id;
  assert.deepEqual(parseToExtension({ v, requestId: 'd1', type: 'told.delete', payload: { id } }), { v, requestId: 'd1', type: 'told.delete', payload: { id } });
  assert.ok(parseToExtension({ v, requestId: 'o1', type: 'told.open', payload: { id } }));
  assert.ok(parseToExtension({ v, requestId: 'r1', type: 'told.refresh' }));
  assert.equal(parseToExtension({ v, requestId: 'd2', type: 'told.delete', payload: { id: join(config, 'CLAUDE.md') } }), undefined);
  assert.equal(parseToExtension({ v, requestId: 'd3', type: 'told.delete', payload: { id, path: '/x' } }), undefined);
});

test('told: with no organisation file, no Claude folder and nothing above, only the workspace shows', async () => {
  const root = makeTree({ 'w/CLAUDE.md': 'Only me.\n' });
  const { files } = await findTold({ folder: join(root, 'w'), config: join(root, 'none'), home: join(root, 'nohome'), managed: join(root, 'no', 'CLAUDE.md') });
  assert.deepEqual(
    files.map((f) => `${f.group} ${f.name}`),
    ['workspace CLAUDE.md'],
  );
});
