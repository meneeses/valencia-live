import '@fontsource/oldenburg/latin-400.css';
import '@fontsource/oldenburg/latin-ext-400.css';
import '@fontsource/alegreya-sans/latin-400.css';
import '@fontsource/alegreya-sans/latin-700.css';
import './ui/styles.css';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App.tsx';

createRoot(document.getElementById('root')!).render(<App />);

// A page that was open during a deploy asks for parts that are gone. The new page has the new ones.
addEventListener('vite:preloadError', () => {
  const last = Number(sessionStorage.getItem('valencia-live:reloaded'));
  if (!navigator.onLine || Date.now() - last < 60_000) return;
  sessionStorage.setItem('valencia-live:reloaded', String(Date.now()));
  location.reload();
});

// Only in the built app: while one works on it, old files would get in the way.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {}));
}
