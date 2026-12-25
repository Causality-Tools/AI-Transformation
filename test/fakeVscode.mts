// A stand-in for the parts of VS Code that Agent Skills uses, so that what it says, asks and writes can be tested with
// real files and a made-up library. `withVscode.mts` puts it where `import * as vscode from 'vscode'` looks.

import { pathToFileURL } from 'node:url';

export interface Said {
  kind: 'info' | 'warning' | 'error';
  text: string;
  modal: boolean;
  detail: string;
  buttons: string[];
}
/** What happened, for a test to read, and how the person answers a message: undefined closes it. */
export const seen = { said: [] as Said[], opened: [] as string[], ran: [] as { command: string; args: unknown[] }[] };
export const person: { answer: (said: Said) => string | undefined | Promise<string | undefined>; settings: Record<string, unknown>; claude: boolean } = { answer: () => undefined, settings: {}, claude: true };
export function forget(): void {
  seen.said.length = seen.opened.length = seen.ran.length = 0;
  person.answer = () => undefined;
  person.settings = {};
  person.claude = true;
}

export class EventEmitter<T> {
  #all = new Set<(x: T) => void>();
  event = (f: (x: T) => void) => {
    this.#all.add(f);
    return { dispose: () => this.#all.delete(f) };
  };
  fire(x: T): void {
    for (const f of this.#all) f(x);
  }
  dispose(): void {
    this.#all.clear();
  }
}
export class RelativePattern {}

interface Parts {
  scheme: string;
  path: string;
  query?: string;
}
const uri = ({ scheme, path, query = '' }: Parts) => ({ scheme, path, query, fsPath: path, toString: () => (scheme === 'file' ? pathToFileURL(path).href : `${scheme}:${path}${query && `?${query}`}`) });
export const Uri = { file: (path: string) => uri({ scheme: 'file', path }), from: uri, parse: (text: string) => ({ toString: () => text }) };

const say = (kind: Said['kind']) => async (text: string, ...rest: unknown[]) => {
  const options = typeof rest[0] === 'object' ? (rest.shift() as { modal?: boolean; detail?: string }) : {};
  const said: Said = { kind, text, modal: options.modal === true, detail: options.detail ?? '', buttons: rest as string[] };
  seen.said.push(said);
  return person.answer(said);
};
export const window = { showInformationMessage: say('info'), showWarningMessage: say('warning'), showErrorMessage: say('error'), showTextDocument: async () => undefined };

const nothing = () => ({ dispose: () => undefined });
const watcher = () => ({ onDidCreate: nothing, onDidChange: nothing, onDidDelete: nothing, ...nothing() });
export const shown = new Map<string, { provideTextDocumentContent: (at: ReturnType<typeof uri>) => string }>();
export const workspace = {
  createFileSystemWatcher: watcher,
  onDidChangeConfiguration: nothing,
  registerTextDocumentContentProvider: (scheme: string, provider: { provideTextDocumentContent: (at: ReturnType<typeof uri>) => string }) => {
    shown.set(scheme, provider);
    return nothing();
  },
  getConfiguration: () => ({ get: (name: string, otherwise: unknown) => person.settings[name] ?? otherwise, inspect: () => undefined }),
};
export const extensions = { getExtension: () => (person.claude ? {} : undefined), onDidChange: nothing };
export const commands = {
  executeCommand: async (command: string, ...args: unknown[]) => {
    seen.ran.push({ command, args });
  },
};
export const env = {
  uriScheme: 'vscode',
  openExternal: async (at: { toString: () => string }) => {
    seen.opened.push(at.toString());
    return true;
  },
};
