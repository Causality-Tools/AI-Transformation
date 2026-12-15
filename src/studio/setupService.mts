// Complete Setup and Undo Setup: reads and writes the person's own VS Code settings, through the public settings API
// only, as setup.mts plans. Nothing is changed until the person asks.

import * as vscode from 'vscode';
import {
  COLOR_THEME,
  WANTED,
  describe,
  lookInForce,
  lookPlan,
  parseRecord,
  plan,
  remember,
  undoPlan,
  type Change,
  type Held,
  type Look,
  type SetupState,
} from './setup.mts';

const RECORD = 'aiTransformation.setup';
const OFFERED = 'aiTransformation.setupOffered';
const PART_NAMES = { colours: 'colours', title: 'title bar', start: 'start page' } as const;

const read = (key: string): Held => {
  const held = vscode.workspace.getConfiguration().inspect(key);
  return { user: held?.globalValue, byDefault: held?.defaultValue };
};

const highContrast = () => {
  const { HighContrast, HighContrastLight } = vscode.ColorThemeKind;
  return [HighContrast, HighContrastLight].includes(vscode.window.activeColorTheme.kind);
};

const write = (key: string, value: unknown) =>
  vscode.workspace.getConfiguration().update(key, value, vscode.ConfigurationTarget.Global);

const reason = (err: unknown) => String((err instanceof Error && err.message) || err).slice(0, 600);

export class Setup implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly memory: vscode.Memento;
  private readonly disposables: vscode.Disposable[] = [];
  private running: Promise<boolean> | undefined;
  private problem: string | null = null;
  private fresh = false;

  constructor(memory: vscode.Memento) {
    this.memory = memory;
    this.disposables.push(
      this.changed,
      vscode.workspace.onDidChangeConfiguration((e) => {
        const ours = [COLOR_THEME, ...WANTED.map((w) => w.key)];
        if (!this.running && ours.some((key) => e.affectsConfiguration(key))) this.update();
      }),
      vscode.window.onDidChangeActiveColorTheme(() => !this.running && this.update()),
      // Setup may have been completed in another window.
      vscode.window.onDidChangeWindowState((e) => e.focused && !this.running && this.update()),
    );
    this.update();
  }

  private changes(): Change[] {
    return plan(read, highContrast());
  }

  private record() {
    return parseRecord(this.memory.get(RECORD));
  }

  state(): SetupState {
    const record = this.record();
    const changes = record ? [] : this.changes();
    if (changes.length) return { status: 'pending', changes: describe(changes, read), problem: this.problem };
    return { status: 'done', canUndo: !!record, fresh: this.fresh, note: this.problem ?? (record ? this.overridden() : null) ?? this.hint() };
  }

  /** Just after setup, where to find the other colours, for someone who did not expect these. */
  private hint(): string | null {
    const follows = this.fresh && this.look() === 'auto';
    return follows ? 'VS Code now matches your computer. To pick light or dark yourself, open the Overview.' : null;
  }

  /** The folder's own settings beat the person's, so say so when they do. */
  private overridden(): string | null {
    const config = vscode.workspace.getConfiguration();
    const follows = config.get('window.autoDetectColorScheme') === true;
    const parts = [{ key: COLOR_THEME, part: 'colours' } as const, ...WANTED]
      // While VS Code follows the computer, the one fixed theme is not drawn.
      .filter((w) => !(follows && w.key === COLOR_THEME))
      .filter((w) => {
        const held = config.inspect(w.key);
        const { user, byDefault } = read(w.key);
        return [held?.workspaceValue, held?.workspaceFolderValue].some((v) => v !== undefined && v !== (user ?? byDefault));
      })
      .map((w) => PART_NAMES[w.part]);
    return parts.length ? `This folder’s own settings still decide its ${[...new Set(parts)].join(' and ')}.` : null;
  }

  private update(): void {
    const { status } = this.state();
    if (status === 'pending') this.fresh = false;
    void vscode.commands.executeCommand('setContext', 'aiTransformation.canUndoSetup', !!this.record());
    this.changed.fire();
  }

  /** One at a time: a second click waits for the first. */
  private once(work: () => Promise<boolean>): Promise<boolean> {
    this.running ??= work().finally(() => {
      this.running = undefined;
      this.update();
    });
    return this.running;
  }

  /** Writes what is still to change. True when setup is complete; false when a setting could not be written, with
   *  the reason in the state. */
  complete(): Promise<boolean> {
    return this.once(async () => {
      this.problem = null;
      const changes = this.changes();
      // Someone who has run setup, and perhaps undone it, has found it: no notification about it after that.
      await this.offered();
      if (changes.length === 0) return true;
      this.problem = await this.apply(changes, true);
      this.fresh = this.problem === null;
      return this.fresh;
    });
  }

  /** Writes the changes, all or none. Returns why not, or null when they are written. With `record`, Undo Setup can
   *  put the old values back. */
  private async apply(changes: readonly Change[], record: boolean): Promise<string | null> {
    const earlier = this.memory.get(RECORD);
    // The old values are kept before the first write, so they survive even if VS Code closes halfway.
    if (record) await this.memory.update(RECORD, remember(this.record(), changes));
    const written: Change[] = [];
    try {
      for (const change of changes) {
        await write(change.key, change.write);
        written.push(change);
      }
      return null;
    } catch (err) {
      try {
        for (const change of written.reverse()) await write(change.key, change.before);
        if (record) await this.memory.update(RECORD, earlier);
      } catch {
        // The record stays, so Undo Setup can still put the old values back.
        return `VS Code saved only some of the settings.${record ? ' Undo Setup puts them back.' : ''} ${reason(err)}`;
      }
      return `VS Code would not save the settings, so nothing was changed. ${reason(err)}`;
    }
  }

  /** The look in force, or null under a high-contrast theme, which is left alone. */
  look(): Look | 'other' | null {
    return highContrast() ? null : lookInForce(read);
  }

  /** Gives VS Code the look the person picked. Returns what they should know: that it could not be saved, or that
   *  the folder's own settings win. After setup, Undo Setup takes this back too. */
  async pick(look: Look): Promise<{ problem: string } | { note: string } | null> {
    if (highContrast()) return { note: 'You are using a high-contrast theme, so the colours were left alone.' };
    while (this.running) await this.running;
    const outcome = { problem: null as string | null };
    await this.once(async () => {
      outcome.problem = await this.apply(lookPlan(look, read), !!this.record());
      return outcome.problem === null;
    });
    if (outcome.problem !== null) return { problem: outcome.problem };
    const note = this.overridden();
    return note !== null ? { note } : null;
  }

  /** Puts back what setup changed. */
  undo(): Promise<boolean> {
    return this.once(async () => {
      this.problem = null;
      this.fresh = false;
      const record = this.record();
      if (!record) return true;
      try {
        for (const change of undoPlan(record, read)) await write(change.key, change.write);
        await this.memory.update(RECORD, undefined);
        return true;
      } catch (err) {
        this.problem = `VS Code would not save the settings. ${reason(err)}`;
        return false;
      }
    });
  }

  /** The last failure, for a message. */
  get failure(): string | null {
    return this.problem;
  }

  /** Whether to offer setup in a notification: once ever, and only while there is something to do. */
  get unoffered(): boolean {
    return this.state().status === 'pending' && this.memory.get(OFFERED) !== true;
  }

  offered(): Thenable<void> {
    return this.memory.update(OFFERED, true);
  }

  dispose(): void {
    for (const d of this.disposables.splice(0)) d.dispose();
  }
}
