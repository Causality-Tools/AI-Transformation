'use strict';

const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const model = require('../src/wikiModel');
const { ADO, GITHUB, SPLIT, makeTree, prefixed } = require('./tree');

function markers(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === '.order' || entry.name === '_Sidebar.md') out.push(full);
    }
  };
  walk(root);
  return out;
}

const labels = (nodes) => nodes.map((n) => n.label);

test('Azure DevOps titles: dashes are spaces and every escape is decoded', () => {
  assert.equal(model.adoTitle('Dash-%2D-Page'), 'Dash - Page');
  assert.equal(model.adoTitle('Caf%C3%A9-Menu'), 'Café Menu');
  assert.equal(model.adoTitle('100%-Done'), '100% Done');
});

test('finds each wiki once, including a root with no .order', () => {
  const root = makeTree({ ...prefixed('ado', ADO), ...prefixed('copy/wiki', SPLIT), ...prefixed('gh', GITHUB) });
  assert.deepEqual(model.findWikiRoots(markers(root)), [
    { kind: 'ado', dir: path.join(root, 'ado') },
    { kind: 'ado', dir: path.join(root, 'copy', 'wiki') },
    { kind: 'github', dir: path.join(root, 'gh') },
  ]);
});

test('a folder under the root that lacks .order does not start a second wiki', () => {
  const root = makeTree(ADO);
  assert.equal(model.adoRootFor(path.join(root, 'Gap', 'Inner')), root);
  assert.equal(model.adoRootFor(path.join(root, 'Guides')), root);
});

test('climbs out of sub-page folders to a root with no .order', () => {
  const root = makeTree(SPLIT);
  assert.equal(model.adoRootFor(path.join(root, 'Area', 'Year')), root);
  assert.equal(model.adoRootFor(path.join(root, 'Topic')), root);
  assert.equal(model.adoRootFor(root), undefined);
});

test('Azure DevOps tree: .order first, then the rest alphabetically; README folders; gap folders', () => {
  const root = makeTree(ADO);
  const tree = model.buildAdoTree(root);
  assert.deepEqual(labels(tree), ['Home', 'Guides', 'Reference', 'Gap']);
  const [home, guides, reference, gap] = tree;
  assert.equal(home.file, path.join(root, 'Home.md'));
  assert.deepEqual(labels(guides.children), ['Setup', 'Dash - Page', 'Café', 'Two Words', 'Unlisted']);
  assert.equal(guides.children[1].file, path.join(root, 'Guides', 'Dash-%2D-Page.md'));
  assert.equal(reference.kind, 'page');
  assert.equal(reference.file, path.join(root, 'Reference', 'README.md'));
  assert.deepEqual(labels(reference.children), ['Topic']);
  assert.equal(gap.kind, 'folder');
  assert.deepEqual(labels(gap.children), ['Inner']);
  assert.deepEqual(labels(gap.children[0].children), ['Leaf']);
});

test('.order entries match file names whatever their case', () => {
  const root = makeTree({ '.order': 'beta\nalpha\n', 'Alpha.md': '', 'Beta.md': '' });
  assert.deepEqual(labels(model.buildAdoTree(root)), ['Beta', 'Alpha']);
});

test('sidebar: bold lines start sections; list links go in them; other links are top level', () => {
  assert.deepEqual(model.parseSidebar(GITHUB['_Sidebar.md']), [
    { kind: 'link', label: 'Home', target: 'Home' },
    {
      kind: 'section',
      label: 'Start',
      children: [
        { kind: 'link', label: 'Getting started', target: 'Getting-Started' },
        { kind: 'link', label: 'Gone', target: 'No-Such-Page' },
      ],
    },
    {
      kind: 'section',
      label: 'More',
      children: [
        { kind: 'link', label: 'Notes', target: 'Notes#part-two' },
        { kind: 'link', label: 'Site', target: 'https://example.com' },
      ],
    },
  ]);
});

test('sidebar: <details> blocks are sections named by their <summary>, and no HTML shows', () => {
  const link = (label, target = label) => ({ kind: 'link', label, target });
  const section = (label, ...children) => ({ kind: 'section', label, children });
  const parse = (...lines) => model.parseSidebar(lines.join('\n'));
  assert.deepEqual(
    parse(
      '**Start**',
      '* [Home](Home)',
      '',
      '<details>',
      '<summary><b>Delivery</b></summary>',
      '',
      '* [Plan](Plan)',
      '',
      '</details>',
      '',
      '<details open><summary>Product</summary>',
      '',
      '* [<b>Story</b>](<Story>)',
      '</details>',
      '* [After](After)',
    ),
    [section('Start', link('Home')), section('Delivery', link('Plan')), section('Product', link('Story')), link('After')],
  );
  // A summary over several lines, a comment over several lines, and a line break.
  assert.deepEqual(parse('<!-- not', 'shown -->', '<details>', '<summary>', 'Area', '</summary>', '* [A](A)<br/>', '</details>'), [
    section('Area', link('A')),
  ]);
  // The end of an inner block goes back to the outer one.
  assert.deepEqual(
    parse(
      '<details>',
      '<summary>Outer</summary>',
      '* [A](A)',
      '<details>',
      '<summary>Inner</summary>',
      '* [B](B)',
      '</details>',
      '* [C](C)',
      '</details>',
    ),
    [section('Outer', link('A'), link('C')), section('Inner', link('B'))],
  );
});

test('GitHub tree: sidebar order, a missing page marked, others under "Other pages", _ files left out', () => {
  const root = makeTree(GITHUB);
  const tree = model.buildGithubTree(root);
  assert.deepEqual(labels(tree), ['Home', 'Start', 'More', 'Other pages']);
  assert.equal(tree[0].file, path.join(root, 'Home.md'));
  assert.deepEqual(
    tree[1].children.map((n) => [n.label, n.kind]),
    [
      ['Getting started', 'page'],
      ['Gone', 'missing'],
    ],
  );
  assert.deepEqual(labels(tree[2].children), ['Notes']);
  assert.equal(tree[2].children[0].file, path.join(root, 'Notes.md'));
  assert.deepEqual(labels(tree[3].children), ['Orphan Page']);
});

test('GitHub tree with no sidebar: Home first, then alphabetical', () => {
  const root = makeTree({ 'Zeta.md': '', 'Home.md': '', 'Alpha-Beta.md': '' });
  assert.deepEqual(labels(model.buildGithubTree(root)), ['Home', 'Alpha Beta', 'Zeta']);
  assert.equal(model.kindOf(root), 'github');
});

test('kind: a sidebar means GitHub, an .order means Azure DevOps even beside a Home page', () => {
  assert.equal(model.kindOf(makeTree(GITHUB)), 'github');
  assert.equal(model.kindOf(makeTree(ADO)), 'ado');
  assert.equal(model.kindOf(makeTree({ 'Home.md': '' })), 'github');
  assert.equal(model.kindOf(makeTree({ 'Page.md': '' })), 'ado');
});
