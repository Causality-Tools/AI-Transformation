// Checks project files as they are edited, and on request. VS Code's JSON support already underlines what the schema
// says (schemas/ai-project.schema.json), so this adds only what a schema cannot say, and neither says a thing twice.
// It reads the text of an open document and nothing else: no folder is looked at and no address is contacted.

import { basename } from 'node:path';
import * as vscode from 'vscode';
import { PROJECT_FILE, checkProject, summary, type Checked } from './projectFile.mts';

const PROBLEMS_VIEW = 'workbench.panel.markers.view.focus';
const PAUSE_MS = 300;

const isProjectFile = (document: vscode.TextDocument) =>
  (document.uri.scheme === 'file' || document.uri.scheme === 'untitled') && PROJECT_FILE.test(document.uri.path);

/** Whether VS Code's own JSON support is reporting on this document. */
function schemaIsChecked(document: vscode.TextDocument): boolean {
  const on = vscode.workspace.getConfiguration('json', document).get('validate.enable', true);
  return on && (document.languageId === 'json' || document.languageId === 'jsonc');
}

export class ProjectChecks implements vscode.Disposable {
  /** Warnings, as VS Code's own are for a schema, so the list reads as one. */
  readonly #shown = vscode.languages.createDiagnosticCollection('aiTransformation.project');
  readonly #waiting = new Map<string, NodeJS.Timeout>();
  readonly #subscriptions: vscode.Disposable[];

  constructor() {
    this.#subscriptions = [
      vscode.workspace.onDidOpenTextDocument((document) => this.#read(document)),
      vscode.workspace.onDidChangeTextDocument((e) => this.#readSoon(e.document)),
      vscode.workspace.onDidCloseTextDocument((document) => this.#forget(document)),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('json.validate')) this.#readAll();
      }),
    ];
    this.#readAll();
  }

  /** Check Project File: the one in front, or one chosen from the workspace. Returns how many problems it has, or
   *  undefined when there was none to check, for tests. */
  async run(): Promise<number | undefined> {
    const front = vscode.window.activeTextEditor?.document;
    const document = front && isProjectFile(front) ? front : await this.#choose();
    if (!document) return undefined;
    const { problems, project } = this.#read(document)!;
    if (project) {
      void vscode.window.showInformationMessage(summary(project));
      return 0;
    }
    const count = problems.length === 1 ? '1 problem' : `${problems.length} problems`;
    void vscode.window.showWarningMessage(`${basename(document.uri.path)} has ${count}, listed in the Problems panel.`);
    await vscode.commands.executeCommand(PROBLEMS_VIEW, { preserveFocus: true });
    return problems.length;
  }

  async #choose(): Promise<vscode.TextDocument | undefined> {
    const found = await vscode.workspace.findFiles('**/*.ai-project.json', '**/node_modules/**', 100);
    if (!found.length) {
      void vscode.window.showInformationMessage('There is no project file here. A project file’s name ends in .ai-project.json.');
      return undefined;
    }
    const items = found.map((uri) => ({ label: vscode.workspace.asRelativePath(uri), uri })).sort((a, b) => a.label.localeCompare(b.label));
    const chosen = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { title: 'Check Project File' });
    if (!chosen) return undefined;
    const document = await vscode.workspace.openTextDocument(chosen.uri);
    await vscode.window.showTextDocument(document);
    return document;
  }

  #readAll(): void {
    for (const document of vscode.workspace.textDocuments) this.#read(document);
  }

  #readSoon(document: vscode.TextDocument): void {
    if (!isProjectFile(document)) return;
    const key = document.uri.toString();
    clearTimeout(this.#waiting.get(key));
    this.#waiting.set(key, setTimeout(() => this.#read(document), PAUSE_MS));
  }

  #read(document: vscode.TextDocument): Checked | undefined {
    if (!isProjectFile(document)) return undefined;
    this.#stopWaiting(document);
    const checked = checkProject(document.getText());
    const mine = schemaIsChecked(document) ? checked.problems.filter((p) => !p.inSchema) : checked.problems;
    this.#shown.set(
      document.uri,
      mine.map(({ path, message }) => {
        const span = checked.source?.find(path) ?? { start: 0, end: 1 };
        const range = new vscode.Range(document.positionAt(span.start), document.positionAt(span.end));
        // A whole group would underline every line of it.
        const first = range.isSingleLine ? range : range.with({ end: document.lineAt(range.start).range.end });
        const diagnostic = new vscode.Diagnostic(first, message, vscode.DiagnosticSeverity.Warning);
        diagnostic.source = 'AI Transformation';
        return diagnostic;
      }),
    );
    return checked;
  }

  #stopWaiting(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    clearTimeout(this.#waiting.get(key));
    this.#waiting.delete(key);
  }

  #forget(document: vscode.TextDocument): void {
    this.#stopWaiting(document);
    this.#shown.delete(document.uri);
  }

  dispose(): void {
    for (const timer of this.#waiting.values()) clearTimeout(timer);
    for (const s of this.#subscriptions) s.dispose();
    this.#shown.dispose();
  }
}
