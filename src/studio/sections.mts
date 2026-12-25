// The Studio's sections, in the order the navigation shows them. A section that is not built yet stays visible,
// labelled unavailable, so nobody mistakes it for live data.

import type { Screen } from './protocol.mts';

export type Availability = 'live' | 'unavailable';

export interface Section {
  id: string;
  label: string;
  /** A codicon name. */
  icon: string;
  availability: Availability;
  /** What the section shows, or will show. */
  detail: string;
  /** The command a click runs, for a live section. */
  command?: string;
}

export const SECTIONS: readonly Section[] = [
  {
    id: 'overview',
    label: 'Overview',
    icon: 'dashboard',
    availability: 'live',
    detail: 'The project at a glance.',
    command: 'aiTransformation.openOverview',
  },
  {
    id: 'wiki',
    label: 'Living Wiki',
    icon: 'book',
    availability: 'live',
    detail: 'Pages in the wiki’s own order, read in the Markdown preview.',
    command: 'aiTransformation.wiki.focus',
  },
  {
    id: 'backlog',
    label: 'Backlog',
    icon: 'checklist',
    availability: 'live',
    detail: 'The current sprint or milestone, read and never changed.',
    command: 'aiTransformation.openBacklog',
  },
  {
    id: 'pulls',
    label: 'Pull Requests',
    icon: 'git-pull-request',
    availability: 'live',
    detail: 'Open, awaiting review and recently merged, for the project’s repositories on Azure DevOps and GitHub.',
    command: 'aiTransformation.openPulls',
  },
  {
    id: 'pipelines',
    label: 'Pipelines',
    icon: 'rocket',
    availability: 'live',
    detail: 'Each pipeline’s latest runs and last success, read from Azure DevOps and never started from here.',
    command: 'aiTransformation.openPipelines',
  },
  {
    id: 'repositories',
    label: 'Repositories',
    icon: 'repo',
    availability: 'live',
    detail: 'Each repository’s branch, uncommitted changes, and commits to push or pull.',
    command: 'aiTransformation.openRepositories',
  },
  {
    id: 'claude',
    label: 'Claude',
    icon: 'sparkle',
    availability: 'live',
    detail: 'What Claude Code can see of this project, and one click to set it up.',
    command: 'aiTransformation.openClaude',
  },
  {
    id: 'skills',
    label: 'Agent Skills',
    icon: 'tools',
    availability: 'live',
    detail: 'The Claude Code skills in this workspace, your own, the skills library’s and ours: switch each on or off.',
    command: 'aiTransformation.openSkills',
  },
  {
    id: 'team',
    label: 'Status',
    icon: 'organization',
    availability: 'live',
    detail: 'Reports on who built what and how well, written by Claude Code when you ask.',
    command: 'aiTransformation.openTeam',
  },
  {
    id: 'quality',
    label: 'Quality & Evidence',
    icon: 'verified',
    availability: 'unavailable',
    detail: 'Test results and release evidence, each linked to its source.',
  },
  {
    id: 'graph',
    label: 'Project Graph',
    icon: 'type-hierarchy',
    availability: 'unavailable',
    detail: 'How requirements, decisions, code and builds link up.',
  },
];

/** The Studio editor's title for one of its pages: the name the page's row has in the side bar. */
export const pageTitle = (screen: Screen): string => SECTIONS.find((s) => s.id === screen)?.label ?? 'Overview';
