import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Всё слушает только 127.0.0.1 — снаружи ПК интерфейс недоступен.
// /api и /preview уходят помощнику Synapane (нужно только для npm run dev:real).
// Помощник принимает запросы на запись только со своего адреса — подставляем его.
const HELPER = 'http://127.0.0.1:3210';
const toHelper = {
  target: HELPER,
  configure: (p: { on: (e: 'proxyReq', fn: (r: { setHeader: (k: string, v: string) => void }) => void) => void }) =>
    p.on('proxyReq', (r) => r.setHeader('origin', HELPER)),
};
const proxy = { '/api': toHelper, '/preview': toHelper };

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy,
    // data/ — чаты и профиль Edge: Windows держит его файлы занятыми, следить за ними не нужно
    watch: { ignored: ['**/data/**'] },
  },
  preview: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
});
