'use strict';

// Finds wikis on disk and builds their page trees. Plain Node: no `vscode` import, so `node --test` covers it.

const fs = require('fs');
const path = require('path');

const SKIP_DIRS = new Set(['.git', '.attachments', 'node_modules']);

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function compareNames(a, b) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/** Decodes each run of %XX escapes, leaving a malformed one as written. */
function decodeEscapes(text) {
  return text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/** An Azure DevOps page title: '-' in the file name is a space, and other characters are %-escaped. */
function adoTitle(name) {
  return decodeEscapes(name.replace(/-/g, ' '));
}

/** A GitHub wiki page title: '-' in the file name is a space. */
function githubTitle(name) {
  return name.replace(/-/g, ' ');
}

/** 'github' for a folder with a sidebar, 'ado' for one with an `.order`, else 'github' only if it has a Home page. */
function kindOf(dir) {
  if (isFile(path.join(dir, '_Sidebar.md'))) return 'github';
  if (isFile(path.join(dir, '.order'))) return 'ado';
  return isFile(path.join(dir, 'Home.md')) ? 'github' : 'ado';
}

/**
 * The root of the Azure DevOps wiki that holds `dir`: the top-most ancestor (or `dir` itself) with a `.order`,
 * then up through any parent that holds `<folder>.md`, the page whose sub-pages the folder holds. The second step
 * finds a wiki whose own root has no `.order`. Returns undefined when no folder from `dir` up has a `.order`.
 */
function adoRootFor(dir) {
  let root = topmostOrder(dir);
  if (!root) return undefined;
  for (;;) {
    const parent = path.dirname(root);
    if (parent === root || !isFile(path.join(parent, path.basename(root) + '.md'))) return root;
    root = topmostOrder(parent) || parent;
  }
}

/** The top-most folder from `dir` up (itself included) that holds a `.order`. */
function topmostOrder(dir) {
  let found;
  for (let d = dir; ; d = path.dirname(d)) {
    if (isFile(path.join(d, '.order'))) found = d;
    if (path.dirname(d) === d) return found;
  }
}

function isInside(file, dir) {
  return file === dir || file.startsWith(dir + path.sep);
}

/**
 * Wiki roots from the `.order` and `_Sidebar.md` files found in a workspace. A folder holding `_Sidebar.md` is a
 * GitHub wiki. A `.order` file belongs to the Azure DevOps wiki `adoRootFor` gives, unless it sits inside a GitHub
 * wiki. Returns [{ kind, dir }] sorted by folder.
 */
function findWikiRoots(markerFiles) {
  const github = new Set();
  const orderDirs = new Set();
  for (const file of markerFiles) {
    const name = path.basename(file);
    if (name === '_Sidebar.md') github.add(path.dirname(file));
    else if (name === '.order') orderDirs.add(path.dirname(file));
  }
  const ado = new Set();
  for (const dir of orderDirs) {
    if ([...github].some((g) => isInside(dir, g))) continue;
    const root = adoRootFor(dir);
    if (root) ado.add(root);
  }
  // A root inside another root is part of it.
  const adoRoots = [...ado].filter((r) => ![...ado].some((o) => o !== r && isInside(r, o)));
  return [
    ...[...github].map((dir) => ({ kind: 'github', dir })),
    ...adoRoots.map((dir) => ({ kind: 'ado', dir })),
  ].sort((a, b) => compareNames(a.dir, b.dir));
}

// ---- Azure DevOps tree ----

function readOrder(dir) {
  const file = path.join(dir, '.order');
  if (!isFile(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function listDir(dir) {
  const pages = new Set();
  const folders = new Set();
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return { pages, folders };
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() || (entry.isSymbolicLink() && isDir(full))) folders.add(entry.name);
    else if (/\.md$/i.test(entry.name)) pages.add(entry.name.slice(0, -3));
  }
  return { pages, folders };
}

/**
 * Children of an Azure DevOps wiki folder: the `.order` entries first, then pages and folders it leaves out,
 * alphabetically. Each entry `X` is the page `X.md` with its sub-pages in folder `X/`. A folder with no `X.md`
 * takes its `README.md` as its page.
 */
function adoChildren(dir) {
  const { pages, folders } = listDir(dir);
  const known = new Map();
  for (const name of [...pages, ...folders]) known.set(name.toLowerCase(), name);
  const names = [];
  const seen = new Set();
  for (const line of readOrder(dir)) {
    const name = known.get(line.toLowerCase());
    if (name && !seen.has(name)) {
      names.push(name);
      seen.add(name);
    }
  }
  const rest = [...new Set([...pages, ...folders])].filter((n) => !seen.has(n)).sort(compareNames);
  return [...names, ...rest].map((name) => adoNode(dir, name, pages.has(name), folders.has(name)));
}

function adoNode(dir, name, hasPage, hasFolder) {
  let file = hasPage ? path.join(dir, name + '.md') : undefined;
  const children = hasFolder ? adoChildren(path.join(dir, name)) : [];
  if (!file) {
    const i = children.findIndex((c) => c.name.toLowerCase() === 'readme' && c.file && c.children.length === 0);
    if (i >= 0) {
      file = children[i].file;
      children.splice(i, 1);
    }
  }
  return { kind: file ? 'page' : 'folder', name, label: adoTitle(name), file, children };
}

function buildAdoTree(root) {
  return adoChildren(root);
}

// ---- GitHub tree ----

const LINK = /\[([^\]]+)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;

/** An HTML tag, but not a link's `<target>` or an `<https://...>` address. */
const TAG = /(?<!\]\(\s*)<\/?[a-z][a-z0-9-]*(?:\s[^>]*)?\/?>/gi;

/**
 * Parses `_Sidebar.md`: a line that is only bold or heading text starts a section, a list item's link is a page in
 * the current section, and any other link is a top-level page that closes the section. HTML tags and comments are
 * never shown: a `<summary>` is a section's title, and `</details>` closes the section its `<details>` holds.
 */
function parseSidebar(text) {
  const items = [];
  let section;
  // The section to go back to at each open <details>'s end: none for an outermost one.
  const outer = [];
  for (const raw of text.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    for (const [, close] of raw.matchAll(/<(\/?)details\b[^>]*>/gi)) {
      if (close) section = outer.pop();
      else outer.push(outer.length ? section : undefined);
    }
    const line = raw.replace(TAG, '').trim();
    if (!line) continue;
    const links = [...line.matchAll(LINK)];
    if (links.length === 0) {
      const title = line.replace(/^#{1,6}\s+/, '').replace(/^(\*\*|__)(.*)\1$/, '$2').trim();
      if (title) {
        section = { kind: 'section', label: title, children: [] };
        items.push(section);
      }
      continue;
    }
    const listed = /^([-*+]|\d+[.)])\s/.test(line);
    if (!listed) section = undefined;
    for (const [, label, target] of links) {
      const link = { kind: 'link', label: label.replace(/^(\*\*|__)(.*)\1$/, '$2'), target };
      (listed && section ? section.children : items).push(link);
    }
  }
  return items;
}

function listMarkdown(dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listMarkdown(full, out);
    else if (/\.md$/i.test(entry.name)) out.push(full);
  }
  return out;
}

/** The file a GitHub wiki link names, or undefined. GitHub page names are flat, so a page may sit in a subfolder. */
function githubTarget(target, byName) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) return undefined;
  let name = decodeEscapes(target.replace(/[?#].*$/, '')).replace(/^\.?\//, '');
  name = path.basename(name).replace(/\.md$/i, '');
  return byName.get(name.toLowerCase());
}

/**
 * A GitHub wiki's tree: `_Sidebar.md` sections and pages, then "Other pages" for those the sidebar leaves out.
 * With no sidebar, Home first and the rest alphabetically. Files starting with '_' are left out.
 */
function buildGithubTree(root) {
  const files = listMarkdown(root);
  const byName = new Map();
  for (const file of files) byName.set(path.basename(file, path.extname(file)).toLowerCase(), file);
  const pages = files.filter((f) => !path.basename(f).startsWith('_'));
  const used = new Set();
  const toNode = (link) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(link.target)) return undefined;
    const file = githubTarget(link.target, byName);
    if (file) used.add(file);
    return file
      ? { kind: 'page', name: link.target, label: link.label, file, children: [] }
      : { kind: 'missing', name: link.target, label: link.label, children: [] };
  };
  const nodes = [];
  const sidebar = path.join(root, '_Sidebar.md');
  if (isFile(sidebar)) {
    for (const item of parseSidebar(fs.readFileSync(sidebar, 'utf8'))) {
      if (item.kind === 'section') {
        const children = item.children.map(toNode).filter(Boolean);
        nodes.push({ kind: 'section', name: item.label, label: item.label, children });
      } else {
        const node = toNode(item);
        if (node) nodes.push(node);
      }
    }
  }
  const pageNode = (file) => {
    const name = path.basename(file, path.extname(file));
    return { kind: 'page', name, label: githubTitle(name), file, children: [] };
  };
  const rest = pages
    .filter((f) => !used.has(f))
    .sort((a, b) => {
      const home = (f) => (path.basename(f).toLowerCase() === 'home.md' ? 0 : 1);
      return home(a) - home(b) || compareNames(path.basename(a), path.basename(b));
    })
    .map(pageNode);
  if (nodes.length === 0) return rest;
  if (rest.length) nodes.push({ kind: 'section', name: 'Other pages', label: 'Other pages', children: rest });
  return nodes;
}

function buildTree(wiki) {
  return wiki.kind === 'github' ? buildGithubTree(wiki.dir) : buildAdoTree(wiki.dir);
}

module.exports = {
  adoRootFor,
  adoTitle,
  buildAdoTree,
  buildGithubTree,
  buildTree,
  decodeEscapes,
  findWikiRoots,
  githubTitle,
  isDir,
  isFile,
  isInside,
  kindOf,
  parseSidebar,
};
