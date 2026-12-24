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
  emphasis?: 'bold' | 'fill';
}

function make(Icon: P.Icon, name: string) {
  function Wrapped({ size = 18, className, emphasis }: IconProps) {
    return <Icon size={size} weight={emphasis ?? 'bold'} className={className} />;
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
export const Keyboard = make(P.Keyboard, 'Keyboard');
export const Sidebar = make(P.SidebarSimple, 'Sidebar');
export const More = make(P.DotsThree, 'More');
export const Rename = make(P.PencilSimple, 'Rename');
export const Delete = make(P.Trash, 'Delete');
export const Attach = make(P.Paperclip, 'Attach');
export const AddFolder = make(P.FolderOpen, 'AddFolder');
export const Folder = make(P.Folder, 'Folder');
export const File = make(P.FileText, 'File');
export const Commands = make(P.Lightning, 'Commands');
export const Mic = make(P.Microphone, 'Mic');
export const Send = make(P.ArrowUp, 'Send');
export const Stop = make(P.Stop, 'Stop');
export const Close = make(P.X, 'Close');
export const Clock = make(P.Clock, 'Clock');
export const Copy = make(P.Copy, 'Copy');
export const Check = make(P.Check, 'Check');
export const Speed = make(P.Fire, 'Speed');
export const Chevron = make(P.CaretDown, 'Chevron');
export const Thinking = make(P.Sparkle, 'Thinking');
export const ScrollDown = make(P.ArrowDown, 'ScrollDown');
export const ImageAdd = make(P.ImageSquare, 'ImageAdd');
export const Chat = make(P.ChatCircle, 'Chat');
export const Code = make(P.Code, 'Code');
export const Shapes = make(P.Shapes, 'Shapes');
export const Retry = make(P.ArrowClockwise, 'Retry');
export const Update = make(P.ArrowsClockwise, 'Update');
export const UpdateReady = make(P.ArrowCircleDown, 'UpdateReady');
export const Prev = make(P.CaretLeft, 'Prev');
export const Next = make(P.CaretRight, 'Next');
export const Brain = make(P.Brain, 'Brain');
/** «Память» под полем ввода: выключена — мозг перечёркнут (в наборе такого нет, черта как у их MicrophoneSlash). */
export function BrainToggle({ size = 18, off }: { size?: number; off: boolean }) {
  const id = useId();
  const line = { x1: 48, y1: 40, x2: 208, y2: 216, pathLength: 1, strokeLinecap: 'round' as const };
  return (
    <svg width={size} height={size} viewBox="0 0 256 256" className={'brain-toggle' + (off ? ' off' : '')} aria-hidden="true">
      <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">
        <rect width="256" height="256" fill="#fff" />
        <line {...line} stroke="#000" strokeWidth="68" />
      </mask>
      <g mask={`url(#${id})`}>
        <P.Brain size={256} weight="bold" />
      </g>
      <line {...line} stroke="currentColor" strokeWidth="24" />
    </svg>
  );
}
export const Caret = make(P.CaretDown, 'Caret');
export const CaretRight = make(P.CaretRight, 'CaretRight');
export const Download = make(P.DownloadSimple, 'Download');
export const Back = make(P.ArrowLeft, 'Back');
export const Instructions = make(P.TextAlignLeft, 'Instructions');
export const User = make(P.UserCircle, 'User');
export const Palette = make(P.PaintBrush, 'Palette');
export const Cpu = make(P.Cpu, 'Cpu');
export const Database = make(P.Database, 'Database');
export const Info = make(P.Info, 'Info');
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
export const Compress = make(P.ArrowsInSimple, 'Compress');

// Видеокарта (окно под полем ввода)
export const Gpu = make(P.GraphicsCard, 'Gpu');
export const Power = make(P.Power, 'Power');

// Первоначальная настройка
export const Browser = make(P.Browser, 'Browser');
export const Engine = make(P.Terminal, 'Engine');
export const ModelFile = make(P.Cube, 'ModelFile');
export const OpenApp = make(P.Monitor, 'OpenApp');
export const OpenBrowser = make(P.Compass, 'OpenBrowser');

// Агент: терминал, просмотр сайта, откат
export const TerminalCmd = make(P.TerminalWindow, 'TerminalCmd');
export const Eye = make(P.Eye, 'Eye');
export const Globe = make(P.Globe, 'Globe');
export const Undo = make(P.ArrowUUpLeft, 'Undo');
export const External = make(P.ArrowSquareOut, 'External');
export const Shield = make(P.ShieldCheck, 'Shield');
export const ShieldWarn = make(P.ShieldWarning, 'ShieldWarn');
/** Проект без рабочей папки — просто группа чатов. */
export const ProjectGroup = make(P.Stack, 'ProjectGroup');
// Документы, которые делает модель
export const Slides = make(P.Presentation, 'Slides');
export const Doc = make(P.FileText, 'Doc');
export const Sheet = make(P.Table, 'Sheet');
/** Правая панель (артефакт, документ, сайт) — та же «панель», что слева, только зеркально. */
function PanelRightIcon({ size = 18, className }: IconProps) {
  return <P.SidebarSimple size={size} weight="bold" className={className} style={{ transform: 'scaleX(-1)' }} />;
}
export const PanelRight = PanelRightIcon;
