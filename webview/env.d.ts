// What a VS Code webview provides, and the stylesheets esbuild bundles.

declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
  /** What the webview saved with setState, kept while its tab is hidden; undefined at first. */
  getState(): unknown;
  setState(state: unknown): void;
};

declare module '*.css';
