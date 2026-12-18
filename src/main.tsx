import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Шрифты лежат в проекте (node_modules → сборка), из интернета ничего не грузится
import '@fontsource-variable/inter';
import '@fontsource-variable/source-serif-4';
import '@fontsource-variable/jetbrains-mono';
import './theme/theme.css';
import './styles.css';
import App from './App';

// Edge сообщает «эту страницу можно установить как приложение» один раз и рано — запоминаем,
// чтобы кнопка «Установить» на экране установки могла открыть его окно установки.
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  (window as unknown as { __installPrompt?: Event }).__installPrompt = e;
  window.dispatchEvent(new Event('synapane-installable'));
});

// Сначала шрифты интерфейса, потом окно: иначе первый кадр рисуется запасным шрифтом и текст прыгает.
// Шрифты лежат на диске, это доли секунды; на всякий случай ждём не дольше секунды.
const fonts = ['400 1em "Inter Variable"', '600 1em "Inter Variable"', '400 1em "Source Serif 4 Variable"'].map((f) => document.fonts.load(f));
Promise.race([Promise.all(fonts), new Promise((r) => setTimeout(r, 1000))])
  .catch(() => {})
  .then(() =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  );
