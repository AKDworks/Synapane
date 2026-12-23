/*
 * Обновление из окна: проверка, ход установки и перезагрузка страницы, когда новая версия запустилась.
 * Живёт вне настроек: их можно закрыть, обновление продолжится.
 */
import { useSyncExternalStore } from 'react';
import { api, type UpdateInfo, type UpdateState } from './api';

export interface UpdateView {
  phase: 'idle' | 'checking' | 'checked' | UpdateState['state'];
  info?: UpdateInfo;
  step?: UpdateState['step'];
  error?: string;
}

let view: UpdateView = { phase: 'idle' };
const listeners = new Set<() => void>();
function set(v: UpdateView) {
  view = v;
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
export const useUpdate = () => useSyncExternalStore(subscribe, () => view);

const FLAG = 'synapane.updated';
/** Страница только что перезагрузилась после обновления? Отвечает один раз. */
export function justUpdated(): string | null {
  const v = sessionStorage.getItem(FLAG);
  sessionStorage.removeItem(FLAG);
  return v;
}

export async function checkForUpdate(): Promise<UpdateView> {
  set({ phase: 'checking' });
  try {
    set({ phase: 'checked', info: await api.checkUpdate() });
  } catch (e) {
    set({ phase: 'error', error: (e as Error).message });
  }
  return view;
}

export async function installUpdate() {
  const info = view.info;
  if (!info) return;
  const fail = (error: string) => set({ phase: 'error', error });
  set({ phase: 'working', info, step: 'download' });
  try {
    await api.startUpdate();
  } catch (e) {
    return fail((e as Error).message);
  }
  /** Когда начался перезапуск: дальше ответа может не быть, и это нормально. */
  let restart = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 700));
    const s = await api.getUpdate().catch(() => null);
    if (s?.current === info.latest) {
      sessionStorage.setItem(FLAG, info.latest);
      return location.reload();
    }
    if (s?.state === 'error') return fail(s.error ?? 'Не получилось обновить.');
    if (s?.state === 'working') set({ phase: 'working', info, step: s.step });
    else if (s?.state === 'restarting' || !s) {
      restart ||= Date.now();
      set({ phase: 'restarting', info });
    } else if (restart) return fail('Новая версия не запустилась, вернул прежнюю.');
    if (restart && Date.now() - restart > 180_000) return fail('Synapane не отвечает. Запустите его ярлыком.');
  }
}
