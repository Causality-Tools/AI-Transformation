// Where each value is in a JSON text, so a problem can be shown on its line. JSON.parse has already accepted the text
// when this reads it. It also finds what JSON.parse hides: a field written twice, of which only the last would count.

import type { Path } from './projectSchema.mts';

export interface Span {
  start: number;
  end: number;
}

export interface Source {
  /** Fields written more than once in the same group. */
  repeated: Path[];
  /** Nested further than any project file needs to be; nothing below was read. */
  tooDeep: boolean;
  /** Where to point for a path: a field's name, or a list entry's value. The whole text when there is no such path. */
  find(path: Path): Span;
}

const MAX_DEPTH = 20;

export function readSource(text: string): Source {
  const spans = new Map<string, Span>();
  const repeated: Path[] = [];
  let tooDeep = false;
  let at = 0;

  const space = () => {
    while (/\s/.test(text[at] ?? '')) at++;
  };
  const string = (): string => {
    const start = at++;
    while (text[at] !== '"') at += text[at] === '\\' ? 2 : 1;
    return JSON.parse(text.slice(start, ++at));
  };

  /** Reads one value and leaves `at` just after it. */
  const value = (path: Path): void => {
    space();
    const open = text[at];
    if (path.length > MAX_DEPTH) tooDeep = true;
    if (tooDeep) return;
    if (open === '"') {
      string();
    } else if (open === '{' || open === '[') {
      const close = open === '{' ? '}' : ']';
      const seen = new Set<string>();
      at++;
      space();
      for (let i = 0; text[at] !== close && !tooDeep; i++) {
        const start = at;
        let next: Path = [...path, i];
        if (open === '{') {
          const key = string();
          next = [...path, key];
          const span = { start, end: at };
          if (seen.has(key)) repeated.push(next);
          seen.add(key);
          spans.set(JSON.stringify(next), span);
          space();
          at++; // the colon
        }
        value(next);
        if (open === '[') {
          spans.set(JSON.stringify(next), { start, end: at });
        }
        space();
        if (text[at] === ',') at++;
        space();
      }
      at++;
    } else {
      while (at < text.length && !/[\s,\]}]/.test(text[at]!)) at++;
    }
  };
  value([]);

  return {
    repeated,
    tooDeep,
    find: (path) => spans.get(JSON.stringify(path)) ?? { start: 0, end: path.length ? text.length : Math.min(1, text.length) },
  };
}
