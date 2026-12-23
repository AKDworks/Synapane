/**
 * Уведомления Windows: ответ или картинка готовы, агент ждёт разрешения.
 * Показываем, только когда окно Synapane не на виду. Работает через сам браузер, без интернета.
 */
let enabled = true;
let asked = false;

export const setNotify = (on: boolean) => void (enabled = on);

export const notifyBlocked = () => !('Notification' in window) || Notification.permission === 'denied';

/** Разрешение браузера: спрашиваем один раз за запуск, вместе с первым сообщением. */
export function askNotify() {
  if (!enabled || asked || notifyBlocked() || Notification.permission === 'granted') return;
  asked = true;
  void Notification.requestPermission();
}

/** tag — у двух уведомлений об одном и том же остаётся одно. */
export function notify(title: string, body: string, tag: string) {
  if (!enabled || document.hasFocus() || notifyBlocked() || Notification.permission !== 'granted') return;
  const n = new Notification(title, { body, tag, icon: '/icon-192.png' });
  n.onclick = () => {
    window.focus();
    n.close();
  };
}
