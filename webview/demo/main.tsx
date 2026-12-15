import { createRoot } from 'react-dom/client';
import { Demo, savedTrail } from './Demo.tsx';
import '../overview/overview.css';
import './demo.css';

const vscode = acquireVsCodeApi();
const root = document.getElementById('root');
// VS Code rebuilds a hidden tab's page when it is shown again; the screen the reader was on is kept in its state.
const saved = vscode.getState();
if (root) {
  createRoot(root).render(
    <Demo
      post={(message) => vscode.postMessage(message)}
      saved={savedTrail(saved && typeof saved === 'object' ? (saved as { trail?: unknown }).trail : undefined)}
      remember={(trail) => vscode.setState({ trail })}
    />,
  );
}
