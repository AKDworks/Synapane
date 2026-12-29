import { useEffect, useState } from 'react';
import * as I from '../icons';
import { currentTask, type Task } from '../tasks';
import { Collapse } from './ToolRuns';

/**
 * Список задач агента: обычный список в тексте ответа, один на ответ, отметки меняются по ходу работы.
 * Всё сделано — последняя галочка видна секунду, и список сворачивается. В старых ответах сделанного списка нет.
 */
export function TaskList({ tasks, live }: { tasks: Task[]; live: boolean }) {
  // Пока ответ идёт, одна задача всегда в работе; остановлен — крутиться нечему
  const now = live ? currentTask(tasks) : -1;
  const done = tasks.every((t) => t.status === 'done');
  const [seen, setSeen] = useState(!done);
  const [open, setOpen] = useState(!done);
  // Модель добавила задачи после того, как всё закончила
  if (!done && !open) {
    setSeen(true);
    setOpen(true);
  }
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setOpen(false), 1000);
    return () => clearTimeout(t);
  }, [done]);
  // Свернулся — убираем совсем, чтобы скрытый текст не попадал в выделение и поиск по странице
  useEffect(() => {
    if (open) return;
    const t = setTimeout(() => setSeen(false), 400);
    return () => clearTimeout(t);
  }, [open]);
  if (!seen) return null;
  return (
    <Collapse open={open}>
      <ul className="tasks">
        {tasks.map((t, i) => {
          const doing = i === now;
          return (
            <li key={i} className={t.status === 'done' ? 'done' : doing ? 'doing' : 'todo'}>
              <span className="tasks-mark">{t.status === 'done' ? <I.Check size={18} /> : doing ? <span className="spinner" /> : <I.Todo size={18} />}</span>
              <span className="tasks-text">{t.text}</span>
            </li>
          );
        })}
      </ul>
    </Collapse>
  );
}
