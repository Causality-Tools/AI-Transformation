// What a VS Code webview provides, and the stylesheets esbuild bundles.

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

declare module '*.css';
