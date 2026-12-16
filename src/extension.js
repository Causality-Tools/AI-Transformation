'use strict';

const path = require('path');
const vscode = require('vscode');
const model = require('./wikiModel');
const { wikiPlugin } = require('./markdownIt');

// The built-in Markdown preview as an editor. Its rendering loads markdown-it plugins; the rich Markdown editor's
// does not, so pages open here.
const PREVIEW = 'vscode.markdown.preview.editor';
// VS Code's own rich Markdown editor. It changes only the text a person types over, so a page keeps its formatting.
const EDITOR = 'vscode.markdown.editor';
// The last is the Studio's made-up demo project: it shows only in its own panel, never as a workspace's wiki, even
// in a clone of this repository. Naming it in wikiViewer.roots still shows it.
const ALWAYS_EXCLUDED = ['**/.git/**', '**/node_modules/**', '**/target/**', '**/examples/demo-atlas/**'];
const MARKER = /(^|[\\/])(\.order|_Sidebar\.md)$/;

/** Wikis found in the workspace, [{ kind, dir, label }]. */
let wikis = [];

/** The wiki that holds a file: the deepest known root, else an Azure DevOps root found on disk. */
function rootFor(fsPath) {
  let best;
  for (const wiki of wikis) {
    if (model.isInside(fsPath, wiki.dir) && (!best || wiki.dir.length > best.dir.length)) best = wiki;
  }
  if (best) return best;
  const dir = model.adoRootFor(path.dirname(fsPath));
  return dir ? { kind: 'ado', dir } : undefined;
}

/** `files.exclude` and `search.exclude`, so a folder kept out of search is kept out of the tree too. */
function excludeGlob() {
  const globs = new Set(ALWAYS_EXCLUDED);
  for (const key of ['files.exclude', 'search.exclude']) {
    const setting = vscode.workspace.getConfiguration().get(key) || {};
    for (const [glob, on] of Object.entries(setting)) {
      // A glob group cannot nest inside the one built here; `when` conditions are left out.
      if (on === true && !/[{}]/.test(glob)) globs.add(glob);
    }
  }
  return `{${[...globs].join(',')}}`;
}

async function detect() {
  const folders = vscode.workspace.workspaceFolders || [];
  const configured = vscode.workspace.getConfiguration('wikiViewer').get('roots') || [];
  let roots;
  if (configured.length) {
    roots = configured
      .map((p) => (path.isAbsolute(p) ? p : folders[0] && path.join(folders[0].uri.fsPath, p)))
      .filter((dir) => dir && model.isDir(dir))
      .map((dir) => ({ kind: model.kindOf(dir), dir }));
  } else {
    const found = await vscode.workspace.findFiles('**/{.order,_Sidebar.md}', excludeGlob());
    roots = model.findWikiRoots(found.filter((u) => u.scheme === 'file').map((u) => u.fsPath));
  }
  return roots.map((r) => {
    const relative = vscode.workspace.asRelativePath(r.dir, folders.length > 1);
    return { ...r, label: relative && relative !== r.dir ? relative : path.basename(r.dir) };
  });
}

class WikiTree {
  constructor() {
    this.changed = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.changed.event;
    this.roots = [];
    this.byFile = new Map();
  }

  rebuild() {
    this.byFile.clear();
    // When the pages were last read from disk, for anything that reports them.
    this.builtAt = new Date();
    this.roots = wikis.map((wiki) => {
      const node = {
        kind: 'wiki',
        label: wiki.label,
        wiki,
        children: model.buildTree(wiki),
      };
      this.link(node, undefined, `wiki:${wiki.dir}`);
      return node;
    });
    // The title bar's Edit and Done show only on a wiki's own pages, not on every Markdown file.
    vscode.commands.executeCommand('setContext', 'aiTransformation.wikiPages', [...this.byFile.keys()]);
    this.changed.fire();
  }

  link(node, parent, id) {
    node.parent = parent;
    node.id = id;
    if (node.file) {
      // As VS Code writes it, which on Windows differs in the case of the drive letter.
      const key = vscode.Uri.file(node.file).fsPath;
      if (!this.byFile.has(key)) this.byFile.set(key, node);
    }
    const used = new Map();
    for (const child of node.children) {
      const key = child.file || `${child.kind}:${child.name}`;
      const n = (used.get(key) || 0) + 1;
      used.set(key, n);
      this.link(child, node, `${id}/${key}${n > 1 ? `#${n}` : ''}`);
    }
  }

  nodeFor(fsPath) {
    return this.byFile.get(fsPath);
  }

  getChildren(node) {
    return node ? node.children : this.roots;
  }

  getParent(node) {
    return node.parent;
  }

  getTreeItem(node) {
    const { Collapsed, Expanded, None } = vscode.TreeItemCollapsibleState;
    const state = node.children.length === 0 ? None : node.kind === 'wiki' && this.roots.length === 1 ? Expanded : Collapsed;
    const item = new vscode.TreeItem(node.label, state);
    item.id = node.id;
    switch (node.kind) {
      case 'wiki':
        item.iconPath = new vscode.ThemeIcon('book');
        item.description = node.wiki.kind === 'github' ? 'GitHub wiki' : 'Azure DevOps wiki';
        item.tooltip = node.wiki.dir;
        break;
      case 'section':
        item.iconPath = new vscode.ThemeIcon('list-tree');
        break;
      case 'folder':
        item.iconPath = vscode.ThemeIcon.Folder;
        break;
      case 'missing':
        item.iconPath = new vscode.ThemeIcon('warning');
        item.description = 'no such page';
        item.tooltip = `The sidebar links to "${node.name}", which has no page.`;
        break;
      default:
        item.resourceUri = vscode.Uri.file(node.file);
        item.tooltip = vscode.workspace.asRelativePath(node.file);
        item.contextValue = 'page';
        item.command = { command: 'wikiViewer.openPage', title: 'Open Page', arguments: [node] };
    }
    return item;
  }
}

function activeUri() {
  const tab = vscode.window.tabGroups.activeTabGroup && vscode.window.tabGroups.activeTabGroup.activeTab;
  const input = tab && tab.input;
  if (input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom) return input.uri;
  if (input instanceof vscode.TabInputTextDiff) return input.modified;
  return undefined;
}

/** The page a command is about: a tree node, the file VS Code names from an editor's title, or the open tab's. */
function pageUri(target) {
  if (target instanceof vscode.Uri) return target;
  return target && target.file ? vscode.Uri.file(target.file) : activeUri();
}

/** Whether this VS Code has the rich Markdown editor. Older ones do not. */
function hasEditor() {
  const builtIn = vscode.extensions.getExtension('vscode.markdown-language-features');
  const editors = (builtIn && builtIn.packageJSON.contributes && builtIn.packageJSON.contributes.customEditors) || [];
  return editors.some((e) => e.viewType === EDITOR);
}

/** Shows a page in another of its views, in place of the one open in this group. */
async function swapView(uri, viewType) {
  const group = vscode.window.tabGroups.activeTabGroup;
  const isOld = (t) =>
    t.input instanceof vscode.TabInputCustom &&
    [PREVIEW, EDITOR].includes(t.input.viewType) &&
    t.input.viewType !== viewType &&
    t.input.uri.toString() === uri.toString();
  const pinned = group.tabs.some((t) => isOld(t) && !t.isPreview);
  await vscode.commands.executeCommand('vscode.openWith', uri, viewType, { preview: viewType === PREVIEW && !pinned });
  const old = vscode.window.tabGroups.activeTabGroup.tabs.filter(isOld);
  if (old.length) await vscode.window.tabGroups.close(old, true);
}

/** Opens a page ready to type in: in the rich editor, or as its source text where there is none. */
async function editPage(uri) {
  if (hasEditor()) {
    try {
      return await swapView(uri, EDITOR);
    } catch (err) {
      console.error('[ai-transformation] the Markdown editor did not open', err);
    }
  }
  await vscode.window.showTextDocument(uri, { preview: false });
}

/** Saves the page and goes back to reading it. A page that cannot be saved stays open as it is. */
async function readPage(uri) {
  const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
  if (doc && doc.isDirty && !(await doc.save())) return;
  await swapView(uri, PREVIEW);
}

/** Pages in a tree node, and the first page in the wiki's own order. */
function pagesOf(node) {
  let pages = 0;
  let home;
  const walk = (n) => {
    if (n.file) {
      pages += 1;
      home = home || n.file;
    }
    n.children.forEach(walk);
  };
  walk(node);
  return { pages, home };
}

/** The Studio (dist/studio.js, built from src/studio). Loaded in a guard: without it the wiki still works. */
function loadStudio(context, wiki) {
  try {
    require('../dist/studio.js').activate(context, wiki);
  } catch (err) {
    console.error('[ai-transformation] the Studio views did not load; the wiki still works', err);
    const notice = 'The Studio views could not load. The Wiki views still work. Details are in the extension log.';
    try {
      const nav = vscode.window.createTreeView('aiTransformation.nav', {
        treeDataProvider: { getChildren: () => [], getTreeItem: (x) => x },
      });
      nav.message = notice;
      context.subscriptions.push(nav);
    } catch {
      // The Studio got as far as registering its own view.
    }
    const commands = context.extension.packageJSON.contributes.commands.map((c) => c.command);
    for (const id of commands.filter((c) => c.startsWith('aiTransformation.'))) {
      try {
        // Not returned: a caller would wait until the person dismisses the warning.
        context.subscriptions.push(vscode.commands.registerCommand(id, () => void vscode.window.showWarningMessage(notice)));
      } catch {
        // The Studio got as far as registering its own command.
      }
    }
  }
}

/** This extension under the name it had before 0.10.0. VS Code takes it for another one, with the same commands. */
const FORMER = 'causality-tools.wiki-viewer';

/** Steps aside for a copy under the former name, and offers to take it away. Two cannot run in one window. */
async function replaceFormer() {
  const remove = 'Remove It and Reload';
  const choice = await vscode.window.showWarningMessage(
    'AI Transformation is installed twice. The older copy, causality-tools.wiki-viewer, is the one running. Removing it reloads this window and leaves your settings as they are now: to have back the ones from before Complete Setup, run Undo Setup first.',
    remove,
  );
  if (choice !== remove) return;
  try {
    await vscode.commands.executeCommand('workbench.extensions.uninstallExtension', FORMER);
    await vscode.commands.executeCommand('workbench.action.reloadWindow');
  } catch (err) {
    console.error('[ai-transformation] the old version could not be removed', err);
    void vscode.window.showErrorMessage('The old version could not be removed. Uninstall it in the Extensions view, then reload the window.');
  }
}

function activate(context) {
  if (vscode.extensions.getExtension(FORMER)) {
    void replaceFormer();
    return { extendMarkdownIt: (md) => md };
  }
  const tree = new WikiTree();
  // The same pages in two places: the Explorer, and the Studio's own side bar.
  const explorer = vscode.window.createTreeView('wikiViewer.pages', { treeDataProvider: tree, showCollapseAll: true });
  const studio = vscode.window.createTreeView('aiTransformation.wiki', { treeDataProvider: tree, showCollapseAll: true });
  const views = [explorer, studio];
  let loaded = false;

  // Highlights the current page in each view that is showing. Revealing in a hidden view would open it, so a
  // hidden view is left alone unless asked to focus, and then only the Explorer's opens.
  const reveal = (focus = false) => {
    const uri = activeUri();
    const node = uri && uri.scheme === 'file' ? tree.nodeFor(uri.fsPath) : undefined;
    if (!node) return;
    const showing = views.filter((v) => v.visible);
    const targets = showing.length ? showing : focus ? [explorer] : [];
    targets.forEach((v, i) => v.reveal(node, { select: true, focus: focus && i === 0, expand: false }).then(undefined, () => {}));
  };

  // Only a wiki's own pages: not the demo's, which are part of the extension, nor any other Markdown file.
  const onPage = (act) => (target) => {
    const uri = pageUri(target);
    return uri && uri.scheme === 'file' && tree.nodeFor(uri.fsPath) ? act(uri) : undefined;
  };

  const load = async () => {
    try {
      wikis = await detect();
    } catch (err) {
      console.error('[ai-transformation] finding wikis failed', err);
      wikis = [];
    }
    loaded = true;
    tree.rebuild();
    const message = wikis.length
      ? undefined
      : 'No wiki found: no folder holds a _Sidebar.md or an .order file. Set wikiViewer.roots to name one.';
    for (const v of views) v.message = message;
    reveal();
    // The Refresh command returns what it found, for scripts and tests.
    return wikis.map(({ kind, dir, label }) => ({ kind, dir, label }));
  };

  let timer;
  const later = (fn) => {
    clearTimeout(timer);
    timer = setTimeout(fn, 300);
  };
  const onFile = (uri, created) => {
    if (MARKER.test(uri.fsPath)) {
      if (created || !rootFor(uri.fsPath) || wikis.length === 0) later(load);
      else later(() => (tree.rebuild(), reveal()));
    } else if (wikis.some((w) => model.isInside(uri.fsPath, w.dir))) {
      later(() => (tree.rebuild(), reveal()));
    }
  };
  const watcher = vscode.workspace.createFileSystemWatcher('**/{.order,*.md}');

  context.subscriptions.push(
    explorer,
    studio,
    watcher,
    watcher.onDidCreate((uri) => onFile(uri, true)),
    watcher.onDidDelete((uri) => onFile(uri, true)),
    watcher.onDidChange((uri) => MARKER.test(uri.fsPath) && onFile(uri, false)),
    vscode.commands.registerCommand('wikiViewer.refresh', load),
    vscode.commands.registerCommand('wikiViewer.revealCurrent', () => reveal(true)),
    vscode.commands.registerCommand('wikiViewer.openPage', (node) =>
      vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(node.file), PREVIEW, {
        preview: true,
        preserveFocus: true,
      }),
    ),
    vscode.commands.registerCommand('aiTransformation.editPage', onPage(editPage)),
    vscode.commands.registerCommand('aiTransformation.readPage', onPage(readPage)),
    vscode.commands.registerCommand('wikiViewer.openSource', (node) => {
      const target = pageUri(node);
      if (target) vscode.window.showTextDocument(target, { preview: false });
    }),
    vscode.window.tabGroups.onDidChangeTabs(() => reveal()),
    vscode.window.tabGroups.onDidChangeTabGroups(() => reveal()),
    ...views.map((v) => v.onDidChangeVisibility((e) => e.visible && reveal())),
    vscode.workspace.onDidChangeWorkspaceFolders(() => later(load)),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (['wikiViewer', 'files.exclude', 'search.exclude'].some((k) => e.affectsConfiguration(k))) later(load);
    }),
  );

  load();

  loadStudio(context, {
    list: () =>
      loaded ? tree.roots.map((n) => ({ kind: n.wiki.kind, dir: n.wiki.dir, label: n.wiki.label, ...pagesOf(n) })) : undefined,
    observedAt: () => (loaded ? tree.builtAt : undefined),
    onDidChange: tree.onDidChangeTreeData,
    openPage: (file) => vscode.commands.executeCommand('wikiViewer.openPage', { file }),
  });

  return {
    extendMarkdownIt(md) {
      return wikiPlugin(md, { rootFor });
    },
  };
}

function deactivate() {}

module.exports = { activate, deactivate };
