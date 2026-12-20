// What every client of a website shares: reading an answer of a limited size, taking untrusted JSON apart, and how the
// person's sign-in is passed in. Pure but for the fetch passed in, so the tests give made-up answers.

import { ProviderError } from './provider.mts';

export const TIMEOUT_MS = 20_000;
/** Azure DevOps' list of work item types alone can be half a megabyte. */
const MAX_BYTES = 16 * 1024 * 1024;

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** How a place is reached as the person. */
export interface Access {
  /** Asked for at each call, and never kept. */
  token: () => Promise<string>;
  fetch: Fetch;
  /** The sign-in was not accepted. */
  refused?: (message: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

export type Obj = Record<string, unknown>;
export const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
export const str = (x: unknown, max = 400): string => (typeof x === 'string' ? x.slice(0, max) : '');
export const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
export const isId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0 && (x as number) < 2 ** 31;
/** A moment as ISO UTC, or null. Azure DevOps writes "never" as the year 1. */
export const momentOf = (x: unknown): string | null => {
  const at = Date.parse(str(x));
  return Number.isNaN(at) || at < 0 ? null : new Date(at).toISOString();
};

/** The day of a moment as it was sent, YYYY-MM-DD; null for anything else. */
export const dayOf = (x: unknown) => (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(x) ? x.slice(0, 10) : null);

/** The day it is where the person is, written as a sprint's days are. */
export const dayNow = (now: Date) => [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

export function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export async function readText(response: Response, who: string): Promise<string> {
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
      throw new ProviderError('unexpected', `${who} sent far more than expected, so it was not read.`);
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** Does a few things at a time, so a project with many repositories does not ask for all of them at once. The results
 *  are in the order given. */
export async function eachOf<T, R>(things: readonly T[], work: (thing: T, index: number) => Promise<R>, atOnce = 6): Promise<R[]> {
  const results: R[] = new Array(things.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < things.length; i = next++) results[i] = await work(things[i]!, i);
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, things.length) }, worker));
  return results;
}
