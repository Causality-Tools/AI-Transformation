// Feeds the Backlog card from Azure DevOps, from a repository's issues on GitHub, or from the Backlog pages of a wiki on
// this computer, which need no sign-in and are read again whenever one of them changes.

import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { AzureAccounts } from './azureAccounts.mts';
import { AzureBacklog, itemUrl, sourceOf } from './azureDevOps.mts';
import { BacklogFeed, type BacklogShown, type ItemState } from './backlog.mts';
import { backlogOf, type BacklogPlace } from './backlogPlace.mts';
import { GITHUB_PLACE, type GitHubAccounts } from './githubAccounts.mts';
import { GitHubBacklog, issueUrl, sourceOfIssues } from './githubBacklog.mts';
import { LiveSource } from './liveSource.mts';
import type { ProjectSource } from './projectSource.mts';
import type { BacklogProvider, ItemId } from './provider.mts';
import { WikiBacklog, sourceOfWiki, type WikiTarget } from './wikiBacklog.mts';
import { backlogPages } from './wikiPages.mts';

/** Long enough for a save, or a change to several pages, to be read once. */
const SETTLE_MS = 300;

export class BacklogSource extends LiveSource<BacklogProvider, BacklogShown, BacklogFeed> {
  #place: BacklogPlace | undefined;
  /** The wiki the backlog is in, and its folder. */
  #wiki: { dir: string; provider: WikiBacklog } | undefined;
  #watched: string | undefined;
  #watchers: vscode.Disposable[] = [];
  #timer: NodeJS.Timeout | undefined;

  constructor(project: ProjectSource, azure: AzureAccounts, github: GitHubAccounts) {
    super(project, [azure, github], (changed) => new BacklogFeed(changed), (file) => {
      const place = backlogOf(file);
      this.#place = place;
      this.#wiki = place?.host === 'wiki' && project.found.status === 'ready' ? wikiAt(project.found.folder, place.target) : undefined;
      this.#watch();
      if (place?.host === 'azure') {
        const { target } = place;
        return { reads: place, source: sourceOf(target), signIns: [{ accounts: azure, place: target.organization }], provider: () => new AzureBacklog(target, azure.access(target.organization)!) };
      }
      if (place?.host === 'github') {
        const { target } = place;
        return { reads: place, source: sourceOfIssues(target), signIns: [{ accounts: github, place: GITHUB_PLACE }], provider: () => new GitHubBacklog(target, github.access(GITHUB_PLACE)!) };
      }
      const wiki = this.#wiki;
      return place && wiki && { reads: [place, wiki.dir], source: sourceOfWiki(place.target), signIns: [], provider: () => wiki.provider };
    });
  }

  item(id: ItemId): Promise<ItemState | undefined> {
    return this.feed.item(id);
  }

  /** Opens a listed item's page in the person's browser, at an address made here from the project file; or a story where
   *  it is written. */
  browse(id: ItemId): void {
    const { state } = this.feed;
    const place = this.#place;
    if (!place || state.status !== 'ready' || !state.items.some((w) => w.id === id)) return;
    if (place.host === 'wiki') void this.#open(id);
    else if (typeof id === 'number') {
      const url = place.host === 'azure' ? itemUrl(place.target, id) : issueUrl(place.target, id);
      void vscode.env.openExternal(vscode.Uri.parse(url, true));
    }
  }

  async #open(id: ItemId): Promise<void> {
    const wiki = this.#wiki;
    try {
      const at = await wiki?.provider.place(id, new AbortController().signal);
      if (!wiki || !at) return this.refresh();
      const line = new vscode.Range(at.line, 0, at.line, 0);
      await vscode.window.showTextDocument(vscode.Uri.file(join(wiki.dir, `${at.page}.md`)), { preview: true, selection: line });
    } catch (err) {
      console.error('[ai-transformation] a story’s page could not be opened', err);
      void vscode.window.showErrorMessage('The story’s page could not be opened.');
    }
  }

  override refresh(): void {
    // The wiki may have been cloned since.
    this.#watch();
    super.refresh();
  }

  /** Follows the wiki's Backlog pages, at the folder a link leads to: VS Code does not look for changes through one. */
  #watch(): void {
    let dir: string | undefined;
    try {
      dir = this.#wiki && realpathSync(this.#wiki.dir);
    } catch {
      // Not on this computer yet, which the card says.
    }
    if (dir === this.#watched) return;
    this.#watched = dir;
    this.#unwatch();
    if (!dir) return;
    const soon = () => {
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => this.refresh(), SETTLE_MS);
    };
    for (const [folder, pattern] of [
      [dir, 'Backlog*.md'],
      [join(dir, 'Backlog'), '**/*.md'],
    ] as const) {
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), pattern));
      this.#watchers.push(watcher, watcher.onDidCreate(soon), watcher.onDidChange(soon), watcher.onDidDelete(soon));
    }
  }

  #unwatch(): void {
    clearTimeout(this.#timer);
    for (const w of this.#watchers.splice(0)) w.dispose();
  }

  override dispose(): void {
    this.#unwatch();
    super.dispose();
  }
}

function wikiAt(folder: string, target: WikiTarget): { dir: string; provider: WikiBacklog } {
  const dir = join(folder, ...target.path.split('/'));
  return { dir, provider: new WikiBacklog(target, (signal) => backlogPages(dir, signal)) };
}
