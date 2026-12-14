# AI Transformation

A delivery workbench built as an extension of official VS Code. It brings together a project's living wiki,
backlog, repositories and pipelines, for developers and project managers alike. This is early work: today the
extension is the Wiki Viewer described below. The plan, the decisions and the backlog are in the
[wiki](https://github.com/Causality-Tools/AI-Transformation/wiki).

The repository was called `vsc-wiki-viewer`. The extension keeps its identity, `causality-tools.wiki-viewer`,
and every `wikiViewer.*` command and setting, so an installed copy updates in place.

## Wiki Viewer

Read a GitHub wiki or an Azure DevOps wiki inside VS Code, the way the site shows it: pages in the wiki's own
order in the side bar, and links, images and `[[_TOC_]]` working in the Markdown preview.

VS Code's built-in Markdown preview already renders pages and front matter, follows links between pages, and
resolves GitHub-style links that leave out `.md`. This extension adds only what a wiki needs on top:

- **A Wiki view in the Explorer.** It lists each wiki in the workspace in its own order: the sections and
  links of `_Sidebar.md` for a GitHub wiki, or the `.order` file in each folder for an Azure DevOps wiki. A
  click opens the page in the Markdown preview, and the page you are reading stays highlighted, including
  after you follow a link.
- **Azure DevOps links in the preview.** Azure DevOps wikis link from the wiki's root (`/Page`,
  `/.attachments/image.png`). VS Code resolves those from the workspace folder, so they break. The extension
  rewrites them on each page of an Azure DevOps wiki:
  - It adds the `.md` that page links leave out, and opens a folder's `README.md` when the folder has no page
    of its own.
  - It finds file names that keep a literal `%2D`, as Azure DevOps writes them.
- **`[[_TOC_]]`.** It becomes the page's table of contents, linked to the preview's own heading anchors.

The Wiki Viewer is plain JavaScript and runs without a build.

### Install

1. Clone this repo.
2. In VS Code, run **Developer: Install Extension from Location…** from the Command Palette and choose the
   clone's folder.
3. Run **Developer: Reload Window**.

To try a change without installing it, open the folder in VS Code and press F5. That starts an Extension
Development Host window with the extension loaded.

### How it finds wikis

It searches the workspace for `_Sidebar.md` and `.order` files and treats them as follows:

- **GitHub wiki:** a folder holding `_Sidebar.md`.
- **Azure DevOps wiki:** the top-most folder with an `.order` file.
  - A copied wiki whose root folder has no `.order` is still found whole. The extension climbs from each
    sub-page folder `X/` to the folder that holds `X.md`.

Folders in `files.exclude` and `search.exclude` are skipped, as are `.git`, `node_modules` and `target`.
To keep a folder of copies out of the tree, add it to `search.exclude`.

To name the wikis yourself, set `wikiViewer.roots`. It takes absolute paths, or paths relative to the first
workspace folder.

### Page order

- **Azure DevOps:**
  - Each line `X` of a folder's `.order` is the page `X.md`, with its sub-pages in folder `X/`.
  - Pages and folders the `.order` leaves out follow, alphabetically.
  - A folder with no page of its own takes its `README.md`.
  - Titles follow Azure DevOps: a `-` in the file name is a space, and `%2D` is a dash.
- **GitHub:**
  - A line of `_Sidebar.md` that is only bold text starts a section, and the list links under it are its pages.
  - Pages the sidebar leaves out are listed under "Other pages".
  - With no sidebar, Home comes first and the rest follow alphabetically.

### Notes

- Pages open in the classic **Markdown Preview**. VS Code's newer rich Markdown editor does not load
  extensions' markdown-it plugins, so links and `[[_TOC_]]` would not work there.
- VS Code's link checker still flags root-relative links in the text editor. To quiet it in a workspace of
  Azure DevOps wikis, set `markdown.validate.fileLinks.enabled` to `ignore`.
- Not supported: `[[_TOSP_]]`, `::: mermaid` blocks, and GitHub's `[[Page Name]]` links.

## Design system

`src/design/tokens.mts` names one colour per role (surfaces, text, accent, borders, states, code), for a dark
and a light theme. The values are a starting palette, not an approved brand. The same tokens produce:

- the colour themes **AI Transformation Dark** and **AI Transformation Light** (`themes/`), which carry the
  palette into the native workbench and the editor;
- `--at-*` CSS custom properties for the Studio's webviews. In VS Code's high-contrast themes these defer to the
  theme's own colours.

A unit test measures every foreground and background pairing the product draws against WCAG 2.2 AA: 4.5:1 for
text, 3:1 for control borders and focus.

## Develop

Node 22.18 or later. Install the locked development tools (install scripts are off, see `.npmrc`):

```sh
npm ci
npm run build       # themes/ from the tokens, and dist/ for the Studio
npm run check       # type-check the TypeScript
npm test            # node --test: wiki model, link rewriting, table of contents, design tokens
npm run test:host   # the extension in a real VS Code window, on made-up wikis
```

The Wiki Viewer's own files are JavaScript. New code is TypeScript in `.mts` files, which Node runs directly, so
`npm test` needs no build. `dist/` is built output and is not committed; `themes/` is committed, and a test
fails when it no longer matches the tokens.

The tests build small made-up wikis in a temporary folder. `npm run test:host` starts the installed VS Code as an
Extension Development Host, with its own empty profile, and closes it when the checks finish. It checks:

- activation and the commands;
- that both kinds of wiki are found, and that `wikiViewer.roots` is honoured;
- the preview's real HTML for root-relative links, `%2D` names, attachments and `[[_TOC_]]` anchors;
- that a page opens in the Markdown preview;
- that both colour themes load.

Set `VSCODE_BIN` when VS Code is not installed in the usual place.

A script cannot click, so after a change also check by hand:

1. Click the links in a page of each kind of wiki, and each `[[_TOC_]]` entry.
2. Switch tabs and follow a link: the tree should highlight the page each time.
3. Edit an `.order` file or `_Sidebar.md`: the tree should refresh.

## Licence

Apache-2.0. See [LICENSE](LICENSE).
