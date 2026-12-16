// Feeds the Backlog card from Azure DevOps.

import * as vscode from 'vscode';
import type { AzureAccounts } from './azureAccounts.mts';
import { AzureBacklog, itemUrl, sourceOf, type Target } from './azureDevOps.mts';
import { BacklogFeed, type BacklogShown, type ItemState } from './backlog.mts';
import { LiveSource } from './liveSource.mts';
import type { ProjectFile } from './projectFile.mts';
import { AZURE_DEVOPS } from './projectSchema.mts';
import type { ProjectSource } from './projectSource.mts';
import type { BacklogProvider } from './provider.mts';

function targetOf({ backlog, providers }: ProjectFile): Target | undefined {
  const provider = backlog && providers[backlog.provider];
  if (provider?.type !== AZURE_DEVOPS) return undefined;
  return { organization: provider.organization, project: provider.project, ...(backlog?.team ? { team: backlog.team } : {}) };
}

export class BacklogSource extends LiveSource<BacklogProvider, BacklogShown, BacklogFeed> {
  #target: Target | undefined;

  constructor(project: ProjectSource, accounts: AzureAccounts) {
    super(project, [accounts], (changed) => new BacklogFeed(changed), (file) => {
      const target = targetOf(file);
      this.#target = target;
      return target && { reads: target, source: sourceOf(target), signIns: [{ accounts, place: target.organization }], provider: () => new AzureBacklog(target, accounts.access(target.organization)!) };
    });
  }

  item(id: number): Promise<ItemState | undefined> {
    return this.feed.item(id);
  }

  /** Opens a listed item's page in the person's browser. The address is made here, from the project file. */
  browse(id: number): void {
    const { state } = this.feed;
    if (this.#target && state.status === 'ready' && state.items.some((w) => w.id === id)) {
      void vscode.env.openExternal(vscode.Uri.parse(itemUrl(this.#target, id), true));
    }
  }
}
