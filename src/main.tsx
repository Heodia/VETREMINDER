import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { isNativeCapacitor } from './lib/api.ts';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);

if (typeof window !== 'undefined' && 'serviceWorker' in navigator && !isNativeCapacitor()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Bỏ qua lặng lẽ nếu môi trường nhúng/iframe chặn Service Worker
    });
  });
}
