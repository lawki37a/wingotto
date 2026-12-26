import { createRoot } from 'react-dom/client';
import { Root } from './Root.tsx';
import './index.css';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Service worker registration may be restricted in sandboxed iframes
    });
  });
}

createRoot(document.getElementById('root')!).render(<Root />);
