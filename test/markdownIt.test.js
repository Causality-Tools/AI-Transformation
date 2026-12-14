'use strict';

// The plugin is tested on hand-built tokens shaped like markdown-it's, since the extension takes no dependencies.
// The real check is the Markdown preview itself (see the README).

const assert = require('node:assert/strict');
const path = require('path');
const { test } = require('node:test');
const md = require('../src/markdownIt');
const { isFile } = require('../src/wikiModel');
const { ADO, makeTree } = require('./tree');

class Token {
  constructor(type, tag = '', nesting = 0) {
    this.type = type;
    this.tag = tag;
    this.nesting = nesting;
    this.attrs = null;
    this.children = null;
    this.content = '';
    this.map = null;
    this.block = false;
  }

  attrGet(name) {
    const attr = this.attrs && this.attrs.find(([n]) => n === name);
    return attr ? attr[1] : null;
  }

  attrSet(name, value) {
    this.attrs = this.attrs || [];
    const attr = this.attrs.find(([n]) => n === name);
    if (attr) attr[1] = value;
    else this.attrs.push([name, value]);
  }
}

const text = (content) => Object.assign(new Token('text'), { content });
const inline = (content, children = [text(content)]) => Object.assign(new Token('inline'), { content, children });
const heading = (level, title) => [new Token('heading_open', `h${level}`, 1), inline(title), new Token('heading_close', `h${level}`, -1)];
const paragraph = (content, children) => [new Token('paragraph_open', 'p', 1), inline(content, children), new Token('paragraph_close', 'p', -1)];
const link = (href) => {
  const t = new Token('link_open', 'a', 1);
  t.attrSet('href', href);
  return t;
};
const image = (src) => {
  const t = new Token('image', 'img', 0);
  t.attrSet('src', src);
  return t;
};

test('slugs follow VS Code: lower case, punctuation dropped, whitespace to dashes', () => {
  assert.equal(md.slugify('Hello World'), 'hello-world');
  assert.equal(md.slugify('What a change asks?'), 'what-a-change-asks');
  assert.equal(md.slugify('C++ & Rust (2026)'), 'c--rust-2026');
  assert.equal(md.slugify("Don't: stop. ¼ ² — now"), 'dont-stop----now');
  assert.equal(md.slugify('Café snake_case'), 'café-snake_case');
});

test('repeated headings get -1, -2 as VS Code numbers them', () => {
  const next = md.slugBuilder();
  assert.deepEqual(['Intro', 'Intro', 'Other', 'Intro'].map(next), ['intro', 'intro-1', 'other', 'intro-2']);
});

test('heading text keeps text and inline code only', () => {
  const children = [text('Use '), Object.assign(new Token('code_inline'), { content: 'cargo' }), link('x'), text(' now')];
  assert.equal(md.headingText(inline('', children)), 'Use cargo now');
});

test('table of contents nests by level and steps down one level at most', () => {
  const html = md.renderToc([
    { level: 1, text: 'A', slug: 'a' },
    { level: 2, text: 'B', slug: 'b' },
    { level: 2, text: 'C & D', slug: 'c--d' },
    { level: 4, text: 'E', slug: 'e' },
    { level: 1, text: 'F', slug: 'f' },
  ]);
  assert.equal(
    html,
    '<nav class="wiki-toc"><div class="wiki-toc-title">Contents</div>' +
      '<ul><li><a href="#a">A</a><ul><li><a href="#b">B</a></li><li><a href="#c--d">C &amp; D</a>' +
      '<ul><li><a href="#e">E</a></li></ul></li></ul></li><li><a href="#f">F</a></li></ul></nav>\n',
  );
});

test('[[_TOC_]] paragraph becomes the contents; other paragraphs stay', () => {
  // markdown-it splits `_TOC_` into emphasis, so the children are not plain text.
  const tocChildren = [text('[['), new Token('em_open'), text('TOC'), new Token('em_close'), text(']]')];
  const tokens = [
    ...paragraph('[[_TOC_]]', tocChildren),
    ...heading(1, 'Intro'),
    ...paragraph('Body'),
    ...heading(2, 'Intro'),
  ];
  md.tocRule({ tokens, Token });
  assert.equal(tokens[0].type, 'html_block');
  assert.match(tokens[0].content, /href="#intro">Intro<\/a><ul><li><a href="#intro-1">Intro/);
  assert.equal(tokens.length, 10);
  assert.equal(tokens[5].children[0].content, 'Body');
});

test('[[_TOC_]] on a line after text, with no blank line, splits the paragraph around the contents', () => {
  const soft = () => new Token('softbreak', 'br', 0);
  const children = [
    new Token('em_open'), text('Part of: Guides'), new Token('em_close'), soft(),
    text('[['), new Token('em_open'), text('TOC'), new Token('em_close'), text(']]'), soft(),
    text('After'),
  ];
  const tokens = [...paragraph('_Part of: Guides_\n[[_TOC_]]\nAfter', children), ...heading(2, 'Only')];
  tokens[0].map = [4, 7];
  md.tocRule({ tokens, Token });
  assert.deepEqual(tokens.map((t) => t.type), [
    'paragraph_open', 'inline', 'paragraph_close',
    'html_block',
    'paragraph_open', 'inline', 'paragraph_close',
    'heading_open', 'inline', 'heading_close',
  ]);
  assert.equal(tokens[1].content, '_Part of: Guides_');
  assert.deepEqual(tokens[1].children.map((t) => t.type), ['em_open', 'text', 'em_close']);
  assert.deepEqual(tokens[0].map, [4, 5]);
  assert.match(tokens[3].content, /href="#only">Only</);
  assert.deepEqual(tokens[3].map, [5, 6]);
  assert.equal(tokens[5].content, 'After');
  assert.deepEqual(tokens[5].children.map((t) => t.content), ['After']);
});

test('a line break the text does not show (a code span across lines) leaves the paragraph as written', () => {
  const tokens = paragraph('`a\nb`\n[[_TOC_]]', [Object.assign(new Token('code_inline'), { content: 'a b' }), new Token('softbreak'), text('[[_TOC_]]')]);
  md.tocRule({ tokens, Token });
  assert.deepEqual(tokens.map((t) => t.type), ['paragraph_open', 'inline', 'paragraph_close']);
});

test('root-relative targets become paths from the page', () => {
  const root = makeTree(ADO);
  const doc = path.join(root, 'Guides', 'Setup.md');
  const rw = (target, isLink = true) => md.rewriteTarget(target, doc, root, isLink);
  assert.equal(rw('/Home'), '../Home.md');
  assert.equal(rw('/Guides'), '../Guides.md');
  assert.equal(rw('/Guides/Setup.md'), 'Setup.md');
  assert.equal(rw('/Guides/Setup#first-step'), 'Setup.md#first-step');
  assert.equal(rw('/Guides/Dash-%2D-Page'), 'Dash-%252D-Page.md');
  assert.equal(rw('/Guides/Two%20Words'), 'Two-Words.md');
  assert.equal(rw('/Guides/Caf%C3%A9'), 'Caf%C3%A9.md');
  assert.equal(rw('/Reference'), '../Reference/README.md');
  assert.equal(rw('/.attachments/diagram.svg', false), '../.attachments/diagram.svg');
});

test('leaves alone what is not a root-relative wiki target', () => {
  const root = makeTree(ADO);
  const doc = path.join(root, 'Home.md');
  for (const target of ['https://example.com/x', '//cdn.example.com/x', 'Guides/Setup.md', '#top', '/', '/No-Such-Page', '/../outside']) {
    assert.equal(md.rewriteTarget(target, doc, root, true), target, target);
  }
});

test('rewriting the same cached tokens twice changes nothing more', () => {
  const root = makeTree(ADO);
  const doc = path.join(root, 'Guides', 'Setup.md');
  const tokens = [inline('', [link('/Home'), text('Home'), new Token('link_close'), image('/.attachments/diagram.svg')])];
  md.rewriteTokens(tokens, doc, root, isFile);
  md.rewriteTokens(tokens, doc, root, isFile);
  assert.equal(tokens[0].children[0].attrGet('href'), '../Home.md');
  assert.equal(tokens[0].children[3].attrGet('src'), '../.attachments/diagram.svg');
});

test('the plugin rewrites at render, only on Azure DevOps pages, and installs once', () => {
  const root = makeTree(ADO);
  const pushed = [];
  const fake = {
    core: { ruler: { push: (name) => pushed.push(name) } },
    renderer: { render: (tokens) => tokens.map((t) => t.attrGet('href')).join(',') },
  };
  let kind = 'ado';
  md.wikiPlugin(fake, { rootFor: () => ({ kind, dir: root }) });
  md.wikiPlugin(fake, { rootFor: () => ({ kind, dir: root }) });
  assert.deepEqual(pushed, ['wiki_toc']);

  const page = { scheme: 'file', fsPath: path.join(root, 'Home.md') };
  assert.equal(fake.renderer.render([link('/Guides')], {}, { currentDocument: page }), 'Guides.md');
  assert.equal(fake.renderer.render([link('/Guides')], {}, {}), '/Guides');
  kind = 'github';
  assert.equal(fake.renderer.render([link('/Guides')], {}, { currentDocument: page }), '/Guides');
});
