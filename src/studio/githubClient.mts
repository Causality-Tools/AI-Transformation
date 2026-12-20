// GitHub, over its documented GraphQL API. Pure but for the fetch passed in, so the tests give it made-up answers. It
// talks to one address and follows no redirect. The sign-in it is given could also write, so what can be sent is fixed
// here: only the questions below, whose text never changes. GraphQL runs a question marked `query` without changing
// anything.

import { TIMEOUT_MS, isObj, list, parse, readText, str, type Access, type Obj } from './http.mts';
import { ProviderError } from './provider.mts';
import { MAX_CHECKS, MAX_LINKED, MAX_PULLS_EACH, MAX_REVIEWERS } from './pulls.mts';

export const GITHUB_API = 'https://api.github.com/graphql';

/** GitHub gives at most a hundred of anything at once. */
export const MAX_ISSUES = 100;
const MAX_MILESTONES = 100;
const MAX_ASSIGNEES = 3;
const MAX_LABELS = 100;

export const QUESTIONS = {
  /** The newest open pull requests, and the merged ones that changed last. */
  pulls: `query ($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    open: pullRequests(states: OPEN, first: ${MAX_PULLS_EACH}, orderBy: { field: CREATED_AT, direction: DESC }) {
      pageInfo { hasNextPage }
      nodes {
        number title isDraft mergeable createdAt headRefName baseRefName reviewDecision
        author { login }
        latestOpinionatedReviews(first: 20) { nodes { state } }
      }
    }
    merged: pullRequests(states: MERGED, first: ${MAX_PULLS_EACH}, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage }
      nodes { number title createdAt updatedAt mergedAt headRefName baseRefName author { login } }
    }
  }
}`,
  pull: `query ($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    nameWithOwner
    pullRequest(number: $number) {
      body
      latestOpinionatedReviews(first: ${MAX_REVIEWERS}) { nodes { state author { login } } }
      reviewRequests(first: ${MAX_REVIEWERS}) {
        nodes { requestedReviewer { __typename ... on User { login } ... on Bot { login } ... on Mannequin { login } } }
      }
      closingIssuesReferences(first: ${MAX_LINKED}) { nodes { number title state repository { nameWithOwner } } }
      statusCheckRollup {
        contexts(first: ${MAX_CHECKS}) {
          pageInfo { hasNextPage }
          nodes { __typename ... on CheckRun { name status conclusion } ... on StatusContext { context state } }
        }
      }
    }
  }
}`,
  /** The open milestones, the ones due soonest first, and the open issues that changed last. */
  issues: `query ($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    hasIssuesEnabled
    milestones(states: OPEN, first: ${MAX_MILESTONES}, orderBy: { field: DUE_DATE, direction: ASC }) { nodes { number title dueOn } }
    issues(states: OPEN, first: ${MAX_ISSUES}, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage }
      nodes { ...Issue }
    }
  }
}
fragment Issue on Issue { number title state stateReason(enableDuplicate: true) assignees(first: ${MAX_ASSIGNEES}) { nodes { login } } }`,
  /** One milestone's issues, open and closed, the ones that changed last first. */
  milestone: `query ($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    milestone(number: $number) {
      issues(first: ${MAX_ISSUES}, orderBy: { field: UPDATED_AT, direction: DESC }) {
        pageInfo { hasNextPage }
        nodes { ...Issue }
      }
    }
  }
}
fragment Issue on Issue { number title state stateReason(enableDuplicate: true) assignees(first: ${MAX_ASSIGNEES}) { nodes { login } } }`,
  /** One issue, with its text. */
  issue: `query ($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      number title state stateReason(enableDuplicate: true) body updatedAt
      assignees(first: ${MAX_ASSIGNEES}) { nodes { login } }
      milestone { title }
      labels(first: ${MAX_LABELS}) { nodes { name } }
    }
  }
}`,
  /** What a name stands for in a repository, such as the commit at the tip of a branch. */
  head: `query ($owner: String!, $name: String!, $expression: String!) {
  repository(owner: $owner, name: $name) {
    object(expression: $expression) { __typename oid }
  }
}`,
  /** A folder of skills: each one's folder, with Git's name for it and the files at its top, text and all. */
  skills: `query ($owner: String!, $name: String!, $expression: String!) {
  repository(owner: $owner, name: $name) {
    object(expression: $expression) {
      ... on Tree {
        entries {
          name type mode oid
          object { ... on Tree { entries { name type mode object { ...File } } } }
        }
      }
    }
  }
}
fragment File on Blob { isBinary isTruncated byteSize text }`,
  /** One skill's folder, three levels down, every file with its text, and the names a level below that. */
  skill: `query ($owner: String!, $name: String!, $expression: String!) {
  repository(owner: $owner, name: $name) {
    object(expression: $expression) {
      ... on Tree {
        entries {
          name type mode
          object {
            ...File
            ... on Tree {
              entries {
                name type mode
                object {
                  ...File
                  ... on Tree {
                    entries {
                      name type mode
                      object { ...File ... on Tree { entries { name type mode } } }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
fragment File on Blob { isBinary isTruncated byteSize text }`,
} as const;

const DENIED = 'This account may not read this repository on GitHub.';
const NOT_FOUND = 'GitHub has no such repository, or this account cannot see it.';
const BUSY = 'GitHub has had too many requests from this account for now. Try again in a few minutes.';
const SINGLE_SIGN_ON = 'Its organisation asks for its own single sign-on first. Sign in to it on GitHub, then disconnect GitHub here and connect again.';
const NOT_APPROVED = 'Its organisation has not approved VS Code’s sign-in for GitHub. One of its owners can.';

export class GitHubClient {
  readonly #access: Access;

  constructor(access: Access) {
    this.#access = access;
  }

  /** Asks one question about one repository, and gives what GitHub says of it. Every failure comes out as a reason in
   *  plain words. */
  async ask(question: keyof typeof QUESTIONS, about: { owner: string; name: string; number?: number; expression?: string }, signal: AbortSignal): Promise<Obj> {
    const token = await this.#access.token();
    let response: Response;
    let text: string;
    try {
      response = await this.#access.fetch(GITHUB_API, {
        method: 'POST',
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'AI-Transformation' },
        body: JSON.stringify({ query: QUESTIONS[question], variables: about }),
        redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
      });
      text = await readText(response, 'GitHub');
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      throw new ProviderError('offline', 'GitHub could not be reached. Check the connection, then refresh.');
    }
    const { status, headers } = response;
    if (status === 401) {
      const message = 'GitHub did not accept the sign-in. Connect again.';
      this.#access.refused?.(message);
      throw new ProviderError('signedOut', message);
    }
    // GitHub uses one number for "too many" and for "not allowed".
    if (status === 429 || (status === 403 && (headers.has('retry-after') || headers.get('x-ratelimit-remaining') === '0'))) throw new ProviderError('busy', BUSY);
    if (status === 403) throw new ProviderError('denied', headers.has('x-github-sso') ? SINGLE_SIGN_ON : DENIED);
    const answer = parse(text);
    if (!response.ok || !isObj(answer)) throw new ProviderError('unexpected', `GitHub gave an answer this does not understand (${status}).`);
    const repository = isObj(answer.data) ? answer.data.repository : undefined;
    // One part that cannot be seen does not spoil the rest, which GitHub still sends.
    if (isObj(repository)) return repository;
    throw whyNothing(list(answer.errors).filter(isObj));
  }
}

function whyNothing(errors: readonly Obj[]): ProviderError {
  const kinds = errors.map((e) => str(e.type));
  if (kinds.includes('RATE_LIMITED')) return new ProviderError('busy', BUSY);
  if (kinds.includes('FORBIDDEN')) {
    const ofSignOn = errors.some((e) => (isObj(e.extensions) && e.extensions.saml_failure === true) || /\bSAML\b/.test(str(e.message, 2000)));
    const ofApproval = errors.some((e) => /OAuth App access restrictions/i.test(str(e.message, 2000)));
    return new ProviderError('denied', ofSignOn ? SINGLE_SIGN_ON : ofApproval ? NOT_APPROVED : DENIED);
  }
  if (kinds.includes('NOT_FOUND')) return new ProviderError('notFound', NOT_FOUND);
  return new ProviderError('unexpected', 'GitHub could not answer this time. Try again in a few minutes.');
}
