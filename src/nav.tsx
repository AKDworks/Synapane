import type { ReactNode } from 'react';
import type { NavId, Space } from './api';
import * as I from './icons';

/* Пункты левого меню. Порядок здесь — обычный; свой порядок и скрытые пункты лежат в настройках. */
export interface NavEntry {
  id: NavId;
  label: string;
  icon: ReactNode;
  /** Есть только в этом режиме. */
  space?: Space;
}

const NAV: NavEntry[] = [
  { id: 'new', label: 'Новый чат', icon: <I.Plus size={18} /> },
  { id: 'search', label: 'Поиск', icon: <I.Search size={18} /> },
  { id: 'artifacts', label: 'Артефакты', icon: <I.Artifacts size={18} /> },
  { id: 'images', label: 'Изображения', icon: <I.ImageAdd size={18} />, space: 'local' },
  { id: 'models', label: 'Модели', icon: <I.ModelFile size={18} /> },
  { id: 'spending', label: 'Расходы', icon: <I.Spending size={18} />, space: 'api' },
];

/** Пункты этого режима в порядке пользователя. Новый пункт, которого в сохранённом порядке ещё нет, встаёт на своё обычное место. */
export function navInOrder(order: NavId[], space: Space): NavEntry[] {
  const all = NAV.filter((n) => !n.space || n.space === space);
  const list = order.map((id) => all.find((n) => n.id === id)).filter((n, i, a): n is NavEntry => !!n && a.indexOf(n) === i);
  all.forEach((n, i) => {
    if (list.includes(n)) return;
    const prev = all.slice(0, i).reverse().find((x) => list.includes(x));
    list.splice(prev ? list.indexOf(prev) + 1 : 0, 0, n);
  });
  return list;
}

/** «Новый чат» скрыть нельзя: без него меню теряет смысл. */
export const canHide = (id: NavId) => id !== 'new';
