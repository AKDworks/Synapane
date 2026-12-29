import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import * as I from '../icons';
import type { ChatSummary, NavId, NavLayout, ProjectSummary, Space } from '../api';
import { DEFAULT_SETTINGS } from '../api/types';
import { SIDEBAR_MAX, SIDEBAR_MIN } from '../config';
import { Logo } from './Logo';
import { Presence, useDismiss, useSlidingThumb } from './Overlays';
import { checkForUpdate, useUpdate } from '../update';
import { canHide, navInOrder } from '../nav';
import { useFadedTitles } from '../fade';

export type View = 'chat' | 'artifacts' | 'images' | 'models' | 'spending';

interface Props {
  /** Открытый режим. */
  space: Space;
  onSpace: (s: Space) => void;
  /** «Продолжить по API» или «Продолжить локально»: копия чата в другом режиме. */
  onCopy?: (id: string) => void;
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
  /** Открытый на странице «Изображения» чат рисования. */
  imagesId: string | null;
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
  /** Удалить сразу несколько выбранных чатов (App спросит подтверждение). */
  onDeleteMany: (ids: string[]) => void;
  /** Порядок и скрытые пункты меню. */
  nav: NavLayout;
  onHideNav: (id: NavId) => void;
  /** «Настроить меню»: настройки сразу на нужном месте. */
  onEditNav: () => void;
  onSettings: () => void;
  /** Строка ночного режима: он включён или есть что вернуть. */
  night: string | null;
  onNight: () => void;
  /** Вышла новая версия: показать её в настройках, там «Обновить» и «Что нового». */
  onUpdateFound: () => void;
  /** Короткое сообщение сверху. */
  onNotice: (text: string, kind: 'ok' | 'error') => void;
}

const SPACES = [
  { id: 'local', label: 'Локально', icon: I.Local },
  { id: 'api', label: 'API', icon: I.Cloud },
] as const;

/** Переключатель режимов; в свёрнутой панели — один значок, нажатие включает другой режим. */
function SpaceSwitch({ space, collapsed, onSpace }: { space: Space; collapsed: boolean; onSpace: (s: Space) => void }) {
  const ref = useSlidingThumb<HTMLDivElement>(`${space}${collapsed}`);
  if (collapsed) {
    const cur = SPACES.find((s) => s.id === space)!;
    return (
      <button className="nav-item space-one" aria-label={`Режим: ${cur.label}`} data-tip="" onClick={() => onSpace(space === 'api' ? 'local' : 'api')}>
        <span className="nav-icon">
          <cur.icon size={18} />
        </span>
      </button>
    );
  }
  return (
    <div className="segmented space-switch" role="radiogroup" aria-label="Режим" ref={ref}>
      {SPACES.map((s) => (
        <button key={s.id} role="radio" aria-checked={space === s.id} className={space === s.id ? 'on' : ''} onClick={() => onSpace(s.id)}>
          <s.icon size={16} />
          {s.label}
        </button>
      ))}
    </div>
  );
}

function NavItem({
  id,
  icon,
  label,
  active,
  badge,
  onClick,
}: {
  id?: NavId;
  icon: ReactNode;
  label: string;
  active?: boolean;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <button className={'nav-item' + (active ? ' active' : '')} data-nav={id} onClick={onClick}>
      <span className="nav-icon">{icon}</span>
      <span className="nav-label">{label}</span>
      {badge && <span className="nav-badge">{badge}</span>}
    </button>
  );
}

/** Проверить обновление. Нашлось — значок становится оранжевым и открывает настройки, где его можно поставить. */
function UpdateButton({ onFound, onNotice }: { onFound: () => void; onNotice: (text: string, kind: 'ok' | 'error') => void }) {
  const u = useUpdate();
  const busy = u.phase === 'checking' || u.phase === 'working' || u.phase === 'restarting';
  const found = !!u.info?.newer && !busy;
  const click = async () => {
    if (found || u.phase === 'working') return onFound();
    const r = await checkForUpdate();
    if (r.info?.newer) onFound();
    else if (r.error) onNotice(r.error, 'error');
    else onNotice(`У вас последняя версия, ${r.info?.current}`, 'ok');
  };
  return (
    <button
      className={'icon-btn update-btn' + (busy ? ' busy' : '') + (found ? ' found' : '')}
      aria-label={found ? 'Обновить Synapane' : 'Проверить обновление'} data-tip=""
      disabled={u.phase === 'checking' || u.phase === 'restarting'}
      onClick={() => void click()}
    >
      {found ? <I.UpdateReady size={18} /> : <I.Update size={18} />}
    </button>
  );
}

/** Кнопка, у которой открыли меню: края в окне. */
interface MenuAt {
  top: number;
  bottom: number;
  right: number;
  /** Меню по правой кнопке мыши стоит у курсора. */
  left?: number;
}
const menuAt = (el: HTMLElement): MenuAt => {
  const r = el.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, right: window.innerWidth - r.right };
};
/** Меню строки списка поверх всего окна: иначе его обрезает сворачиваемый список. Снизу не помещается — открывается вверх. */
function RowMenu({ at, children }: { at: MenuAt; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  useLayoutEffect(() => setUp(at.bottom + 4 + ref.current!.offsetHeight + 8 > window.innerHeight), [at]);
  return (
    <div
      ref={ref}
      className="menu"
      style={{ position: 'fixed', ...(at.left === undefined ? { right: at.right } : { left: at.left, right: 'auto' }), ...(up ? { top: 'auto', bottom: window.innerHeight - at.top + 4, transformOrigin: 'bottom right' } : { top: at.bottom + 4 }) }}
    >
      {children}
    </div>
  );
}

function ChatItem({
  chat,
  active,
  selected,
  onOpen,
  onRename,
  onPin,
  onDownload,
  onAutoTitle,
  onCopy,
  onDelete,
}: {
  chat: ChatSummary;
  active: boolean;
  /** Выбран для удаления вместе с другими (Ctrl или Shift + клик). */
  selected: boolean;
  onOpen: (e: ReactMouseEvent) => void;
  onRename: (t: string) => void;
  onPin: () => void;
  onDownload: () => void;
  onAutoTitle: () => void;
  onCopy?: () => void;
  onDelete: () => void;
}) {
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(chat.title);
  const ref = useRef<HTMLDivElement>(null);

  useDismiss(!!menu, () => setMenu(null), ref);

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
    <div ref={ref} data-id={chat.id} className={'chat-item' + (active ? ' active' : '') + (selected ? ' selected' : '') + (menu ? ' menu-open' : '')}>
      <button
        className="chat-item-title"
        aria-pressed={selected || undefined}
        // Shift+клик не должен выделять текст на странице
        onMouseDown={(e) => {
          if (!e.shiftKey) return;
          e.preventDefault();
          e.currentTarget.focus();
        }}
        onClick={onOpen}
        onDoubleClick={(e) => !e.ctrlKey && !e.shiftKey && setEditing(true)}
      >
        {/* Чат рисования — со значком изображения */}
        {chat.kind === 'images' && <I.ImageAdd size={14} className="chat-item-kind" />}
        {chat.title}
      </button>
      <button
        className="chat-item-more"
        aria-label="Ещё"
        onClick={(e) => {
          const at = menuAt(e.currentTarget);
          setMenu((m) => (m ? null : at));
        }}
      >
        <I.More size={20} />
      </button>
      <Presence when={menu}>{(at) => (
        <RowMenu at={at}>
          <button
            onClick={() => {
              setMenu(null);
              setValue(chat.title);
              setEditing(true);
            }}
          >
            <I.Rename size={14} /> Переименовать
          </button>
          {/* Чату рисования название придумывать не нужно: модель чата загрузилась бы зря */}
          {chat.kind !== 'images' && (
            <button
              onClick={() => {
                setMenu(null);
                onAutoTitle();
              }}
            >
              <I.Thinking size={14} /> Придумать название
            </button>
          )}
          <button
            onClick={() => {
              setMenu(null);
              onPin();
            }}
          >
            <I.PushPin size={14} /> {chat.pinned ? 'Открепить' : 'Закрепить'}
          </button>
          {onCopy && chat.kind !== 'images' && (
            <button
              onClick={() => {
                setMenu(null);
                onCopy();
              }}
            >
              {chat.space === 'api' ? <I.Local size={14} /> : <I.Cloud size={14} />} {chat.space === 'api' ? 'Продолжить локально' : 'Продолжить по API'}
            </button>
          )}
          <button
            onClick={() => {
              setMenu(null);
              onDownload();
            }}
          >
            <I.Download size={14} /> Скачать
          </button>
          <button
            className="danger"
            onClick={() => {
              setMenu(null);
              onDelete();
            }}
          >
            <I.Delete size={14} /> Удалить
          </button>
        </RowMenu>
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
  const [menu, setMenu] = useState<MenuAt | null>(null);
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
          <I.Chevron size={14} className="project-head-chevron" />
        </button>
        )}
        <div className="project-head-menu" ref={menuRef}>
          <button
            className={'icon-btn small project-head-btn' + (menu ? ' on' : '')}
            aria-label="Ещё"
            onClick={(e) => {
              const at = menuAt(e.currentTarget);
              setMenu((m) => (m ? null : at));
            }}
          >
            <I.More size={20} />
          </button>
          <Presence when={menu}>{(at) => (
            <RowMenu at={at}>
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
            </RowMenu>
          )}</Presence>
        </div>
        <button className="icon-btn small project-head-btn" aria-label="Новый чат в проекте" data-tip="" onClick={onNew}>
          <I.Plus size={16} />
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

/** Раздел «Чаты» или «Изображения»: стрелка у заголовка сворачивает его, это запоминается. */
function ChatSection({ title, storeKey, children }: { title: string; storeKey: string; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(storeKey) === '1');
  const toggle = () =>
    setCollapsed((v) => {
      localStorage.setItem(storeKey, v ? '0' : '1');
      return !v;
    });
  return (
    <div className={'chat-section' + (collapsed ? ' collapsed' : '')}>
      <div className="section-head">
        <button className="section-head-title" onClick={toggle} aria-expanded={!collapsed}>
          {title}
        </button>
        <button
          className="icon-btn small section-head-chevron"
          aria-label={(collapsed ? 'Показать: ' : 'Скрыть: ') + title.toLowerCase()}
          aria-expanded={!collapsed}
          onClick={toggle}
        >
          <I.Chevron size={14} />
        </button>
      </div>
      <div className="sidebar-project-collapse" aria-hidden={collapsed}>
        <div className="sidebar-section-body">{children}</div>
      </div>
    </div>
  );
}

export function Sidebar(p: Props) {
  // Чаты без проекта — по датам, как раньше; чаты проектов — под своими проектами
  // Закреплённые — отдельно сверху, из своих разделов они уходят
  const pinned = p.chats.filter((c) => c.pinned);
  const loose = p.chats.filter((c) => !c.pinned && (!c.projectId || !p.projects.some((x) => x.id === c.projectId)));
  // Чаты рисования — своим разделом ниже обычных, чтобы картинки не засоряли список
  const talks = loose.filter((c) => c.kind !== 'images');
  const drawings = loose.filter((c) => c.kind === 'images');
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
  // Только что созданный проект должно быть видно, даже если раздел свёрнут
  const [openedAt] = useState(Date.now);
  const seen = useRef(new Set<string>());
  useEffect(() => {
    const made = p.projects.some((x) => !seen.current.has(x.id) && x.updatedAt > openedAt);
    p.projects.forEach((x) => seen.current.add(x.id));
    if (!made) return;
    localStorage.setItem(SECTION_KEY, '0');
    setSectionCollapsed(false);
  }, [p.projects, openedAt]);
  // Правая кнопка по пункту меню: «Скрыть» и «Настроить меню»
  const [navMenu, setNavMenu] = useState<{ id: NavId; at: MenuAt } | null>(null);
  const navRef = useRef<HTMLElement>(null);
  useDismiss(!!navMenu, () => setNavMenu(null), navRef);
  const [addMenu, setAddMenu] = useState(false);
  const addRef = useRef<HTMLDivElement>(null);
  useDismiss(addMenu, () => setAddMenu(false), addRef);
  const toggleProject = (id: string) =>
    setCollapsedIds((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
      return next;
    });
  // ---------- Выбор нескольких чатов: Ctrl+клик — по одному, Shift+клик — всё подряд ----------
  const list = useRef<HTMLDivElement>(null);
  useFadedTitles(list);
  const [picked, setPicked] = useState<string[]>([]);
  /** От какого чата тянется выбор с Shift. */
  const anchor = useRef<string | null>(null);
  const selected = picked.filter((id) => p.chats.some((c) => c.id === id));
  const clickChat = (id: string, e: ReactMouseEvent) => {
    if (e.shiftKey) {
      // Порядок — как на экране; свёрнутые разделы пропускаем
      const order = [...(list.current?.querySelectorAll<HTMLElement>('.chat-item[data-id]') ?? [])]
        .filter((el) => !el.closest('[aria-hidden="true"]'))
        .map((el) => el.dataset.id!);
      const to = order.indexOf(id);
      const from = anchor.current ? order.indexOf(anchor.current) : -1;
      const range = from < 0 ? [id] : order.slice(Math.min(from, to), Math.max(from, to) + 1);
      if (from < 0) anchor.current = id;
      return setPicked(e.ctrlKey ? [...new Set([...selected, ...range])] : range);
    }
    anchor.current = id;
    if (e.ctrlKey) return setPicked(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
    setPicked([]);
    p.onOpen(id);
  };
  useEffect(() => {
    if (!selected.length) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (document.querySelector('.modal') || el.closest?.('input, textarea, [contenteditable]')) return;
      if (e.key === 'Escape') setPicked([]);
      else if (e.key === 'Delete') p.onDeleteMany(selected);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const chatItem = (c: ChatSummary) => (
    <ChatItem
      key={c.id}
      chat={c}
      active={c.kind === 'images' ? p.view === 'images' && c.id === p.imagesId : p.view === 'chat' && c.id === p.currentId}
      selected={selected.includes(c.id)}
      onOpen={(e) => clickChat(c.id, e)}
      onRename={(t) => p.onRename(c.id, t)}
      onPin={() => p.onPin(c.id)}
      onDownload={() => p.onDownload(c.id)}
      onAutoTitle={() => p.onAutoTitle(c.id)}
      onCopy={p.onCopy && (() => p.onCopy!(c.id))}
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
        <button className="icon-btn" aria-label={p.collapsed ? 'Развернуть панель' : 'Свернуть панель'} data-tip="" onClick={p.onToggle}>
          <I.Sidebar size={18} />
        </button>
        <div className="brand">
          <Logo size={22} />
          <span>Synapane</span>
        </div>
      </div>

      <SpaceSwitch space={p.space} collapsed={p.collapsed} onSpace={p.onSpace} />

      <nav
        className="nav"
        ref={navRef}
        onContextMenu={(e) => {
          const id = (e.target as HTMLElement).closest<HTMLElement>('[data-nav]')?.dataset.nav as NavId | undefined;
          if (!id) return;
          e.preventDefault();
          setNavMenu({ id, at: { top: e.clientY, bottom: e.clientY, right: 0, left: e.clientX } });
        }}
      >
        {navInOrder(p.nav.order, p.space)
          .filter((n) => !(canHide(n.id) && p.nav.hidden.includes(n.id)))
          .map(({ id, label, icon }) =>
            id === 'new' || id === 'search' ? (
              <NavItem key={id} id={id} icon={icon} label={label} onClick={id === 'new' ? p.onNew : p.onSearch} />
            ) : (
              <NavItem key={id} id={id} icon={icon} label={label} active={p.view === id && !(id === 'images' && p.imagesId)} onClick={() => p.onNavigate(id)} />
            ),
          )}
        {navMenu && (
          <RowMenu at={navMenu.at}>
            {canHide(navMenu.id) && (
              <button
                onClick={() => {
                  setNavMenu(null);
                  p.onHideNav(navMenu.id);
                }}
              >
                <I.EyeOff size={16} /> Скрыть
              </button>
            )}
            <button
              onClick={() => {
                setNavMenu(null);
                p.onEditNav();
              }}
            >
              <I.Sliders size={16} /> Настроить меню
            </button>
          </RowMenu>
        )}
      </nav>

      <div className="chat-list" ref={list}>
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
              <I.Chevron size={14} />
            </button>
            <div className="section-head-add" ref={addRef}>
              <button className="icon-btn small" aria-label="Новый проект" data-tip="" onClick={() => setAddMenu((m) => !m)}>
                <I.Plus size={16} />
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
              {!p.projects.length && (
                <button className="project-first" onClick={p.onNewProjectFromFolder}>
                  <I.WorkFolder size={16} /> Открыть папку
                </button>
              )}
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
        {/* Без подписей дат, как в ChatGPT: самые новые сверху */}
        {talks.length > 0 && (
          <ChatSection title="Чаты" storeKey="synapane.chatsSectionCollapsed">
            {talks.map(chatItem)}
          </ChatSection>
        )}
        {drawings.length > 0 && (
          <ChatSection title="Изображения" storeKey="synapane.imagesSectionCollapsed">
            {drawings.map(chatItem)}
          </ChatSection>
        )}
        {p.chats.length === 0 && p.projects.length === 0 && (
          <ChatSection title="Чаты" storeKey="synapane.chatsSectionCollapsed">
            <div className="chat-empty">Здесь появятся ваши чаты</div>
          </ChatSection>
        )}
      </div>

      {selected.length > 0 && !p.collapsed && (
        <div className="chat-picked" role="status">
          <span>Выбрано: {selected.length}</span>
          <button className="icon-btn small chat-picked-delete" aria-label="Удалить выбранные чаты" data-tip="" onClick={() => p.onDeleteMany(selected)}>
            <I.Delete size={16} />
          </button>
          <button className="icon-btn small" aria-label="Снять выбор" data-tip="" onClick={() => setPicked([])}>
            <I.Close size={16} />
          </button>
        </div>
      )}

      <div className="sidebar-bottom">
        {p.night && <NavItem icon={<I.Moon size={18} />} label={p.night} onClick={p.onNight} />}
        <NavItem icon={<I.Settings size={18} />} label="Настройки" onClick={p.onSettings} />
        <UpdateButton onFound={p.onUpdateFound} onNotice={p.onNotice} />
      </div>

      {!p.collapsed && (
        <div
          className="sidebar-resizer"
          onMouseDown={startResize}
          onDoubleClick={() => p.onResize(DEFAULT_SETTINGS.ui.sideWidth, true)}
        />
      )}
    </aside>
  );
}
