import { createRoot } from 'react-dom/client';
import { App, savedFolds, savedTrail } from './App.tsx';
import './overview.css';

const vscode = acquireVsCodeApi();
const root = document.getElementById('root');
// VS Code rebuilds a hidden tab's page when it is shown again. Only which screen it was, and which skill categories
// were unfolded, are kept, never what it showed.
const saved = vscode.getState();
let kept = (saved && typeof saved === 'object' ? saved : {}) as { trail?: unknown; folds?: unknown };
if (root) {
  createRoot(root).render(
    <App
      post={(message) => vscode.postMessage(message)}
      saved={savedTrail(kept.trail)}
      remember={(trail) => vscode.setState((kept = { ...kept, trail }))}
      savedFolds={savedFolds(kept.folds)}
      rememberFolds={(folds) => vscode.setState((kept = { ...kept, folds }))}
    />,
  );
}
