import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { isNativeCapacitor } from './lib/api.ts';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);

if (typeof window !== 'undefined' && 'serviceWorker' in navigator && !isNativeCapacitor()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(() => {
      // Bỏ qua lặng lẽ nếu môi trường nhúng/iframe chặn Service Worker
    });
  });
}
