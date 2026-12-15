/* Слеш-команды: набери «/» в начале сообщения. Выполняются в интерфейсе, модели не отправляются. */
export interface SlashCommand {
  name: string;
  description: string;
}

export const COMMANDS: SlashCommand[] = [
  { name: 'new', description: 'Новый чат' },
  { name: 'search', description: 'Поиск по чатам' },
  { name: 'files', description: 'Прикрепить файлы или фото' },
  { name: 'folder', description: 'Прикрепить папку' },
  { name: 'compact', description: 'Сжать контекст: пересказать разговор, чтобы освободить память' },
  { name: 'rename', description: 'Переименовать этот чат' },
  { name: 'delete', description: 'Удалить этот чат' },
  { name: 'settings', description: 'Открыть настройки' },
];
