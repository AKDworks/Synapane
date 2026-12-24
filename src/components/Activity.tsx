/*
 * Кнопки справа в шапке чата: «Результаты» — что получилось в этом чате, и «Боковая панель».
 * Результат по нажатию открывается в правой панели (артефакт, документ, сайт) или показывается в папке.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import * as I from '../icons';
import { Presence, useDismiss } from './Overlays';

export interface ChatResult {
  id: string;
  kind: 'artifact' | 'doc' | 'site' | 'file';
  title: string;
  /** Короткая подпись справа: «Презентация», «Сайт», «v3». */
  meta?: string;
  icon: ReactNode;
  open: () => void;
}

const PREVIEW = 6;

export function ChatActions({
  results,
  folder,
  onRevealFolder,
  panelOpen,
  onTogglePanel,
}: {
  results: ChatResult[];
  /** Папка проекта (если есть) — «открыть в Проводнике». */
  folder: { name: string; path: string } | null;
  onRevealFolder: () => void;
  panelOpen: boolean;
  onTogglePanel: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  useEffect(() => setAll(false), [open]);

  const shown = all ? results : results.slice(0, PREVIEW);
  return (
    <div className="chat-actions" ref={ref}>
      <button className={'icon-btn small' + (open ? ' on' : '')} aria-label="Результаты" data-tip="" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <I.ListFiles size={17} />
      </button>
      <button className={'icon-btn small' + (panelOpen ? ' on' : '')} aria-label={panelOpen ? 'Скрыть боковую панель' : 'Показать боковую панель'} data-tip="" onClick={onTogglePanel}>
        <I.PanelRight size={17} />
      </button>
      <Presence when={open}>{() => (
        <div className="menu activity-menu">
          {folder && (
            <>
              <div className="menu-label">Папка</div>
              <button
                onClick={() => {
                  setOpen(false);
                  onRevealFolder();
                }}
              >
                <I.WorkFolder size={15} />
                <span className="activity-name">{folder.name}</span>
                <span className="activity-meta">в Проводнике</span>
              </button>
              <div className="menu-sep" />
            </>
          )}
          <div className="menu-label">Результаты</div>
          {results.length === 0 && <div className="activity-empty">Пока ничего нет</div>}
          {shown.map((r) => (
            <button
              key={r.id}
              onClick={() => {
                setOpen(false);
                r.open();
              }}
            >
              {r.icon}
              <span className="activity-name">{r.title}</span>
              {r.meta && <span className="activity-meta">{r.meta}</span>}
            </button>
          ))}
          {results.length > PREVIEW && (
            <button className="activity-more" onClick={() => setAll((a) => !a)}>
              {all ? 'Свернуть' : 'Показать ещё'}
            </button>
          )}
        </div>
      )}</Presence>
    </div>
  );
}
