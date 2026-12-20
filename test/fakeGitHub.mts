// Made-up answers from GitHub, in the form its GraphQL API gives them. Nothing here comes from a real repository.

import { createHash } from 'node:crypto';
import { GITHUB_API, QUESTIONS } from '../src/studio/githubClient.mts';
import type { Fetch } from '../src/studio/http.mts';
import { GITHUB_RAW, GITHUB_REST, gitName, type Where } from '../src/studio/skillLibrary.mts';

const by = (login: string) => ({ login });
const open = (number: number, title: string, more: object = {}) => ({
  number,
  title,
  isDraft: false,
  mergeable: 'MERGEABLE',
  createdAt: `2026-12-1${number % 5}T08:00:00Z`,
  headRefName: `feature/${number}`,
  baseRefName: 'main',
  reviewDecision: null,
  author: by('developer-a'),
  latestOpinionatedReviews: { nodes: [] },
  ...more,
});
const merged = (number: number, title: string, mergedAt: string, updatedAt = mergedAt) => {
  const { number: n, title: t, createdAt, headRefName, baseRefName, author } = open(number, title);
  return { number: n, title: t, createdAt, headRefName, baseRefName, author, updatedAt, mergedAt };
};
const reviews = (...states: string[]) => ({ latestOpinionatedReviews: { nodes: states.map((state) => ({ state })) } });

export const GITHUB_PULLS = {
  open: [
    open(7, 'Add <script> tools', { mergeable: 'UNKNOWN' }),
    open(8, 'Sort the index', { isDraft: true }),
    open(9, 'Read the config', { ...reviews('APPROVED'), mergeable: 'CONFLICTING' }),
    // The branch asks for two approvals, and has one.
    open(10, 'Write the log', { ...reviews('APPROVED'), reviewDecision: 'REVIEW_REQUIRED' }),
    open(11, 'Drop the cache', { ...reviews('CHANGES_REQUESTED'), author: null }),
  ],
  merged: [
    merged(6, 'Start the tools', '2026-12-11T10:00:00Z'),
    // Merged long ago and commented on since.
    merged(2, 'An old one', '2026-10-01T10:00:00Z', '2026-12-10T10:00:00Z'),
  ],
};

const DETAIL = {
  body: 'What it does\r\nwith <b>marks</b>',
  latestOpinionatedReviews: { nodes: [{ state: 'APPROVED', author: by('developer-b') }, { state: 'CHANGES_REQUESTED', author: by('developer-c') }, { state: 'APPROVED', author: by('developer-d') }] },
  reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'User', login: 'developer-d' } }, { requestedReviewer: { __typename: 'Team' } }] },
  closingIssuesReferences: {
    nodes: [
      { number: 101, title: 'Book a visit', state: 'OPEN', repository: { nameWithOwner: 'example-org/tools' } },
      { number: 3, title: 'Tidy up', state: 'CLOSED', repository: { nameWithOwner: 'example-org/other' } },
    ],
  },
  statusCheckRollup: {
    contexts: {
      pageInfo: { hasNextPage: false },
      nodes: [
        { __typename: 'CheckRun', name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS' },
        { __typename: 'CheckRun', name: 'lint', status: 'IN_PROGRESS', conclusion: null },
        { __typename: 'StatusContext', context: 'made-up/deploy', state: 'ERROR' },
        { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'TIMED_OUT' },
        { __typename: 'CheckRun', name: 'docs', status: 'COMPLETED', conclusion: 'SOMETHING_NEW' },
      ],
    },
  },
};

const issue = (number: number, title: string, state = 'OPEN', stateReason: string | null = null, ...people: string[]) => ({
  number,
  title,
  state,
  stateReason,
  assignees: { nodes: people.map(by) },
});

/** Today is 16 December 2026 in the tests. */
export const GITHUB_ISSUES = {
  milestones: [
    { number: 1, title: 'Sprint 11', dueOn: '2026-12-02T08:00:00Z' },
    { number: 4, title: 'Someday', dueOn: null },
    { number: 3, title: 'Sprint 13', dueOn: '2027-01-06T08:00:00Z' },
    // Due today, so still the one.
    { number: 2, title: 'Sprint 12', dueOn: '2026-12-16T08:00:00Z' },
  ],
  open: [issue(21, 'Book a visit', 'OPEN', 'REOPENED', 'developer-a', 'developer-b'), issue(22, 'Sort the list')],
  sprint: [
    issue(21, 'Book a visit', 'OPEN', 'REOPENED', 'developer-a', 'developer-b'),
    issue(23, 'Read the log', 'CLOSED', 'COMPLETED', 'developer-c'),
    issue(24, 'An old idea', 'CLOSED', 'NOT_PLANNED'),
    issue(25, 'Same as 21', 'CLOSED', 'DUPLICATE'),
    // Closed before GitHub gave reasons.
    issue(26, 'Tidy up', 'CLOSED'),
  ],
  detail: {
    ...issue(21, 'Book a visit', 'OPEN', 'REOPENED', 'developer-a', 'developer-b'),
    body: 'What it needs\r\nwith <b>marks</b>',
    updatedAt: '2026-12-15T09:30:00Z',
    milestone: { title: 'Sprint 12' },
    labels: { nodes: [{ name: 'bug' }, { name: 'needs a look' }] },
  },
};

export interface Asked {
  question: string | undefined;
  about: Record<string, unknown>;
  headers: Record<string, string>;
  init: RequestInit;
}
type Answer = { status?: number; headers?: Record<string, string>; body?: unknown } | Error;

/** It has one repository, `only`. `answer` may take over any question. Anything but one of the fixed questions, to the one address, is an error. */
export function fakeGitHub(answer: (asked: Asked) => Answer | undefined = () => undefined, only = 'tools'): { fetch: Fetch; asked: Asked[] } {
  const asked: Asked[] = [];
  const page = (nodes: object[], hasNextPage = false) => ({ pageInfo: { hasNextPage }, nodes });
  const usual = ({ question, about }: Asked): Answer => {
    const asks: Record<string, () => object> = {
      pulls: () => ({ open: page(GITHUB_PULLS.open), merged: page(GITHUB_PULLS.merged) }),
      pull: () => ({ nameWithOwner: 'example-org/tools', pullRequest: GITHUB_PULLS.open.some((p) => p.number === about.number) ? DETAIL : null }),
      issues: () => ({ hasIssuesEnabled: true, milestones: { nodes: GITHUB_ISSUES.milestones }, issues: page(GITHUB_ISSUES.open) }),
      // Any of them, so that a look on another day still has a sprint.
      milestone: () => ({ milestone: GITHUB_ISSUES.milestones.some((m) => m.number === about.number) ? { issues: page(GITHUB_ISSUES.sprint) } : null }),
      issue: () => ({ issue: about.number === 21 ? GITHUB_ISSUES.detail : null }),
    };
    const repository = about.name !== only ? null : asks[question!]!();
    return { body: repository ? { data: { repository } } : { data: { repository: null }, errors: [{ type: 'NOT_FOUND', path: ['repository'], message: 'Could not resolve' }] } };
  };
  const fetch: Fetch = async (url, init) => {
    const { query, variables, ...more } = JSON.parse(String(init.body));
    const question = Object.entries(QUESTIONS).find(([, text]) => text === query)?.[0];
    if (url !== GITHUB_API || init.redirect !== 'manual' || !question || Object.keys(more).length) throw new Error(`not allowed: ${url}`);
    const one: Asked = { question, about: variables, headers: init.headers as Record<string, string>, init };
    asked.push(one);
    const given = answer(one) ?? usual(one);
    if (given instanceof Error) throw given;
    return new Response(typeof given.body === 'string' ? given.body : JSON.stringify(given.body ?? {}), { status: given.status ?? 200, headers: given.headers });
  };
  return { fetch, asked };
}

export interface Fetched {
  url: string;
  headers: Record<string, string>;
}
/** A made-up public repository's folder of skills: each file's path inside the folder, and what it holds. */
export type Files = Record<string, string | Uint8Array>;

/** GitHub as anyone may read a public repository, with no sign-in: its API's answer for a branch's commit and for Git's
 *  list of a folder's files, and the files themselves where GitHub serves them. Git's names are made from what the
 *  files hold, so a change reads as newer. `extra` adds made-up entries to the list as they are; `answer` may take over
 *  any request. Anything else, or anything sent with a sign-in or following a redirect, is an error. */
export function fakeOpenGitHub(
  where: Where,
  files: () => Files | null,
  { extra = [], answer = () => undefined }: { extra?: object[]; answer?: (asked: Fetched) => Answer | undefined } = {},
): { fetch: Fetch; asked: Fetched[] } {
  const asked: Fetched[] = [];
  const bytes = (x: string | Uint8Array) => (typeof x === 'string' ? new TextEncoder().encode(x) : x);
  const sha = (...parts: string[]) => createHash('sha1').update(parts.join('\n')).digest('hex');
  const repo = `${where.owner}/${where.name}`;
  const fetch: Fetch = async (url, init) => {
    const headers = init.headers as Record<string, string>;
    if (init.redirect !== 'manual' || (init.method ?? 'GET') !== 'GET' || Object.keys(headers).some((h) => h.toLowerCase() === 'authorization')) throw new Error(`not allowed: ${url}`);
    const one: Fetched = { url, headers };
    asked.push(one);
    const given = answer(one);
    if (given instanceof Error) throw given;
    if (given) return new Response(typeof given.body === 'string' ? given.body : JSON.stringify(given.body ?? {}), { status: given.status ?? 200, headers: given.headers });
    const all = files();
    const blobs = Object.entries(all ?? {}).map(([path, x]) => ({ path, sha: gitName(bytes(x)), size: bytes(x).byteLength }));
    const commit = sha(...blobs.map((b) => `${b.path}:${b.sha}`), 'commit');
    const folders = [...new Set(blobs.flatMap((b) => b.path.split('/').slice(0, -1).map((_, i, names) => names.slice(0, i + 1).join('/'))))];
    const treeSha = (folder: string) => sha(...blobs.filter((b) => b.path.startsWith(`${folder}/`)).map((b) => `${b.path}:${b.sha}`));
    const api = `${GITHUB_REST}/repos/${repo}/`;
    if (!all) return new Response('{"message":"Not Found"}', { status: 404 });
    if (url === `${api}commits/${where.branch}`) return new Response(commit);
    if (url === `${api}git/trees/${commit}:${where.folder}?recursive=1`) {
      const tree = [...folders.map((path) => ({ path, mode: '040000', type: 'tree', sha: treeSha(path) })), ...blobs.map((b) => ({ ...b, mode: '100644', type: 'blob' })), ...extra];
      return new Response(JSON.stringify({ sha: treeSha(''), tree, truncated: false }));
    }
    const raw = `${GITHUB_RAW}/${repo}/${commit}/${where.folder}/`;
    const path = url.startsWith(raw) ? url.slice(raw.length).split('/').map(decodeURIComponent).join('/') : undefined;
    if (path !== undefined && all[path] !== undefined) return new Response(bytes(all[path]!));
    if (path !== undefined) return new Response('404: Not Found', { status: 404 });
    throw new Error(`not allowed: ${url}`);
  };
  return { fetch, asked };
}
