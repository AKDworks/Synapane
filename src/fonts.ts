import { DEFAULT_SETTINGS, fontCss, type FontId } from './api/types';

/** Переменная темы и где помнить выбор до следующего запуска. */
const SLOTS = { ui: ['--font-ui', 'synapane.font-ui'], answer: ['--font-answer', 'synapane.font-answer'] } as const;

/**
 * Доля высоты над и под линией букв. Строка у всех одной высоты, как у Inter, а буквы посередине:
 * иначе от шрифта менялась бы высота строк, а в кнопках текст стоял бы не по центру. Segoe UI поправлен в theme.css.
 */
const LINES: Record<string, [string, string]> = { Onest: ['96%', '25%'], Literata: ['95.5%', '25.5%'] };

export function setFont(slot: keyof typeof SLOTS, id: FontId) {
  const [name, key] = SLOTS[slot];
  document.documentElement.style.setProperty(name, fontCss(id));
  localStorage.setItem(key, id);
}

/** До первого кадра: поставить выбранные шрифты и дождаться их, иначе текст прыгает. */
export function loadFonts() {
  for (const face of document.fonts) {
    const line = Object.entries(LINES).find(([name]) => face.family.includes(name))?.[1];
    if (line) [face.ascentOverride, face.descentOverride] = line;
  }
  const saved = (slot: keyof typeof SLOTS) => localStorage.getItem(SLOTS[slot][1]) as FontId | null;
  const ui = saved('ui') ?? DEFAULT_SETTINGS.ui.uiFont;
  const answer = saved('answer') ?? DEFAULT_SETTINGS.ui.chatFont;
  setFont('ui', ui);
  setFont('answer', answer);
  return Promise.all([`400 1em ${fontCss(ui)}`, `600 1em ${fontCss(ui)}`, `400 1em ${fontCss(answer)}`, `400 1em ${fontCss('serif')}`].map((f) => document.fonts.load(f, 'Aя')));
}
