// The messages between the extension and its webviews. Both sides parse every message with these functions and
// drop anything that does not match exactly: unknown types, extra fields, wrong shapes or oversized messages.
// There is deliberately no message that runs a command, reads a file or opens a URL.

import type { OverviewState, SectionCard, WikiSummary } from './overview.mts';

export const PROTOCOL_VERSION = 1;
const MAX_MESSAGE_CHARS = 64 * 1024;
const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;
const WIKI_ID = /^w\d{1,4}$/;

interface Envelope<T extends string> {
  v: typeof PROTOCOL_VERSION;
  requestId: string;
  type: T;
}

/** From a webview to the extension. */
export type ToExtension =
  | Envelope<'overview.ready'>
  | Envelope<'wiki.show'>
  | (Envelope<'wiki.open'> & { payload: { wikiId: string } });

/** From the extension to a webview. */
export type ToWebview = Envelope<'overview.state'> & { payload: OverviewState };

type Obj = Record<string, unknown>;

const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const hasOnly = (o: Obj, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k));
const isText = (x: unknown, max = 200): x is string => typeof x === 'string' && x.length <= max;
const isCount = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;

function tooBig(raw: unknown): boolean {
  try {
    return JSON.stringify(raw).length > MAX_MESSAGE_CHARS;
  } catch {
    return true;
  }
}

function envelope(raw: unknown, payload: boolean): raw is Obj & Envelope<string> {
  return (
    isObj(raw) &&
    !tooBig(raw) &&
    hasOnly(raw, payload ? ['v', 'requestId', 'type', 'payload'] : ['v', 'requestId', 'type']) &&
    raw.v === PROTOCOL_VERSION &&
    typeof raw.requestId === 'string' &&
    REQUEST_ID.test(raw.requestId)
  );
}

export function parseToExtension(raw: unknown): ToExtension | undefined {
  if (!isObj(raw)) return undefined;
  switch (raw.type) {
    case 'overview.ready':
    case 'wiki.show':
      return envelope(raw, false) ? { v: PROTOCOL_VERSION, requestId: raw.requestId, type: raw.type } : undefined;
    case 'wiki.open': {
      if (!envelope(raw, true)) return undefined;
      const p = raw.payload;
      if (!isObj(p) || !hasOnly(p, ['wikiId']) || typeof p.wikiId !== 'string' || !WIKI_ID.test(p.wikiId)) return undefined;
      return { v: PROTOCOL_VERSION, requestId: raw.requestId, type: 'wiki.open', payload: { wikiId: p.wikiId } };
    }
    default:
      return undefined;
  }
}

function wiki(x: unknown): x is WikiSummary {
  return (
    isObj(x) &&
    hasOnly(x, ['id', 'label', 'kind', 'pages', 'hasHome']) &&
    typeof x.id === 'string' &&
    WIKI_ID.test(x.id) &&
    isText(x.label, 500) &&
    (x.kind === 'github' || x.kind === 'ado') &&
    isCount(x.pages) &&
    typeof x.hasHome === 'boolean'
  );
}

function section(x: unknown): x is SectionCard {
  return (
    isObj(x) &&
    hasOnly(x, ['id', 'label', 'availability', 'detail']) &&
    isText(x.id, 40) &&
    isText(x.label) &&
    (x.availability === 'live' || x.availability === 'unavailable') &&
    isText(x.detail, 500)
  );
}

function state(x: unknown): x is OverviewState {
  return (
    isObj(x) &&
    hasOnly(x, ['observedAt', 'workspace', 'wikis', 'sections']) &&
    (x.observedAt === null || (typeof x.observedAt === 'string' && !Number.isNaN(Date.parse(x.observedAt)))) &&
    isText(x.workspace, 500) &&
    (x.wikis === null || (Array.isArray(x.wikis) && x.wikis.length <= 100 && x.wikis.every(wiki))) &&
    Array.isArray(x.sections) &&
    x.sections.length <= 20 &&
    x.sections.every(section)
  );
}

export function parseToWebview(raw: unknown): ToWebview | undefined {
  if (!isObj(raw) || raw.type !== 'overview.state' || !envelope(raw, true) || !state(raw.payload)) return undefined;
  return raw as unknown as ToWebview;
}

/** A request id that is unique enough within one webview's life. */
export function nextRequestId(counter: number): string {
  return `req-${counter}`;
}
