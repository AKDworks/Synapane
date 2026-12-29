/*
 * Общая логика хранилища: ей пользуются и заглушка (mock.ts), и настоящий сервер (server/).
 * Здесь только импорты типов — так файл можно запускать прямо в Node.
 */
import type { ChatSummary, Project, ProjectSummary, SearchResult, StoredChat } from './types.ts';

export function chatSummary({ id, title, updatedAt, space, projectId, folder, memoryOff, contextScale, pinned, kind }: StoredChat): ChatSummary {
  return { id, title, updatedAt, ...(space ? { space } : {}), projectId, ...(folder ? { folder } : {}), ...(memoryOff ? { memoryOff } : {}), ...(contextScale ? { contextScale } : {}), ...(pinned ? { pinned } : {}), ...(kind ? { kind } : {}) };
}

export function listChatSummaries(chats: Iterable<StoredChat>): ChatSummary[] {
  return [...chats].map(chatSummary).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Поиск по названиям и тексту сообщений; с кусочком текста вокруг совпадения. */
export function searchChats(chats: Iterable<StoredChat>, query: string): SearchResult[] {
  const q = query.trim().toLowerCase();
  if (!q) return listChatSummaries(chats);
  const out: SearchResult[] = [];
  for (const c of chats) {
    if (c.title.toLowerCase().includes(q)) {
      out.push(chatSummary(c));
      continue;
    }
    for (const m of c.messages) {
      const i = m.content.toLowerCase().indexOf(q);
      if (i === -1) continue;
      const start = Math.max(0, i - 40);
      const snippet = (start > 0 ? '…' : '') + m.content.slice(start, i + q.length + 60).replace(/\s+/g, ' ').trim() + '…';
      out.push({ ...chatSummary(c), snippet });
      break;
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function listProjectSummaries(projects: Iterable<Project>, chats: Iterable<StoredChat>): ProjectSummary[] {
  const all = [...chats];
  return [...projects]
    .map(({ id, name, description, folder, spaces, updatedAt }) => {
      const own = all.filter((c) => c.projectId === id);
      // Проект «обновлён», когда в нём кто-то писал
      const last = Math.max(updatedAt, ...own.map((c) => c.updatedAt));
      return { id, name, description, ...(folder ? { folder } : {}), ...(spaces ? { spaces } : {}), chatCount: own.length, updatedAt: last };
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Квантование из имени файла модели: «…-UD-Q4_K_M-00001-of-00002.gguf» → «Q4_K_M». Нет в имени — undefined. */
export function quantOf(file: string): string | undefined {
  const m = /[-_.](?:UD-)?(I?Q\d(?:_[A-Z0-9]+)*|BF16|F16|F32)(?:-\d{5}-of-\d{5})?\.gguf$/i.exec(file);
  return m ? m[1].toUpperCase() : undefined;
}
