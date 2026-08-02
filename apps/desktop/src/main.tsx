import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import './styles/global.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('The editor shell is missing its root element.');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
