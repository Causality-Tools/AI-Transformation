// Reads a backlog from Azure DevOps. The client it is given can only read.

import { AzureClient, HOST, NoSuchThing, segment } from './azureClient.mts';
import { isId, isObj, list, str, type Access } from './http.mts';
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

/** Rich text can carry whole pictures; only this much of one field is turned into plain text. */
const MAX_RAW_CHARS = 200_000;
/** Azure DevOps gives at most this many items at a time. */
const BATCH = 200;

export interface Target {
  organization: string;
  /** Names, or ids. */
  project: string;
  team?: string;
}

const dayOf = (x: unknown) => (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(x) ? x.slice(0, 10) : null);

/** The day it is where the person is, written as a sprint's days are. */
const dayNow = (now: Date) => [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

/** An item's page, for the person's own browser. */
export const itemUrl = (target: Target, id: number) => `${HOST}/${segment(target.organization)}/${segment(target.project)}/_workitems/edit/${id}`;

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
  readonly #client: AzureClient;
  readonly #now: () => Date;
  #states: States | undefined;

  constructor(target: Target, access: Access, now: () => Date = () => new Date()) {
    this.source = sourceOf(target);
    this.#now = now;
    this.#target = target;
    this.#client = new AzureClient(target.organization, access, {
      denied: 'This account may not read this backlog in Azure DevOps.',
      notFound: 'Azure DevOps has no such project or team, or this account cannot see it. Check the project file’s “project” and “team”.',
    });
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
    const raw = await this.#project(`wit/workitems/${id}`, signal);
    const item = toItem(raw, states);
    if (!item) throw new ProviderError('unexpected', 'Azure DevOps sent an item in a form this does not know.');
    const f = raw.fields as Record<string, unknown>;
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

  #project(route: string, signal: AbortSignal, query?: unknown): Promise<Record<string, unknown>> {
    return this.#client.call([this.#target.project], route, signal, query);
  }

  /** The team's part of the API. With no team named, Azure DevOps uses the project's default one. */
  #team(route: string, signal: AbortSignal): Promise<Record<string, unknown>> {
    const { project, team } = this.#target;
    return this.#client.call(team ? [project, team] : [project], `work/teamsettings/${route}`, signal);
  }

  async #readStates(signal: AbortSignal): Promise<States> {
    const types = list((await this.#project('wit/workitemtypes', signal)).value).filter(isObj);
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
    let answer: Record<string, unknown>;
    try {
      answer = await this.#team('iterations?$timeframe=current', signal);
    } catch (err) {
      // Azure DevOps answers "no sprint now" as something not found.
      // The project was found a moment ago, so with no team named this can only mean there is no sprint now.
      if (err instanceof NoSuchThing && (!this.#target.team || /iteration/i.test(err.kind))) return undefined;
      throw err;
    }
    const raw = list(answer.value).find(isObj);
    if (!raw || !str(raw.id)) return undefined;
    const dates = isObj(raw.attributes) ? raw.attributes : {};
    // When no sprint covers today, Azure DevOps still calls the last one current, however long ago it ended.
    const end = dayOf(dates.finishDate);
    if (end && end < dayNow(this.#now())) return undefined;
    return { id: str(raw.id), sprint: { name: str(raw.name) || 'Current sprint', start: dayOf(dates.startDate), end } };
  }

  async #sprintIds(sprint: string, signal: AbortSignal): Promise<number[]> {
    const answer = await this.#team(`iterations/${segment(sprint)}/workitems`, signal);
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
    const answer = await this.#project(`wit/wiql?$top=${MAX_ITEMS + 1}`, signal, { query });
    return list(answer.workItems)
      .map((w) => (isObj(w) ? w.id : undefined))
      .filter(isId);
  }

  async #items(ids: number[], states: States, signal: AbortSignal): Promise<WorkItem[]> {
    const found = new Map<number, WorkItem>();
    for (let i = 0; i < ids.length; i += BATCH) {
      // An item the person may not see is left out, and does not spoil the rest.
      const body = { ids: ids.slice(i, i + BATCH), fields: FIELDS, errorPolicy: 'Omit' };
      const answer = await this.#project('wit/workitemsbatch', signal, body);
      for (const raw of list(answer.value)) {
        const item = toItem(raw, states);
        if (item) found.set(item.id, item);
      }
    }
    return ids.map((id) => found.get(id)).filter((w) => w !== undefined);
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
