/*
 * ВСЕ ИКОНКИ ИНТЕРФЕЙСА — здесь. Набор: Phosphor, жирный (bold).
 * Чтобы заменить иконку — поменяй имя справа (P.Имя). Все иконки: https://phosphoricons.com
 * Файлы иконок лежат в проекте, из интернета ничего не грузится.
 */
import { useId } from 'react';
import * as P from '@phosphor-icons/react';

export interface IconProps {
  size?: number;
  className?: string;
  /** Особый вид для отдельных иконок: «стоп» залитый. */
  emphasis?: 'bold' | 'fill' | 'regular';
}

// Размеры только чётные: в кнопках чётной высоты нечётный значок встаёт между точками экрана, линии выходят разной толщины
function make(Icon: P.Icon, name: string) {
  function Wrapped({ size = 18, className, emphasis }: IconProps) {
    // Крупный значок жирным выглядит грубо и мыльно: его линии не попадают в целые точки экрана
    return <Icon size={size} weight={emphasis ?? (size >= 28 ? 'regular' : 'bold')} className={className} />;
  }
  Wrapped.displayName = `Icon(${name})`;
  return Wrapped;
}

export const Plus = make(P.Plus, 'Plus');
export const Search = make(P.MagnifyingGlass, 'Search');
export const Projects = make(P.FolderSimple, 'Projects');
export const Artifacts = make(P.Monitor, 'Artifacts');
export const Settings = make(P.GearSix, 'Settings');
export const Sliders = make(P.SlidersHorizontal, 'Sliders');
export const Sidebar = make(P.SidebarSimple, 'Sidebar');
export const More = make(P.DotsThree, 'More');
export const Rename = make(P.PencilSimple, 'Rename');
/** Изменить готовую картинку по описанию. */
export const Restyle = make(P.MagicWand, 'Restyle');
export const Delete = make(P.Trash, 'Delete');
export const Attach = make(P.Paperclip, 'Attach');
export const AddFolder = make(P.FolderOpen, 'AddFolder');
export const Folder = make(P.Folder, 'Folder');
export const File = make(P.FileText, 'File');
export const Commands = make(P.Lightning, 'Commands');
export const Mic = make(P.Microphone, 'Mic');
export const Stop = make(P.Stop, 'Stop');
export const Close = make(P.X, 'Close');
export const Copy = make(P.Copy, 'Copy');
export const Check = make(P.Check, 'Check');
export const Speed = make(P.Fire, 'Speed');
export const Chevron = make(P.CaretDown, 'Chevron');
export const Thinking = make(P.Sparkle, 'Thinking');
export const ScrollDown = make(P.ArrowDown, 'ScrollDown');
export const ImageAdd = make(P.ImageSquare, 'ImageAdd');
export const Chat = make(P.ChatCircle, 'Chat');
export const Shapes = make(P.Shapes, 'Shapes');
export const Retry = make(P.ArrowClockwise, 'Retry');
export const Update = make(P.ArrowsClockwise, 'Update');
export const UpdateReady = make(P.ArrowCircleDown, 'UpdateReady');
export const Prev = make(P.CaretLeft, 'Prev');
export const Next = make(P.CaretRight, 'Next');
export const Brain = make(P.Brain, 'Brain');
/** «Память» и «Интернет» под полем ввода: выключено — значок перечёркнут (в наборе таких нет, черта как у их MicrophoneSlash). */
export function SlashToggle({ icon, size = 18, off }: { icon: 'brain' | 'globe'; size?: number; off: boolean }) {
  const Icon = icon === 'brain' ? P.Brain : P.Compass;
  const id = useId();
  const line = { x1: 48, y1: 40, x2: 208, y2: 216, pathLength: 1, strokeLinecap: 'round' as const };
  return (
    <svg width={size} height={size} viewBox="0 0 256 256" className={'slash-toggle ' + icon + (off ? ' off' : '')} aria-hidden="true">
      <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">
        <rect width="256" height="256" fill="#fff" />
        <line {...line} stroke="#000" strokeWidth={icon === 'globe' ? 60 : 68} />
      </mask>
      <g mask={`url(#${id})`}>
        {icon === 'globe' && off ? (
          // Под чертой от контурной стрелки компаса остаются крошки, поэтому здесь она сплошная
          <>
            <circle cx="128" cy="128" r="96" fill="none" stroke="currentColor" strokeWidth="24" />
            <path fill="currentColor" d="M190 66 108 108 66 190l82-42Z" />
          </>
        ) : (
          <Icon size={256} weight="bold" />
        )}
      </g>
      <line {...line} stroke="currentColor" strokeWidth="24" />
    </svg>
  );
}
export const Caret = make(P.CaretDown, 'Caret');
export const CaretRight = make(P.CaretRight, 'CaretRight');
export const Download = make(P.DownloadSimple, 'Download');
export const Back = make(P.ArrowLeft, 'Back');
export const User = make(P.UserCircle, 'User');
export const Palette = make(P.PaintBrush, 'Palette');
export const Local = make(P.Laptop, 'Local');
export const Info = make(P.Info, 'Info');
export const Done = make(P.CheckCircle, 'Done');
export const Forward = make(P.ArrowRight, 'Forward');
export const AppWindow = make(P.Layout, 'AppWindow');
export const CursorClick = make(P.CursorClick, 'CursorClick');
export const PushPin = make(P.PushPin, 'PushPin');
export const Enter = make(P.ArrowElbowDownLeft, 'Enter');
// Рабочая папка (режим агента)
export const WorkFolder = make(P.FolderOpen, 'WorkFolder');
export const NewFolder = make(P.FolderPlus, 'NewFolder');
export const FileNew = make(P.FilePlus, 'FileNew');
export const FileEdit = make(P.PencilSimpleLine, 'FileEdit');
export const FileRead = make(P.FileMagnifyingGlass, 'FileRead');
export const ListFiles = make(P.ListBullets, 'ListFiles');
export const Warning = make(P.WarningCircle, 'Warning');
export const Denied = make(P.Prohibit, 'Denied');
export const Todo = make(P.CircleDashed, 'Todo');
export const Upload = make(P.UploadSimple, 'Upload');
export const Compress = make(P.ArrowsInSimple, 'Compress');

// Видеокарта (окно под полем ввода)
export const Power = make(P.Power, 'Power');
export const Moon = make(P.Moon, 'Moon');

// Первоначальная настройка
export const Browser = make(P.Browser, 'Browser');
export const ModelFile = make(P.Cube, 'ModelFile');
export const OpenApp = make(P.Monitor, 'OpenApp');
export const OpenBrowser = make(P.Compass, 'OpenBrowser');

// Агент: терминал, просмотр сайта, откат
export const TerminalCmd = make(P.TerminalWindow, 'TerminalCmd');
export const Eye = make(P.Eye, 'Eye');
export const EyeOff = make(P.EyeSlash, 'EyeOff');
export const Grip = make(P.DotsSixVertical, 'Grip');
export const Cloud = make(P.Cloud, 'Cloud');
export const Spending = make(P.Wallet, 'Spending');
export const Stats = make(P.ChartBar, 'Stats');
/** «Локально и API» в первой настройке. */
export const Both = make(P.Intersect, 'Both');
export const Globe = make(P.Compass, 'Globe');
export const Translate = make(P.Translate, 'Translate');
export const Undo = make(P.ArrowUUpLeft, 'Undo');
export const External = make(P.ArrowSquareOut, 'External');
export const Compare = make(P.Scales, 'Compare');
export const GitHub = make(P.GithubLogo, 'GitHub');
/** Проект без рабочей папки — просто группа чатов. */
export const ProjectGroup = make(P.Stack, 'ProjectGroup');
// Документы, которые делает модель
export const Slides = make(P.Presentation, 'Slides');
export const Doc = make(P.FileText, 'Doc');
export const Sheet = make(P.Table, 'Sheet');
/** Значок прикреплённого файла по его расширению. */
export function FileKind({ name, size }: { name: string; size?: number }) {
  const Icon = /\.(xlsx|csv|tsv)$/i.test(name) ? Sheet : /\.pptx$/i.test(name) ? Slides : File;
  return <Icon size={size} />;
}
/** Что агент поменял в файлах. */
export const Changes = make(P.PlusMinus, 'Changes');
/** Правая панель (артефакт, документ, сайт) — та же «панель», что слева, только зеркально. */
function PanelRightIcon({ size = 18, className }: IconProps) {
  return <P.SidebarSimple size={size} weight="bold" className={className} style={{ transform: 'scaleX(-1)' }} />;
}
export const PanelRight = PanelRightIcon;
