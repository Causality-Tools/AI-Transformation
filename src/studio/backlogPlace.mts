// Where the project file says the backlog is. Pure, so the tests and the chooser can use it.

import type { Target } from './azureDevOps.mts';
import { githubTargets, type GitHubTarget } from './githubPulls.mts';
import type { ProjectFile } from './projectFile.mts';
import { AZURE_DEVOPS, GITHUB } from './projectSchema.mts';
import type { Host } from './pulls.mts';

export type BacklogPlace = { host: 'azure'; target: Target } | { host: 'github'; target: GitHubTarget };

/** Where the project file says the backlog is: a team's project on Azure DevOps, or one repository's issues on GitHub. */
export function backlogOf(file: ProjectFile): BacklogPlace | undefined {
  const { backlog, providers } = file;
  const provider = backlog && providers[backlog.provider];
  if (provider?.type === AZURE_DEVOPS) return { host: 'azure', target: { organization: provider.organization, project: provider.project, ...(backlog?.team ? { team: backlog.team } : {}) } };
  if (provider?.type === GITHUB) {
    const target = githubTargets(file).find((t) => t.label === backlog?.repository);
    return target && { host: 'github', target };
  }
  return undefined;
}

/** Which host the backlog is on, for the page to name it. */
export const backlogHost = (file: ProjectFile): Host | null => backlogOf(file)?.host ?? null;
