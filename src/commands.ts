import type { OwnCommand } from './api';

/* Слеш-команды: «/» в начале сообщения. Встроенные выполняются в интерфейсе, свои подставляют сохранённый текст. */
export interface SlashCommand {
  name: string;
  description: string;
}

/** Стоит последней среди своих команд. */
export const NEW_COMMAND: SlashCommand = { name: 'command', description: 'Создать свою команду' };

/** В меню двумя колонками, поровну слева и справа. */
export const COMMANDS: SlashCommand[] = [
  { name: 'new', description: 'Новый чат' },
  { name: 'search', description: 'Поиск по чатам' },
  { name: 'files', description: 'Прикрепить файлы или фото' },
  { name: 'folder', description: 'Прикрепить папку' },
  { name: 'compact', description: 'Сжать контекст' },
  { name: 'rename', description: 'Переименовать этот чат' },
  { name: 'delete', description: 'Удалить этот чат' },
  { name: 'settings', description: 'Открыть настройки' },
];

/** Имя команды — одно слово: пробелы становятся чёрточками, остальные знаки убираются. */
export const commandName = (s: string) =>
  s
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]/gu, '')
    .slice(0, 24);

/** «/имя остальное» → текст своей команды и «остальное» под ним. */
export function expandCommand(text: string, own: OwnCommand[]): string {
  const m = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text);
  const c = m && own.find((x) => x.name === m[1].toLowerCase());
  return c ? [c.text, m[2]?.trim()].filter(Boolean).join('\n\n') : text;
}
