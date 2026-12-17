import { useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import * as I from '../icons';
import type { ChatSummary, ProjectSummary } from '../api';
import { SIDEBAR_MAX, SIDEBAR_MIN } from '../config';
import { Logo } from './Logo';
import { Presence, useDismiss } from './Overlays';

export type View = 'chat' | 'artifacts' | 'models';

interface Props {
  chats: ChatSummary[];
  /** Проекты (рабочие папки) — сверху, каждый со своими чатами. */
  projects: ProjectSummary[];
  /** «+» у проекта: новый чат в нём. */
  onNewInProject: (projectId: string) => void;
  onRenameProject: (projectId: string, name: string) => void;
  /** Удалить проект (App спросит подтверждение). */
  onDeleteProject: (projectId: string, name: string) => void;
  /** «+» у раздела «Проекты»: проект из существующей папки или из новой. */
  onNewProjectFromFolder: () => void;
  onNewProjectBlank: () => void;
  currentId: string | null;
  view: View;
  collapsed: boolean;
  width: number;
  onToggle: () => void;
  onResize: (width: number, done: boolean) => void;
  onNew: () => void;
  onSearch: () => void;
  onNavigate: (v: View) => void;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onPin: (id: string) => void;
  /** «Скачать»: чат файлом. */
  onDownload: (id: string) => void;
  /** «Придумать название»: модель называет чат по его началу. */
  onAutoTitle: (id: string) => void;
  onDelete: (id: string) => void;
  onSettings: () => void;
}

function NavItem({
  icon,
  label,
  active,
  badge,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <button className={'nav-item' + (active ? ' active' : '')} onClick={onClick}>
      <span className="nav-icon">{icon}</span>
      <span className="nav-label">{label}</span>
      {badge && <span className="nav-badge">{badge}</span>}
    </button>
  );
}

function ChatItem({
  chat,
  active,
  onOpen,
  onRename,
  onPin,
  onDownload,
  onAutoTitle,
  onDelete,
}: {
  chat: ChatSummary;
  active: boolean;
  onOpen: () => void;
  onRename: (t: string) => void;
  onPin: () => void;
  onDownload: () => void;
  onAutoTitle: () => void;
  onDelete: () => void;
}) {
  const [menu, setMenu] = useState(false);
  /** Где показать меню: оно поверх всего окна, иначе сворачиваемый список проекта обрезает его по краям. */
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(chat.title);
  const ref = useRef<HTMLDivElement>(null);

  useDismiss(menu, () => setMenu(false), ref);

  const commit = () => {
    const t = value.trim();
    if (t && t !== chat.title) onRename(t);
    else setValue(chat.title);
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="chat-item editing">
        <input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') {
              setValue(chat.title);
              setEditing(false);
            }
          }}
        />
      </div>
    );
  }

  return (
    <div ref={ref} className={'chat-item' + (active ? ' active' : '') + (menu ? ' menu-open' : '')}>
      <button className="chat-item-title" onClick={onOpen} onDoubleClick={() => setEditing(true)}>
        {chat.title}
      </button>
      <button
        className="chat-item-more"
        aria-label="Ещё"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenuPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
          setMenu((m) => !m);
        }}
      >
        <I.More size={20} />
      </button>
      <Presence when={menu}>{() => (
        <div className="menu chat-item-menu" style={menuPos ? { position: 'fixed', top: menuPos.top, right: menuPos.right } : undefined}>
          <button
            onClick={() => {
              setMenu(false);
              setValue(chat.title);
              setEditing(true);
            }}
          >
            <I.Rename size={14} /> Переименовать
          </button>
          <button
            onClick={() => {
              setMenu(false);
              onAutoTitle();
            }}
          >
            <I.Thinking size={14} /> Придумать название
          </button>
          <button
            onClick={() => {
              setMenu(false);
              onPin();
            }}
          >
            <I.PushPin size={14} /> {chat.pinned ? 'Открепить' : 'Закрепить'}
          </button>
          <button
            onClick={() => {
              setMenu(false);
              onDownload();
            }}
          >
            <I.Download size={14} /> Скачать
          </button>
          <button
            className="danger"
            onClick={() => {
              setMenu(false);
              onDelete();
            }}
          >
            <I.Delete size={14} /> Удалить
          </button>
        </div>
      )}</Presence>
    </div>
  );
}

const PROJECT_PREVIEW = 5;
const COLLAPSED_KEY = 'synapane.collapsedProjects';
const SECTION_KEY = 'synapane.projectsSectionCollapsed';

/** Проект в боковой панели: заголовок (свернуть/развернуть, «+», «…») и его последние чаты. */
function ProjectGroup({
  project,
  chats,
  collapsed,
  onToggle,
  item,
  onNew,
  onRename,
  onDelete,
}: {
  project: ProjectSummary;
  chats: ChatSummary[];
  collapsed: boolean;
  onToggle: () => void;
  item: (c: ChatSummary) => ReactNode;
  onNew: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
}) {
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<{ top: number; right: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(project.name);
  const menuRef = useRef<HTMLDivElement>(null);
  useDismiss(!!menu, () => setMenu(null), menuRef);
  const commit = () => {
    const t = value.trim();
    if (t && t !== project.name) onRename(t);
    else setValue(project.name);
    setEditing(false);
  };
  const shown = all ? chats : chats.slice(0, PROJECT_PREVIEW);
  return (
    <div className={'project-group' + (collapsed ? ' collapsed' : '')}>
      <div className={'project-head' + (menu ? ' menu-open' : '')}>
        {editing ? (
          <input
            className="project-head-input"
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') {
                setValue(project.name);
                setEditing(false);
              }
            }}
          />
        ) : (
        <button className="project-head-toggle" onClick={onToggle} aria-expanded={!collapsed}>
          {/* Как в ChatGPT: у каждого проекта значок папки; раскрыт — папка открыта */}
          {!project.folder ? (
            <I.ProjectGroup size={16} className="project-head-icon" />
          ) : collapsed ? (
            <I.Folder size={16} className="project-head-icon" />
          ) : (
            <I.WorkFolder size={16} className="project-head-icon" />
          )}
          <span className="project-head-name">{project.name}</span>
          <I.Chevron size={13} className="project-head-chevron" />
        </button>
        )}
        <div className="project-head-menu" ref={menuRef}>
          <button
            className={'icon-btn small project-head-btn' + (menu ? ' on' : '')}
            aria-label="Ещё"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMenu((m) => (m ? null : { top: r.bottom + 4, right: window.innerWidth - r.right }));
            }}
          >
            <I.More size={20} />
          </button>
          <Presence when={menu}>{(pos) => (
            <div className="menu" style={{ position: 'fixed', top: pos.top, right: pos.right }}>
              <button
                onClick={() => {
                  setMenu(null);
                  setValue(project.name);
                  setEditing(true);
                }}
              >
                <I.Rename size={14} /> Переименовать
              </button>
              <button
                className="danger"
                onClick={() => {
                  setMenu(null);
                  onDelete();
                }}
              >
                <I.Delete size={14} /> Удалить проект
              </button>
            </div>
          )}</Presence>
        </div>
        <button className="icon-btn small project-head-btn" aria-label="Новый чат в проекте" onClick={onNew}>
          <I.Plus size={15} />
        </button>
      </div>
      {/* Плавное сворачивание: высота 0 ↔ своя (grid 0fr ↔ 1fr) */}
      <div className="sidebar-project-collapse" aria-hidden={collapsed}>
        <div className="sidebar-project-chats">
          {shown.map(item)}
          {chats.length > PROJECT_PREVIEW && (
            <button className="project-more" tabIndex={collapsed ? -1 : 0} onClick={() => setAll((a) => !a)}>
              {all ? 'Свернуть' : 'Показать ещё'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function Sidebar(p: Props) {
  // Чаты без проекта — по датам, как раньше; чаты проектов — под своими проектами
  // Закреплённые — отдельно сверху, из своих разделов они уходят
  const pinned = p.chats.filter((c) => c.pinned);
  const loose = p.chats.filter((c) => !c.pinned && (!c.projectId || !p.projects.some((x) => x.id === c.projectId)));
  const [resizing, setResizing] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]');
    } catch {
      return [];
    }
  });
  // Весь раздел «Проекты» тоже сворачивается; «+» у него — меню «Открыть папку / Начать с нуля»
  const [sectionCollapsed, setSectionCollapsed] = useState(() => localStorage.getItem(SECTION_KEY) === '1');
  const toggleSection = () =>
    setSectionCollapsed((v) => {
      localStorage.setItem(SECTION_KEY, v ? '0' : '1');
      return !v;
    });
  const [addMenu, setAddMenu] = useState(false);
  const addRef = useRef<HTMLDivElement>(null);
  useDismiss(addMenu, () => setAddMenu(false), addRef);
  const toggleProject = (id: string) =>
    setCollapsedIds((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
      return next;
    });
  const chatItem = (c: ChatSummary) => (
    <ChatItem
      key={c.id}
      chat={c}
      active={p.view === 'chat' && c.id === p.currentId}
      onOpen={() => p.onOpen(c.id)}
      onRename={(t) => p.onRename(c.id, t)}
      onPin={() => p.onPin(c.id)}
      onDownload={() => p.onDownload(c.id)}
      onAutoTitle={() => p.onAutoTitle(c.id)}
      onDelete={() => p.onDelete(c.id)}
    />
  );

  // Перетаскивание правого края панели
  const startResize = (e: ReactMouseEvent) => {
    if (p.collapsed) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = p.width;
    let w = startW;
    setResizing(true);
    document.body.classList.add('col-resizing');
    const move = (ev: MouseEvent) => {
      w = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, startW + ev.clientX - startX));
      p.onResize(w, false);
    };
    const up = () => {
      setResizing(false);
      document.body.classList.remove('col-resizing');
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      p.onResize(w, true);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  return (
    <aside
      className={'sidebar' + (p.collapsed ? ' collapsed' : '') + (resizing ? ' resizing' : '')}
      style={p.collapsed ? undefined : { width: p.width }}
    >
      <div className="sidebar-top">
        <button className="icon-btn" aria-label={p.collapsed ? 'Развернуть панель' : 'Свернуть панель'} onClick={p.onToggle}>
          <I.Sidebar size={18} />
        </button>
        <div className="brand">
          <Logo size={22} />
          <span>Synapane</span>
        </div>
      </div>

      <nav className="nav">
        <NavItem icon={<I.Plus size={18} />} label="Новый чат" onClick={p.onNew} />
        <NavItem icon={<I.Search size={17} />} label="Поиск" onClick={p.onSearch} />
        <NavItem
          icon={<I.Artifacts size={17} />}
          label="Артефакты"
          active={p.view === 'artifacts'}
          onClick={() => p.onNavigate('artifacts')}
        />
        <NavItem icon={<I.ModelFile size={17} />} label="Модели" active={p.view === 'models'} onClick={() => p.onNavigate('models')} />
      </nav>

      <div className="chat-list">
        {pinned.length > 0 && (
          <div className="chat-section">
            <div className="chat-section-label">Закреплённые</div>
            {pinned.map(chatItem)}
          </div>
        )}
        <div className={'chat-section' + (sectionCollapsed ? ' collapsed' : '')}>
          <div className="section-head">
            <button className="section-head-title" onClick={toggleSection} aria-expanded={!sectionCollapsed}>
              Проекты
            </button>
            <button
              className="icon-btn small section-head-chevron"
              aria-label={sectionCollapsed ? 'Показать проекты' : 'Скрыть проекты'}
              aria-expanded={!sectionCollapsed}
              onClick={toggleSection}
            >
              <I.Chevron size={13} />
            </button>
            <div className="section-head-add" ref={addRef}>
              <button className="icon-btn small" aria-label="Новый проект" onClick={() => setAddMenu((m) => !m)}>
                <I.Plus size={15} />
              </button>
              <Presence when={addMenu}>{() => (
                <div className="menu">
                  <button
                    onClick={() => {
                      setAddMenu(false);
                      p.onNewProjectFromFolder();
                    }}
                  >
                    <I.WorkFolder size={14} /> Открыть папку
                  </button>
                  <button
                    onClick={() => {
                      setAddMenu(false);
                      p.onNewProjectBlank();
                    }}
                  >
                    <I.NewFolder size={14} /> Начать с нуля
                  </button>
                </div>
              )}</Presence>
            </div>
          </div>
          <div className="sidebar-project-collapse" aria-hidden={sectionCollapsed}>
            <div className="sidebar-section-body">
              {p.projects.map((pr) => (
                <ProjectGroup
                  key={pr.id}
                  project={pr}
                  chats={p.chats.filter((c) => c.projectId === pr.id && !c.pinned)}
                  collapsed={collapsedIds.includes(pr.id)}
                  onToggle={() => toggleProject(pr.id)}
                  item={chatItem}
                  onNew={() => p.onNewInProject(pr.id)}
                  onRename={(name) => p.onRenameProject(pr.id, name)}
                  onDelete={() => p.onDeleteProject(pr.id, pr.name)}
                />
              ))}
            </div>
          </div>
        </div>
        {loose.length > 0 && (
          <div className="chat-section">
            <div className="chat-section-label">Чаты</div>
            {/* Без подписей дат, как в ChatGPT: самые новые сверху */}
            {loose.map(chatItem)}
          </div>
        )}
        {p.chats.length === 0 && p.projects.length === 0 && <div className="chat-empty">Здесь появятся ваши чаты</div>}
      </div>

      <div className="sidebar-bottom">
        <NavItem icon={<I.Settings size={17} />} label="Настройки" onClick={p.onSettings} />
      </div>

      {!p.collapsed && (
        <div
          className="sidebar-resizer"
          onMouseDown={startResize}
          onDoubleClick={() => p.onResize(288, true)}
        />
      )}
    </aside>
  );
}
