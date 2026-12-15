// Checks for untrusted JSON. Each returns the value with its type, or throws Invalid naming the field that failed,
// so a broken file or message is refused whole and the reason can be shown. Pure, so it runs on both sides.

export class Invalid extends Error {}

export type Obj = Record<string, unknown>;

export const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);

export function fail(at: string, what: string): never {
  throw new Invalid(`${at}: ${what}`);
}

/** An object with exactly these fields: none missing, none extra. An optional value is null, never left out. */
export function fields(x: unknown, at: string, keys: readonly string[]): Obj {
  if (!isObj(x)) fail(at, 'expected an object');
  for (const k of Object.keys(x)) if (!keys.includes(k)) fail(at, `unexpected field "${k}"`);
  for (const k of keys) if (!(k in x)) fail(at, `missing field "${k}"`);
  return x;
}

export function text(x: unknown, at: string, max = 200): string {
  if (typeof x !== 'string' || x.length === 0 || x.length > max) fail(at, `expected text of 1 to ${max} characters`);
  return x;
}

/** Text that must also match a pattern, such as an id or a branch name. */
export function token(x: unknown, at: string, pattern: RegExp): string {
  if (typeof x !== 'string' || !pattern.test(x)) fail(at, `expected a value matching ${pattern}`);
  return x;
}

export const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;

export function oneOf<T extends string>(x: unknown, at: string, values: readonly T[]): T {
  if (typeof x !== 'string' || !(values as readonly string[]).includes(x)) fail(at, `expected one of ${values.join(', ')}`);
  return x as T;
}

export function count(x: unknown, at: string, max = 1_000_000): number {
  if (!Number.isInteger(x) || (x as number) < 0 || (x as number) > max) fail(at, `expected a whole number from 0 to ${max}`);
  return x as number;
}

/** A calendar day, YYYY-MM-DD. */
export function day(x: unknown, at: string): string {
  if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x) || Number.isNaN(Date.parse(`${x}T00:00:00Z`))) {
    fail(at, 'expected a day as YYYY-MM-DD');
  }
  return x;
}

/** A moment in UTC, ISO 8601 with a Z. */
export function instant(x: unknown, at: string): string {
  if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/.test(x) || Number.isNaN(Date.parse(x))) {
    fail(at, 'expected a UTC time such as 2026-12-14T09:30:00Z');
  }
  return x;
}

export function bool(x: unknown, at: string): boolean {
  if (typeof x !== 'boolean') fail(at, 'expected true or false');
  return x;
}

export function list<T>(x: unknown, at: string, max: number, each: (value: unknown, at: string) => T): T[] {
  if (!Array.isArray(x) || x.length > max) fail(at, `expected a list of at most ${max}`);
  return x.map((value, i) => each(value, `${at}[${i}]`));
}

export function nullable<T>(x: unknown, at: string, each: (value: unknown, at: string) => T): T | null {
  return x === null ? null : each(x, at);
}

const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/**
 * A path inside a folder: plain names joined by "/". This refuses "..", absolute paths, drive letters, backslashes,
 * URLs (a colon is not allowed) and escapes, so a path can never lead outside the folder it is read against.
 */
export function relPath(x: unknown, at: string): string {
  if (typeof x !== 'string' || x.length > 300 || !x.split('/').every((s) => SEGMENT.test(s) && s !== '..')) {
    fail(at, 'expected a path inside the folder, such as src/app.ts');
  }
  return x;
}

export function unique(ids: readonly string[], at: string): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) fail(at, `"${id}" appears twice`);
    seen.add(id);
  }
}
