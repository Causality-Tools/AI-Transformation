// What Claude Code is told when it works in a folder: every file it reads as instructions or memory, where it is and
// when Claude Code reads it, as its own pages say (https://code.claude.com/docs/en/memory). Skills are on the Agent
// Skills page, not here. Shared with the page: the finding is in toldFind.mts. `withoutMemoryLine` works out
// MEMORY.md's text for when a memory is deleted.

/** Where a file comes from: set for everyone on the computer, the person's own, a folder above this one, this
 *  workspace, or Claude's own memory of it. */
export const TOLD_GROUPS = ['organisation', 'personal', 'above', 'workspace', 'memory'] as const;
export type ToldGroup = (typeof TOLD_GROUPS)[number];

/** What a file is to Claude Code. `local` is CLAUDE.local.md; `imported` is pulled in by another with @path. */
export const TOLD_KINDS = ['instructions', 'local', 'rule', 'imported', 'index', 'memory', 'agent', 'command', 'style'] as const;
export type ToldKind = (typeof TOLD_KINDS)[number];

/** When Claude Code reads it: at every start, when it works in that folder, when it works on files a rule names,
 *  when it needs it, when it is asked for, or while it is the chosen output style. */
export const TOLD_WHEN = ['always', 'folder', 'paths', 'needed', 'used', 'chosen'] as const;
export type ToldWhen = (typeof TOLD_WHEN)[number];

export interface ToldFile {
  /** Stands for the file's path, which the webview never sees or sends. */
  id: string;
  group: ToldGroup;
  kind: ToldKind;
  /** As shown: from its group's folder, or from the home folder as ~. */
  name: string;
  description: string | null;
  when: ToldWhen;
  /** For an imported file, the name of the one that pulls it in. */
  by: string | null;
  /** For a memory of one of the project file's clones, the clone's name. */
  of: string | null;
  /** The organisation's own are set by an administrator, and only opened. */
  canDelete: boolean;
}

export interface ToldState {
  status: 'reading' | 'ready';
  /** Whether a folder is open for Claude Code to work in. */
  open: boolean;
  files: ToldFile[];
  /** True when there were more than MAX_TOLD. */
  cut: boolean;
}

export const NO_TOLD: ToldState = { status: 'reading', open: false, files: [], cut: false };
export const MAX_TOLD = 300;
export const MAX_TOLD_NAME = 500;
export const MAX_TOLD_DESCRIPTION = 300;
export const TOLD_ID = /^[0-9a-f]{16}$/;

export const MEMORY_INDEX = 'MEMORY.md';

/** The organisation's CLAUDE.md, where Claude Code looks for it on each kind of computer. */
export function managedFile(platform: string): string {
  if (platform === 'darwin') return '/Library/Application Support/ClaudeCode/CLAUDE.md';
  if (platform === 'win32') return 'C:\\Program Files\\ClaudeCode\\CLAUDE.md';
  return '/etc/claude-code/CLAUDE.md';
}

/** The name of the folder under ~/.claude/projects where Claude Code keeps a folder's memory: its path with every
 *  character that is not a letter or digit as "-". Seen in Claude Code's own folders; its pages do not say. */
export function memoryKey(path: string): string {
  return path.replace(/[^A-Za-z0-9]/g, '-');
}

/** The files a text pulls in with @path, as written: not in a fenced block, a code span or an HTML comment, and
 *  starting a line or after a space, so an email address is not one. A backslash keeps a space in a path. */
export function importsOf(text: string): string[] {
  const kept: string[] = [];
  let fence: string | null = null;
  for (const line of text.replace(/<!--[\s\S]*?-->/g, ' ').split(/\r?\n/)) {
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null;
      continue;
    }
    if (mark) {
      fence = mark;
      continue;
    }
    kept.push(line.replace(/(`+)[^`]*?\1/g, ' '));
  }
  const found: string[] = [];
  for (const m of kept.join('\n').matchAll(/(?:^|\s)@((?:[^\s\\]|\\ )+)/g)) {
    const path = (m[1] ?? '').replace(/\\ /g, ' ');
    if (!found.includes(path)) found.push(path);
  }
  return found;
}

/** The keys of a front matter: Claude Code reads only `paths` from a rule's. */
export function frontKeys(text: string): string[] {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:[ \t]*\r?\n|$)/.exec(text);
  return (m?.[1] ?? '').split(/\r?\n/).map((l) => /^([A-Za-z_][\w-]*):/.exec(l)?.[1]).filter((k): k is string => !!k);
}

/** MEMORY.md without the lines that link to `file`, keeping every other line as it was. */
export function withoutMemoryLine(text: string, file: string): { text: string; removed: number } {
  const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const link = new RegExp(`\\]\\(\\s*<?(?:\\./)?${escaped}>?\\s*\\)`);
  const lines = text.split(/(?<=\n)/);
  const kept = lines.filter((l) => !link.test(l));
  return { text: kept.join(''), removed: lines.length - kept.length };
}

