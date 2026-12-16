import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { THEME_LABEL } from '../src/design/colorTheme.mts';
import { homeMove, homeState, type Scene } from '../src/studio/home.mts';
import { PROTOCOL_VERSION, parseFromHome, parseToExtension, parseToHome } from '../src/studio/protocol.mts';
import {
  TITLE,
  WANTED,
  describe,
  lookInForce,
  lookPlan,
  parseRecord,
  plan,
  remember,
  replacedThemes,
  undoPlan,
  type Held,
  type Look,
  type SetupState,
} from '../src/studio/setup.mts';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const DEFAULTS: Record<string, unknown> = { 'window.autoDetectColorScheme': false, ...manifest.contributes.configurationDefaults };

/** A made-up person's settings, over the defaults VS Code has with the extension installed. */
function person(settings: Record<string, unknown> = {}) {
  const user: Record<string, unknown> = { ...settings };
  const read = (key: string): Held => ({ user: user[key], byDefault: DEFAULTS[key] });
  const write = (key: string, value: unknown) => {
    if (value === undefined) delete user[key];
    else user[key] = value;
  };
  return { user, read, write };
}

const setUp = (p: ReturnType<typeof person>, earlier = undefined as ReturnType<typeof parseRecord>) => {
  const changes = plan(p.read, false);
  for (const c of changes) p.write(c.key, c.write);
  return remember(earlier, changes);
};

test('defaults: the manifest gives our look, and never follows light or dark without being asked', () => {
  const contributed = manifest.contributes.configurationDefaults;
  // As a default, this draws our theme over one the person has chosen (seen in VS Code 1.150).
  assert.ok(!('window.autoDetectColorScheme' in contributed));
  assert.deepEqual(contributed, {
    // Edit opens a page ready to type in.
    'markdown.editor.initialMode': 'edit',
    'workbench.colorTheme': THEME_LABEL.dark,
    'workbench.preferredDarkColorTheme': THEME_LABEL.dark,
    'workbench.preferredLightColorTheme': THEME_LABEL.light,
    'workbench.startupEditor': 'none',
    'window.title': TITLE,
  });
  const labels = manifest.contributes.themes.map((t: { label: string }) => t.label);
  assert.deepEqual(labels, [THEME_LABEL.dark, THEME_LABEL.light]);
});

test('setup: on untouched settings it changes one thing, following light or dark', () => {
  const p = person();
  assert.deepEqual(plan(p.read, false), [{ key: 'window.autoDetectColorScheme', part: 'colours', write: true }]);
  assert.deepEqual(describe(plan(p.read, false), p.read), ['Use our colours, light or dark to match your computer. You can pick light or dark yourself on the Overview.']);
  const record = setUp(p);
  assert.deepEqual(p.user, { 'window.autoDetectColorScheme': true });
  assert.deepEqual(plan(p.read, false), [], 'nothing is left to do');
  for (const c of undoPlan(record, p.read)) p.write(c.key, c.write);
  assert.deepEqual(p.user, {}, 'undo leaves nothing behind');
});

test('setup: settings of the person’s own are named first, replaced, and put back exactly', () => {
  const own = {
    'workbench.colorTheme': 'Monokai',
    'workbench.preferredLightColorTheme': 'Quiet Light',
    'window.title': '${activeEditorShort}',
    'workbench.startupEditor': 'readme',
    'editor.fontSize': 15,
  };
  const p = person(own);
  const lines = describe(plan(p.read, false), p.read);
  assert.equal(lines.length, 3);
  assert.ok(lines[0]?.includes('in place of Monokai.'), lines[0]);
  const record = setUp(p);
  for (const w of WANTED) {
    const held = p.read(w.key);
    assert.equal(held.user ?? held.byDefault, w.value, w.key);
  }
  assert.equal(p.user['workbench.colorTheme'], 'Monokai', 'the chosen theme is kept for later');
  assert.equal(p.user['editor.fontSize'], 15);
  for (const c of undoPlan(record, p.read)) p.write(c.key, c.write);
  assert.deepEqual(p.user, own);
});

test('setup: someone already following light or dark sees the two themes it replaces', () => {
  const p = person({
    'window.autoDetectColorScheme': true,
    'workbench.colorTheme': 'Monokai',
    'workbench.preferredDarkColorTheme': 'Abyss',
    'workbench.preferredLightColorTheme': 'Quiet Light',
  });
  assert.deepEqual(replacedThemes(p.read), ['Abyss', 'Quiet Light']);
});

test('setup: a high-contrast theme is left alone', () => {
  const p = person({ 'workbench.colorTheme': 'Default High Contrast', 'window.title': 'mine' });
  assert.deepEqual(
    plan(p.read, true).map((c) => c.key),
    ['window.title'],
  );
  assert.deepEqual(plan(person().read, true), [], 'and with nothing else to change, there is nothing to do');
});

test('undo: a setting the person changed after setup is theirs, and stays', () => {
  const p = person({ 'window.title': 'mine', 'workbench.startupEditor': 'readme' });
  const record = setUp(p);
  p.write('window.title', 'mine again');
  for (const c of undoPlan(record, p.read)) p.write(c.key, c.write);
  assert.deepEqual(p.user, { 'window.title': 'mine again', 'workbench.startupEditor': 'readme' });
});

test('setup run twice: what Undo puts back is the person’s own value, never one of ours', () => {
  const p = person({ 'window.title': 'first' });
  const first = setUp(p);
  assert.deepEqual(setUp(p, first), first, 'nothing to change keeps the record');
  p.write('window.title', 'second');
  const again = setUp(p, first);
  for (const c of undoPlan(again, p.read)) p.write(c.key, c.write);
  assert.deepEqual(p.user, { 'window.title': 'second' });
});

const pick = (p: ReturnType<typeof person>, look: Look, earlier?: ReturnType<typeof parseRecord>) => {
  const changes = lookPlan(look, p.read);
  for (const c of changes) p.write(c.key, c.write);
  return earlier && remember(earlier, changes);
};

test('look: each choice gives that look, from any other, and choosing it again changes nothing', () => {
  for (const start of [{}, { 'workbench.colorTheme': 'Monokai' }, { 'window.autoDetectColorScheme': true, 'workbench.preferredDarkColorTheme': 'Abyss' }]) {
    const p = person(start);
    for (const look of ['light', 'dark', 'auto', 'light', 'auto', 'dark'] as const) {
      pick(p, look);
      assert.equal(lookInForce(p.read), look, `${JSON.stringify(start)} to ${look}`);
      assert.deepEqual(lookPlan(look, p.read), []);
    }
  }
  assert.equal(lookInForce(person().read), 'dark');
  assert.equal(lookInForce(person({ 'workbench.colorTheme': 'Monokai' }).read), 'other');
});

test('look: the setting that makes it show is written last, so the window changes colour once', () => {
  const auto = person({ 'window.autoDetectColorScheme': true });
  assert.deepEqual(lookPlan('light', auto.read).map((c) => c.key), ['workbench.colorTheme', 'window.autoDetectColorScheme']);
  const other = person({ 'workbench.preferredDarkColorTheme': 'Abyss' });
  assert.equal(lookPlan('auto', other.read).at(-1)?.key, 'window.autoDetectColorScheme');
});

test('look: someone who picked light or dark before setup is not offered the computer’s instead', () => {
  const p = person({ 'window.title': 'mine' });
  pick(p, 'dark');
  assert.deepEqual(plan(p.read, false).map((c) => c.key), ['window.title']);
});

test('look: after setup, picking any look and then undoing setup gives back exactly what was there before setup', () => {
  for (const own of [{}, { 'workbench.colorTheme': 'Monokai', 'window.title': 'mine' }, { 'window.autoDetectColorScheme': true, 'workbench.preferredLightColorTheme': 'Quiet Light' }]) {
    for (const looks of [['dark'], ['light'], ['light', 'dark', 'auto'], ['dark', 'auto', 'light']] as Look[][]) {
      const p = person(own);
      let record = setUp(p);
      for (const look of looks) record = pick(p, look, record)!;
      assert.ok(parseRecord(JSON.parse(JSON.stringify(record))), 'the record is not readable again');
      for (const c of undoPlan(record, p.read)) p.write(c.key, c.write);
      assert.deepEqual(p.user, own, `${JSON.stringify(own)} then ${looks}`);
    }
  }
});

test('setup record: a stored value that is not one of ours is ignored', () => {
  const good = remember(undefined, plan(person({ 'window.title': 'mine' }).read, false));
  assert.deepEqual(parseRecord(JSON.parse(JSON.stringify(good))), good);
  for (const bad of [undefined, null, 'x', {}, { v: 2, kept: [] }, { v: 1 }, { v: 1, kept: [{ key: 'editor.fontSize' }] }, { v: 1, kept: [null] }]) {
    assert.equal(parseRecord(bad), undefined, JSON.stringify(bad));
  }
});

test('home: it fills an empty window, makes way for a file, and stays closed once the person closes it', () => {
  const scene = (s: Partial<Scene>): Scene => ({ others: 0, home: 'closed', dismissed: false, automatic: true, ...s });
  assert.equal(homeMove(scene({})), 'open');
  assert.equal(homeMove(scene({ dismissed: true })), 'keep');
  assert.equal(homeMove(scene({ automatic: false })), 'keep');
  assert.equal(homeMove(scene({ others: 1 })), 'keep');
  assert.equal(homeMove(scene({ others: 1, home: 'opened by itself' })), 'close');
  assert.equal(homeMove(scene({ others: 1, home: 'opened by hand' })), 'keep');
  assert.equal(homeMove(scene({ home: 'opened by itself' })), 'keep');
});

const PENDING: SetupState = { status: 'pending', changes: ['Use our colours.'], problem: null };
const DONE: SetupState = { status: 'done', canUndo: true, fresh: false, note: null };

test('protocol: Home may ask for a fixed set of things, and can name no setting, command or file', () => {
  const msg = (type: string, extra = {}) => ({ v: PROTOCOL_VERSION, requestId: 'r1', type, ...extra });
  for (const type of ['home.ready', 'overview.show', 'demo.show', 'wiki.show', 'folder.open', 'setup.complete', 'setup.undo']) {
    assert.deepEqual(parseFromHome(msg(type)), msg(type));
    assert.equal(parseFromHome(msg(type, { payload: {} })), undefined, `${type} with a payload`);
    assert.equal(parseFromHome(msg(type, { v: 2 })), undefined);
  }
  assert.ok(parseFromHome(msg('wiki.open', { payload: { wikiId: 'w0' } })));
  for (const bad of [
    msg('setup.complete', { key: 'window.title' }),
    msg('setup.complete', { payload: { 'window.title': 'x' } }),
    msg('wiki.open', { payload: { wikiId: '../x' } }),
    msg('wiki.open'),
    msg('constructor'),
    msg('command.run', { payload: { command: 'x' } }),
    null,
    'setup.complete',
  ]) {
    assert.equal(parseFromHome(bad), undefined, JSON.stringify(bad));
  }
  assert.equal(parseToExtension(msg('setup.complete')), undefined, 'the Overview cannot ask for setup');
});

test('protocol: Home accepts a state the extension built, with no folder path, and nothing that strays from it', () => {
  const wikis = [{ kind: 'ado', dir: '/made/up/wiki', label: 'wiki', pages: 3, home: '/made/up/wiki/Home.md' }] as const;
  const wrap = (payload: unknown) => ({ v: PROTOCOL_VERSION, requestId: 'r1', type: 'home.state', payload });
  for (const setup of [PENDING, DONE]) {
    for (const input of [{ workspace: 'x', wikis, setup }, { workspace: undefined, wikis: undefined, setup }]) {
      const message = wrap(homeState(input));
      assert.ok(parseToHome(message));
      assert.ok(!JSON.stringify(message).includes('/made/up'), 'a folder path reached Home');
    }
  }
  const good = homeState({ workspace: 'x', wikis, setup: PENDING });
  for (const bad of [
    { ...good, extra: 1 },
    { ...good, workspace: 3 },
    { ...good, setup: { status: 'done' } },
    { ...good, setup: { ...PENDING, changes: 'all' } },
    { ...good, setup: { ...DONE, record: {} } },
    { ...good, wikis: [{ id: 'w0' }] },
  ]) {
    assert.equal(parseToHome(wrap(bad)), undefined, JSON.stringify(bad));
  }
});

test('protocol: the Overview may pick one of three looks, and no other theme or setting', () => {
  const msg = (payload: unknown) => ({ v: PROTOCOL_VERSION, requestId: 'r1', type: 'look.pick', payload });
  for (const look of ['light', 'dark', 'auto']) assert.deepEqual(parseToExtension(msg({ look })), msg({ look }));
  for (const bad of [{ look: 'Monokai' }, { look: 'other' }, { look: null }, {}, { look: 'dark', key: 'window.title' }, undefined]) {
    assert.equal(parseToExtension(msg(bad)), undefined, JSON.stringify(bad));
  }
});
