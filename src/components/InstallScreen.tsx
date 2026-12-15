import { useEffect, useState } from 'react';
import * as I from '../icons';
import { api } from '../api';
import { Logo } from './Logo';

/** Событие Edge «можно установить» (в стандартных типах его нет). */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
const savedPrompt = () => (window as unknown as { __installPrompt?: InstallPromptEvent }).__installPrompt;

/**
 * Экран первого запуска: Synapane открыт обычной вкладкой Edge и предлагает установить себя
 * как приложение. Пропустить нельзя — во вкладке он выглядит как сайт, а не программа.
 */
export function InstallScreen({ installed: initiallyInstalled }: { installed: boolean }) {
  const [canPrompt, setCanPrompt] = useState(() => !!savedPrompt());
  const [state, setState] = useState<'idle' | 'manual' | 'done' | 'browser'>(initiallyInstalled ? 'done' : 'idle');
  const [error, setError] = useState('');

  useEffect(() => {
    const onReady = () => setCanPrompt(true);
    const onInstalled = () => setState('done');
    window.addEventListener('synapane-installable', onReady);
    window.addEventListener('appinstalled', onInstalled);
    // Помощник тоже замечает установку — на случай, если событие Edge не пришло
    const poll = window.setInterval(async () => {
      try {
        if ((await api.getAppInfo()).installed) setState('done');
      } catch {
        /* помощник занят — спросим позже */
      }
    }, 2000);
    return () => {
      window.removeEventListener('synapane-installable', onReady);
      window.removeEventListener('appinstalled', onInstalled);
      window.clearInterval(poll);
    };
  }, []);

  // Установили. Обычно Edge переносит эту самую вкладку в окно приложения — тогда просто
  // перезагружаемся в обычный Synapane (закрывать нельзя: закроется уже само приложение).
  // Если вкладка осталась в браузере, а приложение открылось отдельно — закрываем вкладку.
  useEffect(() => {
    if (state !== 'done' || initiallyInstalled) return;
    const t = window.setTimeout(() => {
      if (window.matchMedia('(display-mode: standalone)').matches) window.location.reload();
      else window.close();
    }, 1200);
    return () => window.clearTimeout(t);
  }, [state, initiallyInstalled]);

  // Вкладку перенесли в окно приложения раньше, чем мы узнали об установке, — сразу в Synapane
  useEffect(() => {
    const mq = window.matchMedia('(display-mode: standalone)');
    const onChange = () => mq.matches && window.location.reload();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  /** Без установки: Synapane открывается вкладкой обычного браузера (127.0.0.1) и дальше так же. */
  const useBrowser = async () => {
    setError('');
    try {
      await api.openInBrowser();
      setState('browser');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const install = async () => {
    const p = savedPrompt();
    if (!p) {
      setState('manual');
      return;
    }
    await p.prompt();
    const { outcome } = await p.userChoice;
    if (outcome === 'accepted') setState('done');
  };

  return (
    <div className="install-screen">
      <div className="install-card">
        <Logo size={64} tile />
        {state === 'browser' ? (
          <>
            <h1>Открыл в браузере</h1>
            <p className="install-lead">
              Synapane открылся вкладкой в вашем обычном браузере. Эту вкладку можно закрыть — ярлык Synapane дальше
              тоже будет открывать браузер. Вернуть отдельное окно можно в Настройках → Общие.
            </p>
          </>
        ) : state === 'done' ? (
          <>
            <h1>{initiallyInstalled ? 'Synapane уже установлен' : 'Готово!'}</h1>
            <p className="install-lead">
              {initiallyInstalled
                ? 'Откройте его ярлыком Synapane на рабочем столе или кнопкой «Открыть в приложении» в адресной строке. Эту вкладку можно закрыть.'
                : 'Synapane открылся в своём окне. Эту вкладку можно закрыть, дальше он будет сразу запускаться как приложение.'}
            </p>
          </>
        ) : (
          <>
            <h1>Установите Synapane как приложение</h1>
            <p className="install-lead">Один клик, и Synapane работает как настоящая программа, а не вкладка браузера.</p>
            <ul className="install-points">
              <li>
                <I.AppWindow size={18} />
                <span>
                  <b>Своё окно</b> без адресной строки, вкладок и кнопок браузера. Только чат.
                </span>
              </li>
              <li>
                <I.CursorClick size={18} />
                <span>
                  <b>Запуск одним ярлыком:</b> модель загружается, и сразу открывается окно.
                </span>
              </li>
              <li>
                <I.PushPin size={18} />
                <span>
                  <b>Свой значок и имя</b> в панели задач — Synapane не теряется среди вкладок.
                </span>
              </li>
            </ul>
            <button className="btn primary install-btn" onClick={install}>
              Установить
            </button>
            <button className="install-alt" onClick={useBrowser}>
              Работать в обычном браузере
            </button>
            {error && <p className="install-manual">{error}</p>}
            {state === 'manual' || !canPrompt ? (
              <p className="install-manual">
                {state === 'manual' ? 'Окно установки не открылось само. ' : ''}
                Можно и вручную: в адресной строке справа нажмите значок <span className="install-kbd">⊞</span>{' '}
                «Приложение доступно» → «Установить». Или меню «…» → «Приложения» → «Установить Synapane».
              </p>
            ) : (
              <p className="install-note">Ничего не скачивается: Synapane уже на вашем компьютере.</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
