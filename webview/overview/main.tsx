import { createRoot } from 'react-dom/client';
import { App, savedTrail } from './App.tsx';
import './overview.css';

const vscode = acquireVsCodeApi();
const root = document.getElementById('root');
// VS Code rebuilds a hidden tab's page when it is shown again. Only which screen it was is kept, never what it showed.
const saved = vscode.getState();
if (root) {
  createRoot(root).render(
    <App
      post={(message) => vscode.postMessage(message)}
      saved={savedTrail(saved && typeof saved === 'object' ? (saved as { trail?: unknown }).trail : undefined)}
      remember={(trail) => vscode.setState({ trail })}
    />,
  );
}
