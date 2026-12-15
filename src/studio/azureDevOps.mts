// Reads a backlog from Azure DevOps in the cloud, over its documented REST API (7.1). Pure but for the fetch passed in,
// so the tests give it made-up answers. It talks to one host, follows no redirect, and has no call that writes.

import {
  MAX_DETAIL_CHARS,
  MAX_ITEMS,
  ProviderError,
  type BacklogPage,
  type BacklogProvider,
  type Category,
  type Sprint,
  type WorkItem,
  type WorkItemDetail,
} from './provider.mts';

const HOST = 'https://dev.azure.com';
const VERSION = 'api-version=7.1';
const TIMEOUT_MS = 20_000;
/** The list of work item types alone can be half a megabyte. */
const MAX_BYTES = 16 * 1024 * 1024;
/** Rich text can carry whole pictures; only this much of one field is turned into plain text. */
const MAX_RAW_CHARS = 200_000;
/** Azure DevOps gives at most this many items at a time. */
const BATCH = 200;
/** The longest wait it may ask for that is waited out here, once. */
const MAX_WAIT_S = 10;

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface Target {
  organization: string;
  /** Names, or ids. */
  project: string;
  team?: string;
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const str = (x: unknown, max = 400): string => (typeof x === 'string' ? x.slice(0, max) : '');
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const dayOf = (x: unknown) => (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(x) ? x.slice(0, 10) : null);
const isId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0 && (x as number) < 2 ** 31;

/** One part of a path. A name of only dots would climb out of it, however it is written. */
function segment(name: string): string {
  if (/^\.+$/.test(name)) throw new ProviderError('notFound', 'The project file names a project or team that cannot exist.');
  return encodeURIComponent(name);
}

/** An item's page, for the person's own browser. */
export const itemUrl = (target: Target, id: number) => `${HOST}/${segment(target.organization)}/${segment(target.project)}/_workitems/edit/${id}`;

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

const CATEGORY: Record<string, Category> = {
  proposed: 'proposed',
  inprogress: 'inProgress',
  resolved: 'resolved',
  completed: 'completed',
  removed: 'removed',
};
const FIELDS = ['System.Id', 'System.WorkItemType', 'System.Title', 'System.State', 'System.AssignedTo'];

/** Each type's states, and the kind of state each is. */
type States = Map<string, Map<string, Category>>;

/** What the card names as its source. */
export const sourceOf = ({ project, team }: Target) => `Azure DevOps, ${project}${team ? `, ${team}` : ''}`;

export class AzureBacklog implements BacklogProvider {
  readonly source: string;
  readonly #target: Target;
  readonly #token: () => Promise<string>;
  readonly #fetch: Fetch;
  readonly #sleep: (ms: number) => Promise<void>;
  #states: States | undefined;

  constructor(target: Target, use: { token: () => Promise<string>; fetch: Fetch; sleep?: (ms: number) => Promise<void> }) {
    this.source = sourceOf(target);
    this.#target = target;
    this.#token = use.token;
    this.#fetch = use.fetch;
    this.#sleep = use.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async backlog(signal: AbortSignal): Promise<BacklogPage> {
    // Read afresh each time: a project can change its states.
    const [states, current] = await Promise.all([this.#readStates(signal), this.#currentSprint(signal)]);
    const ids = current ? await this.#sprintIds(current.id, signal) : await this.#openIds(states, signal);
    const items = await this.#items(ids.slice(0, MAX_ITEMS), states, signal);
    // An open item is one whose own type says so: two types can use one word for different things.
    const open = current ? items : items.filter((w) => w.category !== 'completed' && w.category !== 'removed');
    return { sprint: current?.sprint ?? null, items: open, more: ids.length > MAX_ITEMS };
  }

  async item(id: number, signal: AbortSignal): Promise<WorkItemDetail> {
    const states = this.#states ?? (await this.#readStates(signal));
    // Every field, not a chosen few: asking for one a project does not have fails the whole call.
    const raw = await this.#call(this.#project(`wit/workitems/${id}?${VERSION}`), signal);
    const item = toItem(raw, states);
    if (!item) throw new ProviderError('unexpected', 'Azure DevOps sent an item in a form this does not know.');
    const f = (raw as Obj).fields as Obj;
    // A bug keeps its text in its own field.
    const raws = [f['System.Description'] || f['Microsoft.VSTS.TCM.ReproSteps'], f['Microsoft.VSTS.Common.AcceptanceCriteria']];
    const texts = raws.map((x) => plainText(str(x, MAX_RAW_CHARS)));
    const [description, criteria] = texts.map((t) => t.slice(0, MAX_DETAIL_CHARS)) as [string, string];
    const changed = Date.parse(str(f['System.ChangedDate']));
    return {
      ...item,
      iteration: str(f['System.IterationPath'], 1000),
      area: str(f['System.AreaPath'], 1000),
      tags: str(f['System.Tags'], 4000)
        .split(';')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 100),
      parent: isId(f['System.Parent']) ? f['System.Parent'] : null,
      changedAt: Number.isNaN(changed) ? null : new Date(changed).toISOString(),
      description,
      criteria,
      cut: raws.some((x) => typeof x === 'string' && x.length > MAX_RAW_CHARS) || texts.some((t) => t.length > MAX_DETAIL_CHARS),
    };
  }

  // ——— The calls ———

  #project(rest: string): string {
    return `${HOST}/${segment(this.#target.organization)}/${segment(this.#target.project)}/_apis/${rest}`;
  }

  /** The team's part of the API. With no team named, Azure DevOps uses the project's default one. */
  #team(rest: string): string {
    const { organization, project, team } = this.#target;
    return `${HOST}/${[organization, project, ...(team ? [team] : [])].map(segment).join('/')}/_apis/work/teamsettings/${rest}`;
  }

  async #readStates(signal: AbortSignal): Promise<States> {
    const types = list(((await this.#call(this.#project(`wit/workitemtypes?${VERSION}`), signal)) as Obj).value).filter(isObj);
    this.#states = new Map(
      types.map((t) => [
        str(t.name),
        new Map(
          list(t.states)
            .filter(isObj)
            .map((s) => [str(s.name), CATEGORY[str(s.category).toLowerCase()] ?? 'unknown']),
        ),
      ]),
    );
    return this.#states;
  }

  async #currentSprint(signal: AbortSignal): Promise<{ id: string; sprint: Sprint } | undefined> {
    let answer: unknown;
    try {
      answer = await this.#call(this.#team(`iterations?$timeframe=current&${VERSION}`), signal);
    } catch (err) {
      // Azure DevOps answers "no sprint now" as something not found.
      // The project was found a moment ago, so with no team named this can only mean there is no sprint now.
      if (err instanceof NoSuchThing && (!this.#target.team || /iteration/i.test(err.kind))) return undefined;
      throw err;
    }
    const raw = list((answer as Obj).value).find(isObj);
    if (!raw || !str(raw.id)) return undefined;
    const dates = isObj(raw.attributes) ? raw.attributes : {};
    return { id: str(raw.id), sprint: { name: str(raw.name) || 'Current sprint', start: dayOf(dates.startDate), end: dayOf(dates.finishDate) } };
  }

  async #sprintIds(sprint: string, signal: AbortSignal): Promise<number[]> {
    const answer = (await this.#call(this.#team(`iterations/${segment(sprint)}/workitems?${VERSION}`), signal)) as Obj;
    const ids = list(answer.workItemRelations).map((r) => (isObj(r) && isObj(r.target) ? r.target.id : undefined));
    return [...new Set(ids.filter(isId))];
  }

  async #openIds(states: States, signal: AbortSignal): Promise<number[]> {
    // Only words that mean finished in every type that has them; the rest is sorted out item by item.
    const meanings = new Map<string, Set<boolean>>();
    for (const type of states.values()) {
      for (const [name, category] of type) {
        meanings.set(name, (meanings.get(name) ?? new Set()).add(category === 'completed' || category === 'removed'));
      }
    }
    const finished = [...meanings].filter(([, m]) => m.size === 1 && m.has(true)).map(([name]) => `'${name.replaceAll("'", "''")}'`);
    const query =
      'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project' +
      (finished.length ? ` AND [System.State] NOT IN (${finished.join(', ')})` : '') +
      ' ORDER BY [System.ChangedDate] DESC';
    const answer = (await this.#call(this.#project(`wit/wiql?$top=${MAX_ITEMS + 1}&${VERSION}`), signal, { query })) as Obj;
    return list(answer.workItems)
      .map((w) => (isObj(w) ? w.id : undefined))
      .filter(isId);
  }

  async #items(ids: number[], states: States, signal: AbortSignal): Promise<WorkItem[]> {
    const found = new Map<number, WorkItem>();
    for (let i = 0; i < ids.length; i += BATCH) {
      // An item the person may not see is left out, and does not spoil the rest.
      const body = { ids: ids.slice(i, i + BATCH), fields: FIELDS, errorPolicy: 'Omit' };
      const answer = (await this.#call(this.#project(`wit/workitemsbatch?${VERSION}`), signal, body)) as Obj;
      for (const raw of list(answer.value)) {
        const item = toItem(raw, states);
        if (item) found.set(item.id, item);
      }
    }
    return ids.map((id) => found.get(id)).filter((w) => w !== undefined);
  }

  /** One call, read-only: a body is only ever a query. Every failure comes out as a reason in plain words. */
  async #call(url: string, signal: AbortSignal, query?: unknown, again = false): Promise<unknown> {
    const token = await this.#token();
    let response: Response;
    let text: string;
    try {
      response = await this.#fetch(url, {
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
      text = await readText(response);
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      throw new ProviderError('offline', 'Azure DevOps could not be reached. Check the connection, then refresh.');
    }
    const { status } = response;
    if (status === 429 || status === 503) {
      const wait = Number(response.headers.get('retry-after') ?? (again ? NaN : 1));
      if (!again && wait >= 0 && wait <= MAX_WAIT_S) {
        await this.#sleep(wait * 1000);
        if (!signal.aborted) return this.#call(url, signal, query, true);
      }
      throw new ProviderError('busy', 'Azure DevOps is busy and asked us to wait. Try again in a few minutes.');
    }
    // A sign-in page, however it is sent, means the sign-in was not accepted.
    if (status === 401 || status === 203 || (status >= 300 && status < 400)) {
      throw new ProviderError('signedOut', 'Azure DevOps did not accept the sign-in. Connect again.');
    }
    if (status === 403) throw new ProviderError('denied', 'This account may not read this backlog in Azure DevOps.');
    const answer = parse(text);
    if (status === 404) throw new NoSuchThing(isObj(answer) ? str(answer.typeKey) : '');
    if (!response.ok || !isObj(answer)) throw new ProviderError('unexpected', `Azure DevOps gave an answer this does not understand (${status}).`);
    return answer;
  }
}

class NoSuchThing extends ProviderError {
  /** Azure DevOps' own name for what was not found. */
  readonly kind: string;

  constructor(kind: string) {
    super('notFound', 'Azure DevOps has no such project or team, or this account cannot see it. Check the project file’s “project” and “team”.');
    this.kind = kind;
  }
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function readText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  for (let bytes = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > MAX_BYTES) {
      await reader.cancel();
      throw new ProviderError('unexpected', 'Azure DevOps sent far more than expected, so it was not read.');
    }
    text += decoder.decode(value, { stream: true });
  }
}

function toItem(raw: unknown, states: States): WorkItem | undefined {
  if (!isObj(raw) || !isId(raw.id) || !isObj(raw.fields)) return undefined;
  const f = raw.fields;
  const type = str(f['System.WorkItemType']);
  const state = str(f['System.State']);
  const who = f['System.AssignedTo'];
  return {
    id: raw.id,
    type,
    title: str(f['System.Title']) || 'Untitled',
    state,
    category: states.get(type)?.get(state) ?? 'unknown',
    assignedTo: (isObj(who) ? str(who.displayName) : str(who)) || null,
  };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', bull: '•' };

/** An item's rich text as plain text with its line breaks. The page shows the result as text, so this is for reading,
 *  not for safety. Text that is not HTML, such as Markdown, comes through as it is. */
export function plainText(raw: string): string {
  // No pattern here can look past the next "<", so odd text cannot make it slow.
  const isHtml = /<[a-z/!][^<>]*>/i.test(raw);
  const text = isHtml
    ? raw
        .replace(/\s+/g, ' ')
        .replace(/<li\b[^<>]*>/gi, '\n• ')
        .replace(/<(?:br|\/p|\/div|\/h[1-6]|\/tr|\/ul|\/ol|\/pre)\b[^<>]*>/gi, '\n')
        .replace(/<\/t[dh]\b[^<>]*>/gi, ' ')
        .replace(/<[a-z/!][^<>]*>/gi, '')
        .replace(/ *\n */g, '\n')
    : raw;
  return text
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (whole, decimal, hex, name) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? whole;
      const code = decimal ? Number(decimal) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
