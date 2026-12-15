import { createRoot } from 'react-dom/client';
import { Home } from './Home.tsx';
import './home.css';

const vscode = acquireVsCodeApi();
const root = document.getElementById('root');
if (root) createRoot(root).render(<Home post={(message) => vscode.postMessage(message)} />);
