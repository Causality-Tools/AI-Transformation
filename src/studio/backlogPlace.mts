// Where the project file says the backlog is. Pure, so the tests and the chooser can use it.

import type { Target } from './azureDevOps.mts';
import { githubTargets, type GitHubTarget } from './githubPulls.mts';
import type { ProjectFile } from './projectFile.mts';
import { AZURE_DEVOPS, GITHUB } from './projectSchema.mts';
import type { BacklogHost } from './provider.mts';
import type { WikiTarget } from './wikiBacklog.mts';

export type BacklogPlace = { host: 'azure'; target: Target } | { host: 'github'; target: GitHubTarget } | { host: 'wiki'; target: WikiTarget };

/** Where the project file says the backlog is: a team's project on Azure DevOps, one repository's issues on GitHub, or the
 *  Backlog pages of one of its wikis, whoever hosts that. */
export function backlogOf(file: ProjectFile): BacklogPlace | undefined {
  const { backlog, providers } = file;
  if (backlog?.wiki) {
    const wiki = file.wikis.find((w) => w.id === backlog.wiki);
    return wiki && { host: 'wiki', target: { id: wiki.id, path: wiki.path } };
  }
  const provider = backlog && providers[backlog.provider];
  if (provider?.type === AZURE_DEVOPS) return { host: 'azure', target: { organization: provider.organization, project: provider.project, ...(backlog?.team ? { team: backlog.team } : {}) } };
  if (provider?.type === GITHUB) {
    const target = githubTargets(file).find((t) => t.label === backlog?.repository);
    return target && { host: 'github', target };
  }
  return undefined;
}

/** Where the backlog is, for the page to name it. */
export const backlogHost = (file: ProjectFile): BacklogHost | null => backlogOf(file)?.host ?? null;
