/*
 * Единственная точка подключения «бэкенда».
 *  npm run dev       — заглушка: правим интерфейс без модели (дёшево и быстро)
 *  npm run dev:real  — тот же интерфейс, но с настоящей моделью (нужен запущенный помощник: npm run server)
 *  ярлык Synapane    — собранный интерфейс + помощник + модель
 */
import { realApi } from './real';
import type { SynapaneApi } from './types';

export const usingMock = import.meta.env.DEV && import.meta.env.MODE !== 'real';
/** Заглушка подгружается только при разработке: в собранный Synapane она не попадает. */
export const api: SynapaneApi = usingMock ? (await import('./mock')).mockApi : realApi;
export * from './types';
export { readChunks } from './sse';
