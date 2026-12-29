/*
 * Подсказка при наведении — только для кнопок, на которых один значок и непонятно, что он значит.
 * Кнопке ставим data-tip="" (текст возьмётся из aria-label) или data-tip="свой текст".
 * Значок «i» с пояснением (InfoTip) показывает подсказку сразу, в несколько строк, и по нажатию тоже: на сенсорном экране наведения нет.
 * Кнопкам с подписью и общепонятным значкам (крестик, отправить, стоп) подсказка не нужна.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Подсказка ждёт, пока мышь остановится; переход на соседнюю кнопку — уже без ожидания. */
const DELAY_MS = 400;
const WARM_MS = 300;
const INFO_MS = 80;
/** В свёрнутой боковой панели подписи пунктов спрятаны — там подсказка нужна каждому. */
const TARGET = '[data-tip], .sidebar.collapsed .nav-item';
const GAP = 7;
/** Над кнопкой — почти вплотную: у значков и так есть поля. */
const GAP_ABOVE = 2;
const EDGE = 8;

/** «i» рядом с названием: подробности, которым не место в строке. */
export function InfoTip({ about, text }: { about: string; text: string }) {
  // Чуть выше заглавной буквы, поровну сверху и снизу, и по целым пикселям: значок из набора на обычном экране (100 %) выходил размытым
  return (
    <button type="button" className="info-tip" aria-label={`${about}. ${text}`} data-tip={text}>
      <svg width={13} height={13} viewBox="0 0 13 13" aria-hidden="true">
        <circle cx="6.5" cy="6.5" r="5.9" fill="none" stroke="currentColor" strokeWidth="1.2" />
        <g fill="currentColor" shapeRendering="crispEdges">
          <rect x="6" y="3" width="1" height="1" />
          <rect x="6" y="6" width="1" height="4" />
        </g>
      </svg>
    </button>
  );
}

export function Tooltips() {
  const [tip, setTip] = useState<{ el: HTMLElement; text: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let over: HTMLElement | null = null;
    let timer: number | undefined;
    let shown = false;
    let hiddenAt = -Infinity;
    const hide = () => {
      window.clearTimeout(timer);
      if (shown) hiddenAt = performance.now();
      shown = false;
      setTip(null);
    };
    const show = (el: HTMLElement) => {
      // Меню или окно этой кнопки уже открыто — подсказка его только закроет
      const text = el.dataset.tip || el.getAttribute('aria-label') || el.querySelector('.nav-label')?.textContent;
      if (!text || !el.isConnected || el.getAttribute('aria-expanded') === 'true' || el.classList.contains('pressed') || el.parentElement?.querySelector(':scope > .menu')) return;
      shown = true;
      setTip({ el, text });
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const el = (e.target as Element | null)?.closest?.<HTMLElement>(TARGET) ?? null;
      if (el === over) return;
      hide();
      over = el;
      if (!el) return;
      if (performance.now() - hiddenAt < WARM_MS) show(el);
      else timer = window.setTimeout(() => show(el), el.classList.contains('info-tip') ? INFO_MS : DELAY_MS);
    };
    const leave = () => {
      over = null;
      hide();
    };
    const infoOf = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>('.info-tip') ?? null;
    const down = (e: Event) => {
      const el = infoOf(e);
      if (el && shown && el === over) return;
      hide();
      over = el;
      if (el) show(el);
    };
    const focus = (e: Event) => {
      const el = infoOf(e);
      if (el?.matches(':focus-visible')) show(el);
    };
    // Нажали, прокрутили, начали печатать — подсказка больше не нужна, пока мышь не вернётся на кнопку
    document.addEventListener('pointerover', move);
    document.documentElement.addEventListener('pointerleave', leave);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', hide);
    document.addEventListener('keydown', hide, true);
    document.addEventListener('scroll', hide, true);
    window.addEventListener('blur', leave);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerover', move);
      document.documentElement.removeEventListener('pointerleave', leave);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('keydown', hide, true);
      document.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', leave);
    };
  }, []);

  // Над кнопкой по центру; не помещается — под ней. У свёрнутой боковой панели — справа от значка
  useLayoutEffect(() => {
    const b = box.current;
    if (!b || !tip) return;
    const r = tip.el.getBoundingClientRect();
    const w = b.offsetWidth;
    const h = b.offsetHeight;
    let x = r.left + r.width / 2 - w / 2;
    let y = r.top - h - GAP_ABOVE;
    if (tip.el.closest('.sidebar.collapsed')) {
      x = r.right + GAP;
      y = r.top + r.height / 2 - h / 2;
    } else if (y < EDGE) y = r.bottom + GAP;
    b.style.left = `${Math.round(Math.max(EDGE, Math.min(x, window.innerWidth - w - EDGE)))}px`;
    b.style.top = `${Math.round(y)}px`;
  }, [tip]);

  return tip ? (
    // Для чтения с экрана у кнопки уже есть aria-label
    <div ref={box} className={'tooltip' + (tip.el.classList.contains('info-tip') ? ' wide' : '')} aria-hidden="true">
      {tip.text}
    </div>
  ) : null;
}
