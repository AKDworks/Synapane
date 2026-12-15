/*
 * Единственная точка подключения «бэкенда».
 *  npm run dev       — заглушка: правим интерфейс без модели (дёшево и быстро)
 *  npm run dev:real  — тот же интерфейс, но с настоящей моделью (нужен запущенный помощник: npm run server)
 *  ярлык Synapane    — собранный интерфейс + помощник + модель
 */
import { mockApi } from './mock';
import { realApi } from './real';

export const api = import.meta.env.VITE_API === 'real' ? realApi : mockApi;
export const usingMock = api === mockApi;
export * from './types';
export { readChunks } from './sse';
