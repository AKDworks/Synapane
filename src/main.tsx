import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Шрифты лежат в проекте (node_modules → сборка), из интернета ничего не грузится
import '@fontsource-variable/inter';
import '@fontsource-variable/source-serif-4';
import '@fontsource-variable/onest';
import '@fontsource-variable/literata';
import '@fontsource-variable/jetbrains-mono';
import './theme/theme.css';
import './theme/themes.css';
import './styles.css';
import App from './App';
import { loadFonts } from './fonts';

// Edge сообщает «эту страницу можно установить как приложение» один раз и рано — запоминаем,
// чтобы кнопка «Установить» на экране установки могла открыть его окно установки.
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  (window as unknown as { __installPrompt?: Event }).__installPrompt = e;
  window.dispatchEvent(new Event('synapane-installable'));
});

// Сначала шрифты интерфейса, потом окно: иначе первый кадр рисуется запасным шрифтом и текст прыгает.
// Шрифты лежат на диске, это доли секунды; на всякий случай ждём не дольше секунды.
Promise.race([loadFonts(), new Promise((r) => setTimeout(r, 1000))])
  .catch(() => {})
  .then(() =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  );
