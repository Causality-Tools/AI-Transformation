// The Repositories card, built from what VS Code's Git support reports and what the project file lists. Pure, so it is
// tested without VS Code. No folder or address leaves here: the webview gets labels and counts.

/** A repository as Git has it on this computer. */
export interface RepoSeen {
  /** Its folder, with links followed. */
  dir: string;
  label: string;
  /** Null when no branch is checked out. */
  branch: string | null;
  commit: string | null;
  /** Files changed, added or removed and not committed. */
  changes: number;
  conflicts: number;
  /** Commits to push and to pull, as of the last fetch. Null when the branch follows none on the server. */
  ahead: number | null;
  behind: number | null;
  remotes: string[];
}

/** A repository the project file lists. */
export interface RepoListed {
  id: string;
  remote: string;
  required: boolean;
  /** Its folder with links followed, or null when there is none yet. */
  dir: string | null;
}

export const REPO_STATUSES = ['ready', 'missing', 'unread', 'different'] as const;

export interface RepoRow {
  id: string;
  label: string;
  /** `missing`: no folder yet. `unread`: a folder Git has not opened. `different`: another repository is in it. */
  status: (typeof REPO_STATUSES)[number];
  required: boolean;
  branch: string | null;
  commit: string | null;
  changes: number;
  conflicts: number;
  ahead: number | null;
  behind: number | null;
}

export const GIT_STATUSES = ['reading', 'off', 'ready'] as const;

export interface RepositoriesState {
  /** `off`: VS Code's Git support is turned off, or Git is not installed. */
  status: (typeof GIT_STATUSES)[number];
  observedAt: string | null;
  /** Whether these are the project's repositories, or whatever is open in this window. */
  from: 'project' | 'window';
  items: RepoRow[];
}

export const MAX_REPOSITORIES = 100;
export const READING: RepositoriesState = { status: 'reading', observedAt: null, from: 'window', items: [] };

/** An address as host and names, so that one repository's different addresses compare as equal. */
export function canonicalRemote(remote: string): string | undefined {
  let plain: string;
  try {
    plain = decodeURIComponent(remote.trim()).toLowerCase();
  } catch {
    return undefined;
  }
  plain = plain.replace(/\/+$/, '').replace(/\.git$/, '');
  const address = /^(?:https?|ssh|git):\/\/(?:[^/@]*@)?([^/:]+)(?::\d+)?\/(.+)$/.exec(plain) ?? /^(?:[^/@:]+@)?([^/:]+):(?!\/\/)(.+)$/.exec(plain);
  if (!address) return undefined;
  const host = address[1]!;
  let names = address[2]!.split('/').filter(Boolean);
  if (host === 'github.com') return names.length === 2 ? `github/${names.join('/')}` : undefined;
  if (host === 'ssh.dev.azure.com') {
    if (names[0] !== 'v3') return undefined;
    names = names.slice(1);
  } else if (host === 'dev.azure.com') {
    const git = names.indexOf('_git');
    // A repository named after its project can leave the project out.
    if (git === 1) names = [names[0]!, names[2] ?? '', names[2] ?? ''];
    else if (git === 2) names = [names[0]!, names[1]!, names[3] ?? ''];
    else return undefined;
  } else return undefined;
  return names.length === 3 && names.every(Boolean) ? `azure/${names.join('/')}` : undefined;
}

const NOTHING = { branch: null, commit: null, changes: 0, conflicts: 0, ahead: null, behind: null };
const facts = ({ branch, commit, changes, conflicts, ahead, behind }: RepoSeen) => ({ branch, commit, changes, conflicts, ahead, behind });

function listedRow(listed: RepoListed, seen: readonly RepoSeen[]): Omit<RepoRow, 'id'> {
  const base = { label: listed.id, required: listed.required };
  if (listed.dir === null) return { ...base, status: 'missing', ...NOTHING };
  const found = seen.find((s) => s.dir === listed.dir);
  if (!found) return { ...base, status: 'unread', ...NOTHING };
  const wanted = canonicalRemote(listed.remote);
  if (!wanted || !found.remotes.some((r) => canonicalRemote(r) === wanted)) return { ...base, status: 'different', ...NOTHING };
  return { ...base, status: 'ready', ...facts(found) };
}

export function repositoriesState(input: {
  status: RepositoriesState['status'];
  seen: readonly RepoSeen[];
  /** Undefined when there is no project file to go by. */
  listed: readonly RepoListed[] | undefined;
  observedAt: Date | undefined;
}): RepositoriesState {
  const { status, seen, listed } = input;
  const from = listed ? 'project' : 'window';
  if (status !== 'ready') return { status, observedAt: null, from, items: [] };
  const rows = listed
    ? listed.map((l) => listedRow(l, seen))
    : [...seen].sort((a, b) => a.label.localeCompare(b.label)).map((s) => ({ label: s.label, required: true, status: 'ready' as const, ...facts(s) }));
  return {
    status,
    observedAt: input.observedAt?.toISOString() ?? null,
    from,
    items: rows.slice(0, MAX_REPOSITORIES).map((row, i) => ({ id: `r${i}`, ...row })),
  };
}
