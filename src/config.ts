/* Постоянные параметры, которые знает интерфейс. */
export const SIDEBAR_MIN = 220;
export const SIDEBAR_MAX = 480;
/** Правая панель: не уже PANEL_MIN; чату рядом с ней остаётся не меньше CHAT_MIN. */
export const PANEL_MIN = 340;
export const CHAT_MIN = 480;
/** Протянули панель дальше упора ещё на столько — она «примагничивается» на всю ширину, чат прячется. */
export const PANEL_SNAP = 120;

/**
 * Вариант логотипа «Нейросеть»:
 *  'rings'    — кольца в середине (основной);
 *  'original' — исходный, все узлы сплошные (запасной);
 *  'mesh'     — с бледными перекрёстными связями (запасной).
 * Иконку вкладки (public/logo.svg) после смены пересобери командой: npm run logo
 */
export const LOGO_MARK: 'rings' | 'original' | 'mesh' = 'rings';

