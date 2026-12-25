# AI Transformation

One place in VS Code for everything a project is made of: its wikis, backlog, pull requests, pipelines and repositories,
from Azure DevOps and GitHub, for developers and project managers alike. It sets up
[Claude Code](https://code.claude.com/docs) too, so that Claude knows where everything is. This is early work. The plan, the
decisions and the backlog are in the [wiki](https://github.com/Causality-Tools/AI-Transformation/wiki).

## Start

1. Install **AI Transformation** from VS Code's Extensions view, once it is published there, or from a `.vsix` file with **Extensions: Install from VSIX…**
   in the Command Palette.
2. On **Home**, press **Complete Setup** for the look, if you want it.
3. Press **New project** and paste your Azure DevOps and GitHub addresses, or open a folder that has a
   [project file](#the-project-file).
4. Press **Clone what is missing**, then **Set Up Claude**.

You need Git, and [Node.js](https://nodejs.org) for Claude's connection to Azure DevOps. Claude Code is needed only for the
parts that use Claude. No token, no Azure CLI.

**If you had version 0.9.0 or earlier:** it was installed as `causality-tools.wiki-viewer`. From 0.10.0 it is
`causality-tools.ai-transformation`, which VS Code takes for another extension, so the old one does not update by itself. Install
the new one and press **Remove It and Reload** when it asks, which reloads the window. If you may want the settings you had before Complete Setup, run
**AI Transformation: Undo Setup** first: only the old copy remembers them. Every `wikiViewer.*` command and setting keeps its name.

## Home and setup

Installing the extension gives VS Code the Causality Tools look, as defaults that any setting of your own beats:

- the **AI Transformation Dark** colour theme;
- your project's name, then "Causality Tools", in the title bar;
- **Home** in place of VS Code's own start page.

**Complete Setup** does the rest in one click. It makes VS Code use our colours, light or dark to match your
computer, and replaces any theme, title or start page you had set yourself. It says first what it will change, and
it opens the Studio side bar. You will find it on Home, at the top of the Studio side bar, in the Command Palette
(**AI Transformation: Complete Setup**), and once in a notification if Home is not showing.

**Light or dark** is one click on the Overview: **Light**, **Dark** or **Match computer**, at the top right. From the
Command Palette, **AI Transformation: Switch Between Light and Dark** does the same.

**AI Transformation: Undo Setup** puts your earlier settings back exactly, a light or dark choice made on the Overview
since then included. A setting you changed after setup stays as
you left it. Setup leaves the colours alone if you use a high-contrast theme. Run it before you uninstall the
extension: what setup wrote is in your own settings, so it outlives the extension.

**Home** shows the Causality Tools mark and the ways in: the Overview, New project, the demo project and your wikis. It opens by
itself when nothing else is open, and makes way when you open something. If you close it, it stays closed until you
next open a file or restart. **AI Transformation: Open Home** opens it at any time, and that one stays until you close
it. To stop it opening by itself, turn off `aiTransformation.home.openAutomatically`.

The extension now starts with every VS Code window, so that Home can open, and looks for wikis once in each. In a
folder you have not trusted, VS Code turns the extension off and looks like itself.

Light or dark following is asked for, not a default, because VS Code would then draw our theme over one you had
chosen.

## Studio

The **AI Transformation** icon in the activity bar opens the Studio side bar, which has two views:

- **Studio** lists the sections. Overview, Living Wiki, Backlog, Pull Requests, Pipelines, Repositories, Claude, Status and Agent Skills
  work today. The rest are listed as "Not available yet" until they have a data source.
- **Living Wiki** shows the same page tree as the Explorer's Wiki view.
- **One Studio editor.** Every other row switches it to that row's page alone, and the editor's title names the page. A
  card's **Show all** switches it too, and the way back from an item, a pull request or a run leads to its feature's page.

**AI Transformation: Open Overview** opens a dashboard in the editor area. It shows only what it has read: the
wikis in this workspace, their page counts and when they were read, with a button to open each one, and the project's
backlog, pull requests, pipelines and repositories. A section with no data source says so; nothing on it is made up.
The cards stand in three columns, or two or one where the window is narrower.

### New project

**New Project**, on Home and in the Command Palette, makes a project from the addresses you already have:

1. Choose the folder to hold the whole project. Clones already at its top are found, and stay where they are.
2. Paste your Azure DevOps and GitHub addresses, as your browser shows them: a project, repository, wiki, board or pipeline.
3. Sign in with your Microsoft work account to tick what belongs to the project from a list, or go on with only what you pasted.
4. Choose whose backlog to show, the project's name and how confidential it is.

It shows what it will write, then makes the [project file](#the-project-file). Then it offers **Clone What Is Missing** and
[Set Up Claude](#claude), so that you and Claude both have everything in one folder. Share the project file with your team, and
each person needs only those last two.

**Clone What Is Missing** also works on its own: the Overview says when a wiki or repository is not on this computer. You tick
the ones you want, and VS Code's own Git support clones them, with the sign-in Git already has. It never touches a folder that is
already there. If the project file names a branch that does not exist, it offers to put that right.

GitHub repositories are taken at their address: the branch is taken to be `main` until the clone says otherwise.

### Repositories

The Overview's **Repositories** card shows each repository's branch, uncommitted files, and commits to push and pull. It
reads them through VS Code's own Git support and never fetches or changes anything by itself, so "to push" and "to
pull" are as of your last fetch.

With a [project file](#the-project-file) at the top of the open folder, the Overview takes the project's name and lists
that project's repositories. It says so when one is not on this computer yet, or when its folder holds a different
repository. Without one, it lists the repositories open in the window.

### Backlog

With a [project file](#the-project-file) that names a `backlog`, the Overview's **Backlog** card shows it, with a list
that opens each item:

- **On Azure DevOps**, the team's current sprint: how many items are done and how many are in each kind of state. With
  no sprint now, or when the last one has ended, it shows the project's open items. With no `team` in the file, it uses
  the project's default team.
- **On GitHub**, one of the project's repositories' issues, with the open milestone due next as the sprint; with none due
  today or later, its open issues. GitHub says only whether an issue is open or closed, so that is all it shows. One
  closed as not planned or as a duplicate is left out, as a removed item is.
- **In a wiki**, stories on the Backlog pages of one of the project's wikis, written in
  [one plain form](https://github.com/Causality-Tools/AI-Transformation/wiki/Wiki-Backlog). It shows the first milestone with
  something left to build, and works out from each story's own line whether it is ready, in progress, in test or done. A
  milestone is built once nothing in it can still be built, and the page says how many of its stories a person still has to
  try or is holding up. It is read from this computer, with no sign-in, and again whenever a page is saved.

**Choose a backlog**, on the Backlog page or as **AI Transformation: Choose a Backlog**, lets you pick it from lists rather than
type it: for GitHub, one of the project file's repositories, with nothing asked of GitHub; for a wiki, one of the file's own; for Azure DevOps, an
organisation, then its project and team, read as you once you sign in. It says what it will write and writes only after
your yes, as an edit in VS Code: `backlog`, and, for an Azure DevOps project the file does not have yet, one new provider.
**Change the backlog** and **Remove it** are on the same page. Removing never takes out a provider.

For Azure DevOps and GitHub, press **Connect** and sign in: with your Microsoft work account for Azure DevOps, or with GitHub. Neither is contacted
before that, unless you signed in while making the project. One sign-in covers every card that reads from the same place.

- **It only reads.** Nothing in Azure DevOps can be changed from here. You see what your own account may see.
- **VS Code does the sign-in** and keeps it, under its Accounts menu. The extension asks VS Code for access each time,
  sends it to Azure DevOps only, and never stores, logs or shows it. There is no token to create and nothing else to
  install. It remembers only that you connected to that organisation.
- **The access it asks for is wider than it uses.** It is the usual Azure DevOps access, which covers whatever your
  account can do there. That this extension only reads is a rule in its own code, not a limit Microsoft enforces.
- **What is shown says how fresh it is.** If a refresh fails, the last reading stays, marked **Out of date**. If you sign
  out or lose access, it is dropped at once. Nothing read is written to disk.
- **Disconnect**, under the project's name, forgets the connection for every card. Your account stays signed in to VS Code
  until you sign out there.

Your organisation may have to approve VS Code's sign-in first. If so, the card shows Microsoft's reason. Personal
Microsoft accounts are not supported. It reads up to 400 items, and says so when there are more. Item text is plain:
formatting, links and pictures are on the item's own page, one click away.

### Pull requests

The **Pull requests** card covers the repositories in the project file, on Azure DevOps and on GitHub: how many pull requests
are open, how many await review, and how many merged in the last 14 days. Each opens to its branches, its reviewers and where
they stand, its linked work items or the issues it closes, what checked it and its description, with a button for its own
page. You cannot approve, merge or comment from here.

- **Each has its own sign-in.** Azure DevOps uses your Microsoft work account. GitHub uses your GitHub account, through VS Code.
  Connect one or both; the card says which repositories are not read.
- **GitHub will ask you to allow more than this needs.** It has no read-only choice that covers private repositories, so its
  page says that repositories can be changed too. This extension asks GitHub, as you, only fixed questions that read.

- **"Awaiting review"** means open, not a draft, with nobody asking for changes and an approval still missing. More may be
  asked for before it can merge.
- **On GitHub,** an organisation may have to approve VS Code's sign-in, or ask for its own single sign-on first. The card says so.
- **A repository it cannot read is named** on the card, with the reason, and the rest are still shown.

### Pipelines

The **Pipelines** card shows each pipeline's latest run on Azure DevOps, with what failed first, and when it last succeeded. A
run opens to its result, branch and commit, what started it, its stages, and the pull request it checked. Nothing can be
started, stopped or approved from here.

- **Which pipelines.** The ones your project file names under `pipelines`. If it names none, the ones that build the project's
  Azure DevOps repositories, as long as they are in the same Azure DevOps project.
- **The definition is kept apart from the run.** **Open the file** opens the pipeline's file from your clone as it is now; the
  run may have used another version. A pipeline set up on the website has no file, and the card says so.
- **Not shown yet:** test results and classic releases.

### Claude

AI Transformation is built around [Claude Code](https://code.claude.com/docs). **Set Up Claude** shows it where everything in your
project is, from the [project file](#the-project-file). It writes these into your project's folder, after showing you each change:

| File | What it gives Claude |
|---|---|
| `.claude/ai-project.md` | A map: each wiki and repository and its folder, the backlog, the pipelines, and a few working rules |
| `.mcp.json` | A connection to each Azure DevOps organisation, through [Microsoft's own connector](https://github.com/microsoft/azure-devops-mcp) |
| `.claude/settings.json` | Claude Code must ask you before it uses anything that can change Azure DevOps, and before a push, in every mode |
| `CLAUDE.md` | A start for your own rules. If you have one already, it gains one line |

- **You approve the connection once**, when Claude Code asks, and sign in with your Microsoft work account in the browser. No token.
  It needs [Node.js](https://nodejs.org), because the connector runs on your computer.
- **What you already have stays.** It adds only what is missing, and leaves alone a file it cannot read or that is a link.
- **The Claude card** says what Claude can and cannot see: repositories, wikis, backlog, pull requests and pipelines.
- **GitHub:** Claude reads code, wikis and history from your clones. It has no connection for pull requests and issues yet.
- **Off for `restricted` projects.** Claude Code sends what it reads to Anthropic, through your own Claude account.

**What Claude is told**, on the Claude page, lists every file Claude Code reads as instructions or memory when it works in
this folder, where [its own pages](https://code.claude.com/docs/en/memory) say it reads them:

- **Your organisation:** the `CLAUDE.md` an administrator sets for everyone on the computer. It can be opened, not deleted.
- **You, in every project:** your `CLAUDE.md`, rules, subagents, commands and output styles in `~/.claude` (or the folder
  `CLAUDE_CONFIG_DIR` names).
- **Folders above this one:** each one's `CLAUDE.md` and `CLAUDE.local.md`.
- **This workspace:** its `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`, rules, subagents, commands and output styles,
  and the `CLAUDE.md` of a folder in it, read when Claude works there.
- **Every file pulled in with `@path`**, four steps deep, beside the file that pulls it in.
- **Claude's memory** of this folder and of each clone in the project file: `MEMORY.md` and the memories it lists.

Each row says when Claude Code reads the file. **Open** opens it in VS Code's own editor. **Delete** asks first, then moves it
to the Trash (or deletes it for good when VS Code's `files.enableTrash` is off). Deleting a memory takes its line out of
`MEMORY.md` too. Shown for every project, restricted ones too: it reads files on this computer and sends nothing. Skills are on
the Agent Skills page.

### Agent Skills

A [skill](https://code.claude.com/docs/en/skills) teaches Claude Code one kind of task: a folder holding a `SKILL.md`, whose
description Claude reads to know when to use it. **Agent Skills** lists every skill Claude Code finds for the workspace, and those
you could give it, as cards: **Directly installed** first, then **AI Transformation**, then one for each other category, each
row with one switch. Each card folds to its heading; the two first are open when the page opens, the rest folded.

| From | Where | What you can do |
|---|---|---|
| This workspace | `.claude/skills` in the project's folder | Edit |
| Your own | `.claude/skills` in your home folder. Claude Code uses yours when the project has one of the same name | Edit |
| Skills library | The `skills` folder of the GitHub repository `Causality-Tools/Agentic-Skills-Library`, which is public: read with no sign-in | Read, or switch on |

What is in the workspace without having come from a source, and your own, are **Directly installed**. A skill copied from the
library stands in its category's card.

- **AI Transformation's own skills are in the library**, in its **AI Transformation** category: **project-map** (where
  everything is), **backlog** (the sprint and work items), **pull-request-review**, **pipeline-failure** (why a run failed),
  **wiki-page** (one page in the wiki's own conventions), and a skill that builds a workspace's wiki and keeps it true for
  each kind of workspace: **software-workspace-wiki**, **rfp-workspace-wiki**, **direct-sales-workspace-wiki** and
  **marketing-website-workspace-wiki**. Each reads first and asks before it changes anything. The extension no longer ships
  skills of its own.
- **Every skill has one switch.** Switching on one the project does not have copies its folder into the project's
  `.claude/skills` first; you are asked the first time in a project. Nothing there is replaced.
- **Every category has one switch too**, in its card's heading: **On** when all its skills are, **Off** when none are, **Some
  on** between. On copies in those the workspace lacks, after a yes each time, naming them; off switches each one off. What is
  installed directly has no such switch.
- **The skills library is read from GitHub with no sign-in**, because it is public: every skill in it is listed, when the
  Studio first shows a project and again when you ask. A read is two questions of GitHub's API, which answers 60 an hour from
  a computer with no sign-in, then each `SKILL.md`, kept so that reading again fetches only what changed. A project that
  already has skills from the library is also looked at when it opens, fetching only what those skills need. Only if GitHub will
  not answer that way, and you have connected to GitHub, is it read with your own account. Switching one of its skills on
  fetches its text files at the commit that was read; a picture or a link in it is left out, and a name that could lead out
  of its folder refuses the skill.
- **A copy remembers where it came from**, in `.skill-origin.json` beside its `SKILL.md`: the source and a fingerprint of its
  files, and for the library the repository and commit, never a folder on your computer. The table says when it is newer there or changed here. **Update** makes an unchanged
  copy the same as its source; one you changed is never written over, and **Compare with Claude** asks Claude to show the differences.
- **You are told of newer versions when a project opens**, once for each, with **Update All** and **See What Changed**. The page
  lists them above the tables: from which version to which, the files that differ and the commands that are new or gone. **See what
  changed** shows the two side by side in VS Code. **Update all** asks once, naming them, and leaves alone any you changed. To
  stop the notice, turn off `aiTransformation.skills.tellWhenNewer`; the page still shows them.
- **When an update changes a skill's commands**, its scripts or their options, pages of your project may still name the old
  ones. **Find Pages with Claude** opens Claude Code with a request to list them. You send it, and Claude asks before it changes any.
- **Categories.** A skill's category comes from the top of its `SKILL.md`, as `metadata:` then `category: <name>` on the next line,
  indented (or a plain `category:`). One with none is "Uncategorised", the last table. **Find** narrows every table by a name or a
  word, and a long description shows its first sentence, with **More** for the rest.
- **Switch off** and **Switch on** are yours, for this workspace only. They are kept in `.claude/settings.local.json` in the
  project's folder, as `skillOverrides`, where Claude Code's own `/skills` menu keeps them; Claude Code takes them up at once.
  Switching back on writes `"on"` only when the project's shared `.claude/settings.json` would otherwise keep the skill off.
- **Improve with Claude** and **New skill with Claude** open Claude Code with a request filled in, as [Status](#status) does. You
  read it and send it, and Claude asks what you want before it changes anything. The request carries Claude Code's own advice on
  what makes a good skill.
- **Off for `restricted` projects**, like Set Up Claude.

### Status

**Status** gives you a report on who built what and how well: each contributor's skill level, competency and
effectiveness, with the evidence. [Claude Code](https://code.claude.com/docs/en/vs-code) writes it, so that extension has
to be installed and signed in. Everything else here works without it.

1. Press **Assess team** on the Overview, or run **AI Transformation: Assess Team**.
2. Choose the repositories: the project's own, others on GitHub by address, or both. Then choose the period.
3. Claude Code opens with the request filled in, beside a tab with the full instructions. Read them, then send the request
   yourself; the extension cannot.
4. When Claude has written the report, the card shows it: a comparison table, a profile of each person, and a button for the
   full report, which opens in your browser.

Please read a report with care:

- **It rates the work visible in the repositories, not the person.** Advice, review and work in someone else's name leave
  little trace there. Where the evidence is thin, Claude is asked not to rate.
- **It is an AI assessment.** It says "not checked by a person" until you press **Mark as checked**, and says so again if the
  report changes afterwards.
- **Do not use it for pay, hiring or performance decisions.** Using AI to rate people at work can bring legal duties.
- **Claude Code sends what it reads to Anthropic**, through your own Claude account. Assess team is off when the project file
  says `restricted`, and a `client-confidential` project gets an extra warning.
- **Reports name people, so they stay on your computer.** They are in a folder called `team-skills` at the top of the open
  folder, with a `.gitignore` that keeps Git from picking them up. Delete a report's folder to delete the report. The card
  itself shows only how many people a report covers; names are one click in.

### The demo project

**AI Transformation: Open Demo Project**, or **Open the demo project** on the Overview, opens Project Atlas: a
made-up project, in its own tab, to show how the Studio will look with a project connected. It never shares a
screen with anything real. The tab title, a banner that cannot be closed and a label on every card say it is a
demo, and the data says so too: both sides refuse a demo state that is not marked as demo data. Its date is made
up as well; it never shows the time it was opened.

- **Sprint:** done items out of the sprint's items, counted by item, with each item's details and its
  acceptance-criteria page.
- **Pull requests:** open, awaiting review and merged this sprint, with each one's work items, changed files and
  the run that checked it.
- **Pipelines and tests:** each pipeline's latest run and last success, with stages and test counts, and the
  pipeline's definition file.
- **Living Wiki:** the demo wiki's pages, in the Markdown preview.
- **Status:** a made-up report on three made-up people. Nobody was assessed.

The demo keeps the screen you were on when its tab is hidden, for instance while a page or file it opened is in
front.

Every number is counted from the list its click opens, by the definition printed beside it; nothing is scored.
Wiki pages open in the Markdown preview and source files open read-only. Nothing opens a web address.

The data is in `examples/demo-atlas/`: `project.json`, a six-page Azure DevOps-style wiki and two small
repositories, all invented, with people named only by role. `src/studio/demo.mts` checks the file and refuses it
whole if anything is wrong, such as a path that leads out of the folder; the panel then says why and offers Retry.

### The project file

A project file says what a project is made of: its name, how confidential it is, its wikis and repositories and the
folder each goes in, its backlog (a team on Azure DevOps, a repository's issues on GitHub, or a wiki) and its Azure DevOps
pipelines. Its name ends in `.ai-project.json`, in
lower case. Today the
extension checks it and, at the top of the open folder, shows its project, repositories and backlog on the Overview.

[New Project](#new-project) writes one for you. To write one by hand, make a file such as `my-project.ai-project.json`, press Ctrl+Space and choose **New project**. VS Code
then suggests each field, says what it is for, and underlines mistakes as you type. **AI Transformation: Check Project
File** counts what is wrong and opens the list in the Problems panel. `examples/demo-atlas/atlas.ai-project.json` is a
made-up one to copy from. (`project.json` beside it is something else: the demo's data.)

A project file cannot hold a command, a password or a token, and any field it does not know is refused:

- **Addresses** are `https://` on `dev.azure.com` or `github.com`, and belong to the organisation the file names. Azure
  DevOps often puts the organisation's name and an `@` before the host in the address it offers; leave them out. Not accepted yet: SSH, Azure
  DevOps Server, and names with characters other than letters, digits, spaces (`%20`), dots, dashes and underscores.
- **Folders** are inside the project's own, with none inside another, and no two that Windows or a Mac would treat as
  the same.

The check reads the file and nothing else. It does not look at the folders or contact the addresses, so a good file
can still name a repository that does not exist. The confidentiality label does two things: `restricted` turns
[Status](#status) and [Set Up Claude](#claude) off, and Claude is told which label it is. It protects nothing else.

**Real project files stay out of this repository**, because they name an organisation and its projects. Git ignores
every `*.ai-project.json` here except the made-up one.

### How the webviews are built

Home, the dashboard and the demo are webviews built with React. Each loads only its own bundled files, under a strict
content security policy, and exchanges a short, fixed set of messages with the extension
(`src/studio/protocol.mts`). Each side checks every message and drops anything else, and no message can name a
command, a file, a setting or an address. Home can ask for setup to be completed or undone, and the Overview for one of
three looks; what those change is fixed in `src/studio/setup.mts`.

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
- **Edit and Done.** The pencil, beside a page in the Wiki view and above an open one, opens the page in VS Code's own
  Markdown editor, where you type into the page as it looks. The tick, **Done**, saves it and goes back to reading.

### Editing a page

The editor is part of VS Code, and Microsoft still calls it experimental. It changes only what you type over, so the rest
of the file keeps its formatting. Saving changes the file on your computer; committing it is up to you.

- Where VS Code has no such editor, the pencil opens the page's source text.
- The extension makes that editor start ready to type in, for any Markdown file, through the default of
  `markdown.editor.initialMode`. Once you use its own lock button, VS Code remembers your choice instead.
- On an Azure DevOps page, links from the wiki's root, sized images, `[[_TOC_]]` and `::: mermaid` work or draw only while
  reading. In the editor they show as written, and are kept.

The Wiki Viewer is plain JavaScript and runs without a build.

### How it finds wikis

It searches the workspace for `_Sidebar.md` and `.order` files and treats them as follows:

- **GitHub wiki:** a folder holding `_Sidebar.md`.
- **Azure DevOps wiki:** the top-most folder with an `.order` file.
  - A copied wiki whose root folder has no `.order` is still found whole. The extension climbs from each
    sub-page folder `X/` to the folder that holds `X.md`.

Folders in `files.exclude` and `search.exclude` are skipped, as are `.git`, `node_modules`, `target` and the
Studio's own made-up demo, `examples/demo-atlas`, which shows only in its own panel.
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
  - A `<details>` block is a section too, named by its `<summary>`. Other HTML tags and comments are not shown.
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
and a light theme. The values are a starting palette, not an approved brand; the Causality Tools mark keeps its own
colours. The same tokens produce:

- the colour themes **AI Transformation Dark** and **AI Transformation Light** (`themes/`), which carry the
  palette into the native workbench and the editor;
- `--at-*` CSS custom properties for the Studio's webviews. In VS Code's high-contrast themes these defer to the
  theme's own colours;
- the mark for tab icons, `media/mark-*.svg`, drawn in `src/design/mark.mts`, and the extension's own icon, `media/icon.png`.

A unit test measures each foreground and background pairing the tokens are used for against WCAG 2.2 AA: 4.5:1 for
text, 3:1 for control borders and focus.

## Develop

To try a change, open this folder in VS Code and press F5. That starts an Extension Development Host window with the extension
loaded. Without the build, the Wiki Viewer still works and the Studio side bar says that it could not load.

Node 22.18 or later. Install the locked development tools (install scripts are off, see `.npmrc`):

```sh
npm ci
npm run build       # themes/ from the tokens; schemas/ for project files; dist/ with the Studio and its webviews
npm run check       # type-check the TypeScript
npm test            # node --test: wiki model, link rewriting, table of contents, design tokens, the demo
                    # data and messages, setup and undo, project files, repositories, the backlog and its Azure
                    # DevOps reader, team reports, making a project, cloning, Claude's files, and the
                    # webviews rendered to HTML
npm run test:host   # builds, then runs the extension in a real VS Code window, on made-up wikis
npm run package     # checks, tests and builds, then packs ai-transformation-<version>.vsix
```

The Wiki Viewer's own files are JavaScript. New code is TypeScript: `.mts` files, which Node runs directly, so
`npm test` needs no build, and `.tsx` for the webviews, which esbuild bundles. `dist/` is built output and is not committed. `themes/`
and `schemas/` are built and committed, and a test fails when either is out of date.

The tests build small made-up wikis in a temporary folder. `npm run test:host` starts the installed VS Code as an
Extension Development Host, with its own empty profile, and closes it when the checks finish. It checks:

- activation and the commands;
- that both kinds of wiki are found, and that `wikiViewer.roots` is honoured;
- the preview's real HTML for root-relative links, `%2D` names, attachments and `[[_TOC_]]` anchors;
- that a page opens in the Markdown preview, and that Edit and Done swap it into the editor and back, saving only the change;
- that Home opens in an empty window, makes way for a page, returns, and stays closed once closed by hand;
- that the look is there by default, that Complete Setup and Undo Setup change only the settings they should, and that
  the light and dark command changes the theme;
- the Studio's views and commands, that Open Overview opens the dashboard, and that each Studio row leaves one Studio
  editor, titled with its page;
- that Open Demo Project opens the demo in its own tab, titled as a demo; that a demo wiki page opens in the
  preview with working links and contents; that a demo source file cannot be typed into or saved; and that the
  demo opens nothing it did not offer;
- that a copied skill which is newer in a made-up library says what changed, and that VS Code opens the two side by side;
- that VS Code and the extension between them report every made-up bad project file once, and nothing on the good one,
  and that VS Code suggests its fields;
- that both colour themes load.

Set `VSCODE_BIN` when VS Code is not installed in the usual place. Keep the screen unlocked while it runs: the
read-only check types into an editor, and typing does not reach a window behind a locked screen.

VS Code always draws the theme of an extension under development, so the theme a person really sees can only be
checked with the packed extension installed in a spare profile (`--user-data-dir` and `--extensions-dir`).

No test signs in to Microsoft or GitHub, or contacts Azure DevOps or GitHub. The unit tests give the readers made-up answers
(`test/fakeAzure.mts`, `test/fakeGitHub.mts`), the skills library included; what is asked and written when skills are updated runs
against a stand-in for VS Code (`test/fakeVscode.mts`), as VS Code answers no question in its own tests. The host suite checks that nothing is asked
for before **Connect** but the public skills library, with no sign-in.

A script cannot click, so after a change also check by hand:

1. Click the links in a page of each kind of wiki, and each `[[_TOC_]]` entry.
2. Switch tabs and follow a link: the tree should highlight the page each time. Press the pencil, type, and press the tick.
3. Edit an `.order` file or `_Sidebar.md`: the tree should refresh.
4. In the Overview, press **Open** on a wiki and **Show all pages**; switch between a dark, a light and a
   high-contrast theme.
5. Press **New project** on Home with real addresses, clone one repository that needs a sign-in, then **Set Up Claude** and ask
   Claude something about the backlog.
6. Press **Assess team**, choose a small repository, and send the request in Claude Code. The report should appear on the
   card by itself.
7. With a real project file, press **Connect** on the Backlog card, sign in, open the list and an item, then
   **Disconnect**.
8. In the demo, go from each card to its list and details and back, with the mouse and with the keyboard alone;
   open a wiki page and a file from it.

`.vscodeignore` names what goes into the packed extension; everything else stays out. How a version is published is in the
[wiki](https://github.com/Causality-Tools/AI-Transformation/wiki/Publishing).

## Licence

The code is Apache-2.0. See [LICENSE](LICENSE). The licence does not cover the Causality Tools name and mark
(`src/design/mark.mts`, `media/mark-*.svg` and `media/icon.png`): if you publish your own version, use your own name and mark.
