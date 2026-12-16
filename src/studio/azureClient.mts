// One organisation in Azure DevOps in the cloud, over its documented REST API (7.1). Pure but for the fetch passed in,
// so the tests give it made-up answers. It talks to one host, follows no redirect, and has no call that writes.

import { TIMEOUT_MS, isObj, parse, readText, str, type Access, type Fetch, type Obj } from './http.mts';
import type { Outcome } from './pipelines.mts';
import { ProviderError } from './provider.mts';

export const HOST = 'https://dev.azure.com';
const VERSION = 'api-version=7.1';
/** The longest wait it may ask for that is waited out here, once. */
const MAX_WAIT_S = 10;

/** What a refusal and a miss mean to whoever asked, in plain words. */
export interface Meanings {
  denied: string;
  notFound: string;
}

/** A person's name as shown to others. */
export const nameOf = (who: unknown): string | null => (isObj(who) ? str(who.displayName, 200) : '') || null;

const RESULT: Record<string, Outcome> = {
  succeeded: 'succeeded',
  partiallysucceeded: 'partiallySucceeded',
  succeededwithissues: 'partiallySucceeded',
  failed: 'failed',
  canceled: 'canceled',
  abandoned: 'canceled',
  skipped: 'skipped',
};

/** A run says `notStarted` and `cancelling`, and a part of one says `pending`. */
export function outcomeOf(status: unknown, result: unknown): Outcome {
  switch (str(status).toLowerCase()) {
    case 'completed':
      return RESULT[str(result).toLowerCase()] ?? 'unknown';
    case 'inprogress':
    case 'cancelling':
      return 'running';
    case 'notstarted':
    case 'postponed':
    case 'pending':
      return 'waiting';
    default:
      return 'unknown';
  }
}

/** One part of a path. A name of only dots would climb out of it, however it is written. */
export function segment(name: string): string {
  if (/^\.+$/.test(name)) throw new ProviderError('notFound', 'The project file has a name that cannot exist in Azure DevOps.');
  return encodeURIComponent(name);
}

/** The Microsoft directory an organisation belongs to, which Azure DevOps names to anyone who asks without signing in.
 *  A person who is a guest there has to sign in to it, and not to their own. Undefined when it names none. */
export async function tenantOf(organization: string, fetch: Fetch): Promise<string | undefined> {
  try {
    const response = await fetch(`${HOST}/${segment(organization)}/_apis/projects?${VERSION}`, {
      headers: { 'X-TFS-FedAuthRedirect': 'Suppress' },
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel();
    const tenant = response.headers.get('x-vss-resourcetenant') ?? '';
    return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(tenant) && !/^[0-]+$/.test(tenant) ? tenant.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

export class AzureClient {
  readonly #organization: string;
  readonly #access: Access;
  readonly #meanings: Meanings;
  readonly #sleep: (ms: number) => Promise<void>;

  constructor(organization: string, access: Access, meanings: Meanings) {
    this.#organization = organization;
    this.#access = access;
    this.#meanings = meanings;
    this.#sleep = access.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /**
   * One call, read-only: a body is only ever a query. `scope` is the names the address starts with, such as a project
   * and a team; `route` is the part after `_apis/`. Every failure comes out as a reason in plain words.
   */
  async call(scope: readonly string[], route: string, signal: AbortSignal, query?: unknown): Promise<Obj> {
    const answer = await this.maybe(scope, route, signal, query);
    if (!answer) throw new ProviderError('unexpected', 'Azure DevOps gave no answer where one was expected.');
    return answer;
  }

  /** The same, for something Azure DevOps may have nothing to say about. */
  async maybe(scope: readonly string[], route: string, signal: AbortSignal, query?: unknown): Promise<Obj | undefined> {
    const url = `${HOST}/${[this.#organization, ...scope].map(segment).join('/')}/_apis/${route}${route.includes('?') ? '&' : '?'}${VERSION}`;
    return this.#send(url, signal, query, false);
  }

  async #send(url: string, signal: AbortSignal, query: unknown, again: boolean): Promise<Obj | undefined> {
    const token = await this.#access.token();
    let response: Response;
    let text: string;
    try {
      response = await this.#access.fetch(url, {
        method: query ? 'POST' : 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          'X-TFS-FedAuthRedirect': 'Suppress',
          ...(query ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(query ? { body: JSON.stringify(query) } : {}),
        redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
      });
      text = await readText(response, 'Azure DevOps');
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      throw new ProviderError('offline', 'Azure DevOps could not be reached. Check the connection, then refresh.');
    }
    const { status } = response;
    if (status === 429 || status === 503) {
      const wait = Number(response.headers.get('retry-after') ?? (again ? NaN : 1));
      if (!again && wait >= 0 && wait <= MAX_WAIT_S) {
        await this.#sleep(wait * 1000);
        if (!signal.aborted) return this.#send(url, signal, query, true);
      }
      throw new ProviderError('busy', 'Azure DevOps is busy and asked us to wait. Try again in a few minutes.');
    }
    // A sign-in page, however it is sent, means the sign-in was not accepted.
    if (status === 401 || status === 203 || (status >= 300 && status < 400)) {
      const message = 'Azure DevOps did not accept the sign-in. Connect again.';
      this.#access.refused?.(message);
      throw new ProviderError('signedOut', message);
    }
    if (status === 403) throw new ProviderError('denied', this.#meanings.denied);
    const answer = parse(text);
    if (status === 404) throw new NoSuchThing(isObj(answer) ? str(answer.typeKey) : '', this.#meanings.notFound);
    if (status === 204 || (response.ok && answer === null)) return undefined;
    if (!response.ok || !isObj(answer)) throw new ProviderError('unexpected', `Azure DevOps gave an answer this does not understand (${status}).`);
    return answer;
  }
}

export class NoSuchThing extends ProviderError {
  /** Azure DevOps' own name for what was not found. */
  readonly kind: string;

  constructor(kind: string, message: string) {
    super('notFound', message);
    this.kind = kind;
  }
}
