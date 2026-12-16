// Feeds the Pipelines card from Azure DevOps, and finds a pipeline's definition file in the clone on this computer.

import * as vscode from 'vscode';
import type { AzureAccounts } from './azureAccounts.mts';
import { AzurePipelines, pipelinesOf } from './azurePipelines.mts';
import { organizationsIn, sourceOfProjects } from './azurePulls.mts';
import { fileInClone } from './cloneFile.mts';
import { LiveSource } from './liveSource.mts';
import { PipelinesFeed, type PipelinesProvider, type PipelinesShown, type RunState } from './pipelines.mts';
import type { ProjectSource } from './projectSource.mts';
import type { RepositorySource } from './repositorySource.mts';

export class PipelineSource extends LiveSource<PipelinesProvider, PipelinesShown, PipelinesFeed> {
  readonly #repositories: RepositorySource;
  #provider: AzurePipelines | undefined;
  /** The definition file of the run last opened. A folder never leaves the extension. */
  #file: { run: string; file: string } | undefined;

  constructor(project: ProjectSource, accounts: AzureAccounts, repositories: RepositorySource) {
    super(project, [accounts], (changed) => new PipelinesFeed(changed), (file) => {
      const plan = pipelinesOf(file);
      if (!plan.places.length) return undefined;
      return {
        reads: plan,
        source: sourceOfProjects(plan.places),
        signIns: organizationsIn(plan.places).map((place) => ({ accounts, place })),
        provider: () => (this.#provider = new AzurePipelines(plan, (organization) => accounts.access(organization))),
      };
    });
    this.#repositories = repositories;
  }

  async run(key: string): Promise<RunState | undefined> {
    const found = await this.feed.run(key);
    const definition = found?.detail?.definition;
    if (!found?.detail || definition?.kind !== 'file' || definition.repository === null) return found;
    const clone = this.#repositories.folders().find((f) => f.label === definition.repository);
    const file = clone && (await fileInClone(clone.dir, definition.path));
    this.#file = file ? { run: key, file } : undefined;
    return { ...found, detail: { ...found.detail, definition: { ...definition, here: !!file } } };
  }

  /** Opens the definition file of the run on screen, as it is in the clone now. */
  openFile(key: string): void {
    if (this.#file?.run === key) void vscode.window.showTextDocument(vscode.Uri.file(this.#file.file));
  }

  /** Opens a listed run's page in the person's browser. The address is made here, from the project file. */
  browse(key: string): void {
    const { state } = this.feed;
    if (this.#provider && state.status === 'ready' && state.items.some((p) => p.runs.some((r) => r.key === key))) {
      void vscode.env.openExternal(vscode.Uri.parse(this.#provider.url(key), true));
    }
  }
}
