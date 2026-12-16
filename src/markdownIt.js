'use strict';

// The markdown-it plugin for VS Code's Markdown preview. Plain Node: no `vscode` import, so `node --test` covers it.
//
// What VS Code's engine does, which shapes this file:
// - It parses with `env.currentDocument` unset; only `renderer.render(tokens, options, env)` carries the page.
//   So link rewriting wraps `renderer.render`, while `[[_TOC_]]`, which needs no page, is a core rule.
// - It applies plugins first, then wraps the image and link renderer rules itself, so a renderer rule of ours
//   would see an image `src` already converted.
// - It caches tokens per document, so the rewrite must be safe to run twice on the same tokens.

const path = require('path');
const { decodeEscapes, isFile, isInside } = require('./wikiModel');

// VS Code's preview strips these characters from a heading to make its id, by github-slugger's rule. This class
// gives the same result for every character up to U+086F; letters added to Unicode later are kept, not dropped.
const SLUG_STRIP = /[^\p{L}\p{M}\p{Nd}\p{Nl}\p{Pc} -]/gu;

function slugify(text) {
  return text.trim().toLowerCase().replace(SLUG_STRIP, '').replace(/\s/g, '-');
}

/** Heading ids as VS Code gives them: a repeated heading gets -1, -2 and so on. */
function slugBuilder() {
  const seen = new Map();
  return (text) => {
    const slug = slugify(text);
    if (!seen.has(slug)) {
      seen.set(slug, 0);
      return slug;
    }
    const count = seen.get(slug) + 1;
    seen.set(slug, count);
    return slugify(slug + '-' + count);
  };
}

/** A heading's text as VS Code reads it for the id: text, emoji and inline code, nothing else. */
function headingText(token) {
  if (!token) return '';
  if (token.children) return token.children.map(headingText).join('');
  switch (token.type) {
    case 'text':
    case 'emoji':
    case 'code_inline':
      return token.content;
    default:
      return '';
  }
}

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** A nested list of the headings. A heading more than one level below the one before it is drawn one level down. */
function renderToc(headings) {
  let html = '<nav class="wiki-toc"><div class="wiki-toc-title">Contents</div>';
  if (headings.length) {
    const top = Math.min(...headings.map((h) => h.level));
    let depth = 0;
    for (const h of headings) {
      const level = Math.max(1, Math.min(h.level - top + 1, depth + 1));
      if (level > depth) {
        html += '<ul>';
        depth = level;
      } else {
        html += '</li>';
        for (; depth > level; depth--) html += '</ul></li>';
      }
      html += `<li><a href="#${escapeHtml(h.slug)}">${escapeHtml(h.text)}</a>`;
    }
    for (; depth > 0; depth--) html += '</li></ul>';
  }
  return html + '</nav>\n';
}

const TOC = /^\[\[_toc_\]\]$/i;

/**
 * Core rule: a line that is only `[[_TOC_]]` becomes the page's table of contents. Azure DevOps draws it even when
 * the line runs on from the text above with no blank line, so the paragraph is split around it.
 */
function tocRule(state) {
  const tokens = state.tokens;
  const spots = [];
  for (let i = 0; i + 2 < tokens.length; i++) {
    if (tokens[i].type !== 'paragraph_open' || tokens[i + 1].type !== 'inline' || tokens[i + 2].type !== 'paragraph_close') {
      continue;
    }
    // Match the raw text: markdown-it reads `_TOC_` as emphasis, so the children never spell it out.
    const at = tokens[i + 1].content.split('\n').findIndex((line) => TOC.test(line.trim()));
    if (at >= 0) spots.push({ i, at });
  }
  if (spots.length === 0) return;
  const next = slugBuilder();
  const headings = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== 'heading_open') continue;
    const text = headingText(tokens[i + 1]);
    headings.push({ level: Number(tokens[i].tag.slice(1)), text, slug: next(text) });
  }
  const html = renderToc(headings);
  for (const { i, at } of spots.reverse()) {
    const replacement = splitAroundToc(state, tokens.slice(i, i + 3), at, html);
    if (replacement) tokens.splice(i, 3, ...replacement);
  }
}

/**
 * The paragraph's lines before line `at`, the contents, then the lines after it. Returns undefined when the
 * paragraph's line breaks do not match its text (a code span across lines), leaving it as written.
 */
function splitAroundToc(state, [open, inline, close], at, html) {
  const lines = inline.content.split('\n');
  const groups = [[]];
  const breaks = [];
  for (const child of inline.children || []) {
    if (child.type === 'softbreak' || child.type === 'hardbreak') {
      breaks.push(child);
      groups.push([]);
    } else {
      groups[groups.length - 1].push(child);
    }
  }
  if (lines.length > 1 && groups.length !== lines.length) return undefined;
  const start = open.map ? open.map[0] : undefined;
  const span = (from, to) => (start === undefined ? null : [start + from, start + to]);
  const paragraph = (from, to) => {
    if (from >= to) return [];
    const o = new state.Token('paragraph_open', 'p', 1);
    const t = new state.Token('inline', '', 0);
    const c = new state.Token('paragraph_close', 'p', -1);
    o.block = c.block = true;
    o.hidden = open.hidden;
    c.hidden = close.hidden;
    o.level = open.level;
    c.level = close.level;
    t.level = inline.level;
    o.map = t.map = span(from, to);
    t.content = lines.slice(from, to).join('\n');
    t.children = [];
    for (let k = from; k < to; k++) {
      if (k > from) t.children.push(breaks[k - 1]);
      t.children.push(...groups[k]);
    }
    return [o, t, c];
  };
  const toc = new state.Token('html_block', '', 0);
  toc.content = html;
  toc.block = true;
  toc.map = span(at, at + 1);
  return [...paragraph(0, at), toc, ...paragraph(at + 1, lines.length)];
}

/** A path from `fromDir` to `file`, each segment %-escaped so a literal '%' in a file name survives decoding. */
function relativeHref(fromDir, file) {
  return path
    .relative(fromDir, file)
    .split(path.sep)
    .map((seg) => (seg === '..' || seg === '.' ? seg : encodeURIComponent(seg)))
    .join('/');
}

/**
 * The file a root-relative Azure DevOps target names. It tries the path as written, since Azure DevOps keeps a
 * literal `%2D` in some file names, then decoded, then with spaces as '-'. A page link may leave out `.md`, and a
 * link to a folder with no page of its own opens the folder's README.
 */
function resolveInWiki(urlPath, root, isLink, exists) {
  const written = urlPath.replace(/^\/+/, '').replace(/\/+$/, '');
  const decoded = decodeEscapes(written);
  for (const candidate of new Set([written, decoded, decoded.replace(/ /g, '-')])) {
    const base = path.join(root, ...candidate.split('/'));
    if (!isInside(base, root)) continue;
    if (exists(base)) return base;
    if (isLink && exists(base + '.md')) return base + '.md';
    if (isLink && exists(path.join(base, 'README.md'))) return path.join(base, 'README.md');
  }
  return undefined;
}

/**
 * Rewrites a root-relative target (`/Page`, `/.attachments/x.png`) on a page of the wiki at `root` to a path
 * relative to the page, keeping any `?query` or `#fragment`. Anything else, or a target with no file, is unchanged.
 */
function rewriteTarget(target, docFile, root, isLink, exists = isFile) {
  if (typeof target !== 'string' || !target.startsWith('/') || target.startsWith('//')) return target;
  const cut = target.search(/[?#]/);
  const urlPath = cut < 0 ? target : target.slice(0, cut);
  const suffix = cut < 0 ? '' : target.slice(cut);
  if (urlPath.replace(/\/+/g, '') === '') return target;
  const file = resolveInWiki(urlPath, root, isLink, exists);
  return file ? relativeHref(path.dirname(docFile), file) + suffix : target;
}

function rewriteTokens(tokens, docFile, root, exists) {
  for (const token of tokens) {
    if (token.children) rewriteTokens(token.children, docFile, root, exists);
    const attr = token.type === 'link_open' ? 'href' : token.type === 'image' ? 'src' : undefined;
    if (!attr) continue;
    const value = token.attrGet(attr);
    const next = rewriteTarget(value, docFile, root, attr === 'href', exists);
    if (next !== value) token.attrSet(attr, next);
  }
}

/**
 * The plugin. `rootFor(fsPath)` returns the wiki `{ kind, dir }` that holds a page, or undefined. Only pages of an
 * Azure DevOps wiki have their links rewritten; `[[_TOC_]]` works on any page.
 */
function wikiPlugin(md, { rootFor, exists = isFile }) {
  if (md.__wikiViewer) return md;
  md.__wikiViewer = true;
  md.core.ruler.push('wiki_toc', tocRule);
  const render = md.renderer.render;
  md.renderer.render = function (tokens, options, env) {
    try {
      const doc = env && env.currentDocument;
      if (doc && doc.scheme === 'file') {
        const wiki = rootFor(doc.fsPath);
        if (wiki && wiki.kind === 'ado') rewriteTokens(tokens, doc.fsPath, wiki.dir, exists);
      }
    } catch (err) {
      console.error('[ai-transformation] link rewrite failed', err);
    }
    return render.call(this, tokens, options, env);
  };
  return md;
}

module.exports = {
  headingText,
  relativeHref,
  renderToc,
  rewriteTarget,
  rewriteTokens,
  slugBuilder,
  slugify,
  tocRule,
  wikiPlugin,
};
