import { useLayoutEffect, type RefObject } from 'react';

/**
 * Длинные названия в левой панели плавно гаснут у края вместо «…».
 * Отмечаем те, что не помещаются: long — всегда, tight — только когда справа видна кнопка строки.
 */
export function useFadedTitles(box: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const range = document.createRange();
    const measure = () => {
      const titles = [...el.querySelectorAll<HTMLElement>('.chat-item-title, .project-head-name')];
      // Сначала все замеры, потом все отметки: так браузер считает раскладку один раз
      const fit = titles.map((t) => {
        range.selectNodeContents(t);
        const free = t.getBoundingClientRect().right - range.getBoundingClientRect().right;
        if (t.className === 'project-head-name') return free < -0.5 ? 'long' : '';
        return free < 7.5 ? 'long' : free < 33.5 ? 'tight' : '';
      });
      titles.forEach((t, i) => t.dataset.fit !== fit[i] && (t.dataset.fit = fit[i]));
    };
    measure();
    void document.fonts.ready.then(measure);
    const size = new ResizeObserver(measure);
    size.observe(el);
    const text = new MutationObserver(measure);
    text.observe(el, { childList: true, characterData: true, subtree: true });
    return () => {
      size.disconnect();
      text.disconnect();
    };
  }, [box]);
}
