import { createRoot } from 'react-dom/client';
import { Demo } from './Demo.tsx';
import '../overview/overview.css';
import './demo.css';

const vscode = acquireVsCodeApi();
const root = document.getElementById('root');
if (root) createRoot(root).render(<Demo post={(message) => vscode.postMessage(message)} />);
