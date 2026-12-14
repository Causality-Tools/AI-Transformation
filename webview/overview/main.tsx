import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './overview.css';

const vscode = acquireVsCodeApi();
const root = document.getElementById('root');
if (root) createRoot(root).render(<App post={(message) => vscode.postMessage(message)} />);
