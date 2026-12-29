import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import * as I from '../icons';
import { api, REASONING_LEVELS, type AttachedFile, type OwnCommand, type Settings } from '../api';
import { COMMANDS, NEW_COMMAND, expandCommand, type SlashCommand } from '../commands';
import { plural } from '../agent';
import { formatBytes, type ContextPart } from '../utils';
import { startRecording, type Recording } from '../voice';
import { GpuPop, GpuRow, refreshGpu } from './GpuMeter';
import { Presence, useDismiss } from './Overlays';
import { cachedModels, refreshModels } from './Pages';
import { DownloadRow, VoiceDesc, useDownloads, voiceSize } from './SetupWizard';
import { ModelLogo } from './ModelLogo';
import type { CloudModel, SetupInfo, VoiceModel } from '../api';
import type { AttachedView } from './FileDoc';

/** Модель, которую микрофон предлагает скачать первой: лучшая для русского (как в каталоге на сервере). */
const FIRST_VOICE: VoiceModel = {
  id: 'gigaam-v4',
  name: 'GigaAM v4',
  author: 'Сбер',
  family: 'salute',
  link: 'https://huggingface.co/ai-sage/GigaAM-v4',
  desc: 'Лучшая точность для русского',
  langs: 'Русский, английский',
  sizeMb: 159,
};

type DictState = 'idle' | 'rec' | 'busy';

const SR = 16000;
/** Тише этого — пауза (громкость 0…1, как у полоски). */
const QUIET = 0.12;
/** Пауза такой длины после речи — граница фразы: фразу распознаём начисто и больше не трогаем. */
const PAUSE_MS = 600;
/** Совсем без пауз фразу режем на таком месте (по самому тихому месту последних 2 с). */
const MAX_PHRASE_S = 15;

/** Склеить распознанные фразы: пробел, а после запятой или посреди предложения — со строчной буквы. */
function joinPhrases(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  const midSentence = !/[.!?…]["»)]?$/.test(a);
  const next = midSentence && /^[А-ЯЁA-Z][а-яёa-z]/.test(b) ? b.charAt(0).toLowerCase() + b.slice(1) : b;
  return a + ' ' + next;
}

/**
 * Голосовой ввод: запись, громкость для полоски и текст по ходу речи почти по словам.
 * В паузах между фразами готовая фраза распознаётся начисто и фиксируется; по ходу речи 3–4 раза в секунду
 * распознаётся только текущая фраза — это доли секунды. В конце остаётся распознать лишь последнюю фразу.
 */
export function useDictation(onText: (t: string) => void, onError: (t: string) => void) {
  const [state, setState] = useState<DictState>('idle');
  const [interim, setInterim] = useState('');
  const levels = useRef<Levels>({ list: [], at: 0 });
  const rec = useRef<Recording | null>(null);
  // Текущая фраза: откуда начинается, была ли в ней речь, где речь звучала последний раз, сколько уже длится тишина
  const phrase = useRef({ start: 0, spoke: false, loud: 0, loudAt: 0, quietFrom: -1, frames: [] as { at: number; level: number }[] });
  // Зафиксированный текст и очередь фиксации (фразы распознаются по порядку)
  const done = useRef({ text: '', chain: Promise.resolve() as Promise<void>, gen: 0 });
  const live = useRef({ busy: false, len: 0 });

  useEffect(() => () => rec.current?.cancel(), []);

  const show = (tail: string) => setInterim(joinPhrases(done.current.text, tail));

  /** Зафиксировать фразу [from, to): распознать начисто и дописать к готовому тексту. */
  const commit = (r: Recording, from: number, to: number) => {
    const gen = done.current.gen;
    const samples = r.slice(from, to);
    done.current.chain = done.current.chain.then(async () => {
      if (samples.length < SR * 0.2) return;
      const t = (await api.transcribe(samples).catch(() => '')).trim();
      if (gen !== done.current.gen || !t) return;
      done.current.text = joinPhrases(done.current.text, t);
    });
  };

  const cancel = () => {
    rec.current?.cancel();
    rec.current = null;
    done.current.gen++;
    setInterim('');
    setState('idle');
  };

  // Пока вы говорите, музыка и видео играют тише
  useEffect(() => {
    if (state !== 'rec') return;
    api.hush(true).catch(() => {});
    return () => void api.hush(false).catch(() => {});
  }, [state]);

  useEffect(() => {
    if (state !== 'rec') return;
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && cancel();
    window.addEventListener('keydown', onKey);
    // Текущая фраза — заново каждые 0,15 с (если прибавилось хотя бы 0,12 с и прошлый раз уже ответил).
    // Фраза в несколько секунд распознаётся за ~0,1 с, так что текст идёт почти по словам
    const t = window.setInterval(() => {
      const r = rec.current;
      if (!r || live.current.busy) return;
      const { start, spoke } = phrase.current;
      // В тишине распознавать нечего: модель приняла бы шум за слово («да»)
      if (!spoke) return;
      const len = r.length();
      if (len - start < SR * 0.3 || len - live.current.len < SR * 0.12) return;
      live.current = { busy: true, len };
      const gen = done.current.gen;
      api
        .transcribe(r.slice(start, len))
        .then(
          (txt) => {
            if (rec.current !== r || gen !== done.current.gen || phrase.current.start !== start) return;
            // Пока говорите, последнее слово могло оборваться на середине («докон») — его не показываем
            const speaking = phrase.current.spoke && phrase.current.quietFrom < 0;
            const t = txt.trim();
            show(speaking ? t.replace(/\s*\S+$/, '') : t);
          },
          () => {},
        )
        .finally(() => (live.current.busy = false));
    }, 150);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.clearInterval(t);
    };
  }, [state]);

  /** Громкость пришла: полоска и поиск пауз между фразами. */
  const onLevel = (level: number, at: number) => {
    const lv = levels.current.list;
    lv.push(lv.length ? lv[lv.length - 1] * 0.35 + level * 0.65 : level);
    if (lv.length > 400) lv.splice(0, lv.length - 400);
    levels.current.at = performance.now();
    const r = rec.current;
    if (!r) return;
    const p = phrase.current;
    p.frames.push({ at, level });
    if (p.frames.length > 40) p.frames.shift();
    if (level >= QUIET) {
      // Речь — хотя бы 150 мс громкого звука подряд или вразбивку; короткий щелчок (мышь, клавиша) речью не считается
      p.loud++;
      if (p.loud >= 3) p.spoke = true;
      p.loudAt = at;
      p.quietFrom = -1;
    } else if (p.quietFrom < 0) p.quietFrom = at;
    let cut = -1;
    // Пауза после речи — режем посередине паузы
    if (p.spoke && p.quietFrom >= 0 && at - p.quietFrom >= (SR * PAUSE_MS) / 1000) cut = Math.round((p.quietFrom + at) / 2);
    // Говорят без пауз — режем по самому тихому месту последних 2 секунд
    else if (at - p.start > SR * MAX_PHRASE_S) cut = p.frames.reduce((m, f) => (f.level < m.level ? f : m), p.frames[0]).at;
    if (cut <= p.start) return;
    // Фраза без речи (долгая тишина) не распознаётся: модель выдумала бы слово из шума
    if (p.spoke) commit(r, p.start, cut);
    phrase.current = { start: cut, spoke: false, loud: 0, loudAt: 0, quietFrom: -1, frames: [] };
    live.current.len = 0;
    // Фраза ушла на чистовое распознавание — пока оно идёт, показываем её последний набросок как есть
    void done.current.chain.then(() => rec.current === r && phrase.current.start === cut && show(''));
  };

  const toggle = async () => {
    if (state === 'busy') return;
    if (state === 'rec') {
      const r = rec.current;
      rec.current = null;
      if (!r) return setState('idle');
      setState('busy');
      try {
        await r.stop();
        // Осталось распознать только последнюю фразу — если в ней была речь, и только до её конца
        // (+0,4 с): тишина и щелчок мыши в конце записи превращались в лишнее «Да.»
        const last = phrase.current;
        if (last.spoke) commit(r, last.start, Math.min(r.length(), last.loudAt + SR * 0.4));
        await done.current.chain;
        const text = done.current.text.trim();
        if (text) onText(text);
      } catch (e) {
        onError('Не удалось распознать речь: ' + (e as Error).message);
      } finally {
        setInterim('');
        setState('idle');
      }
      return;
    }
    levels.current = { list: [], at: 0 };
    phrase.current = { start: 0, spoke: false, loud: 0, loudAt: 0, quietFrom: -1, frames: [] };
    done.current = { text: '', chain: Promise.resolve(), gen: done.current.gen + 1 };
    live.current = { busy: false, len: 0 };
    setInterim('');
    try {
      rec.current = await startRecording(onLevel);
      setState('rec');
    } catch (e) {
      const name = (e as DOMException).name;
      onError(name === 'NotAllowedError' ? 'Нет доступа к микрофону' : name === 'NotFoundError' ? 'Микрофон не найден' : 'Не удалось включить микрофон');
    }
  };

  return { state, interim, levels, toggle };
}

/** Громкости для полоски (новые — в конце) и когда пришла последняя. */
type Levels = { list: number[]; at: number };

/**
 * Полоска громкости: редкие столбики плавно едут справа налево, тишина — точки.
 * Новый столбик выезжает из-за правого края, старые тают у левого. Цвет — из CSS (color).
 */
export function Waveform({ levels, active }: { levels: { current: Levels }; active: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const color = getComputedStyle(c).color;
    const STEP = 7; // расстояние между столбиками
    const PER = 50; // столбик раз в 50 мс (так приходит громкость)
    let raf = 0;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      const g = c.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      g.fillStyle = color;
      const { list, at } = levels.current;
      // Плавный сдвиг между приходами громкости
      const shift = active && at ? Math.min(1, (performance.now() - at) / PER) * STEP : 0;
      const n = Math.ceil(w / STEP) + 1;
      for (let i = 0; i < n; i++) {
        const k = list.length - 1 - i;
        const x = w - 4 - i * STEP - shift;
        if (x < -2) break;
        const v = k >= 0 ? list[k] : 0;
        const bh = Math.max(2, Math.round(v * h * 0.9));
        // Края тают: справа 12 px, слева 40 px
        const edge = Math.min(1, (w - x) / 12, (x + 2) / 40);
        g.globalAlpha = Math.max(0, edge) * (k >= 0 ? 0.9 : 0.3);
        g.beginPath();
        g.roundRect(x, Math.round((h - bh) / 2), 2, bh, 1);
        g.fill();
      }
      if (active) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [active, levels]);
  return <canvas ref={ref} className={'waveform' + (active ? '' : ' done')} aria-hidden="true" />;
}

/**
 * Микрофон: нажали — пишем, нажали ещё раз — распознаём и вставляем текст в поле.
 * Модели для голоса ещё нет — над кнопкой меню «скачать GigaAM v4».
 */
export function VoiceMic({
  state,
  onToggle,
  model,
  onModel,
  onOpenModels,
}: {
  state: DictState;
  onToggle: () => void;
  model: string | null;
  onModel: (id: string) => void;
  onOpenModels: () => void;
}) {
  const [setup, setSetup] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useDismiss(setup, () => setSetup(false), btnRef, menuRef);
  const { jobs, start, stop, discard, error } = useDownloads(undefined, (d) => {
    if (d.id !== FIRST_VOICE.id) return;
    onModel(d.id);
    setSetup(false);
  });

  return (
    <div className="mic-wrap">
      <button
        ref={btnRef}
        className={'icon-btn ctl-btn mic' + (state === 'rec' ? ' rec' : '')}
        aria-label={state === 'rec' ? 'Закончить запись' : 'Голосовой ввод'} data-tip=""
        onClick={() => (model ? onToggle() : setSetup((o) => !o))}
      >
        {state === 'busy' ? <span className="spinner" /> : <I.Mic size={18} />}
      </button>
      <Presence when={setup}>
        {() => (
          <div className="menu voice-menu" ref={menuRef}>
            <div className="menu-label">Голосовой ввод</div>
            <DownloadRow
              title={FIRST_VOICE.name}
              size={voiceSize(FIRST_VOICE)}
              desc={<VoiceDesc v={FIRST_VOICE} />}
              icon={<ModelLogo family={FIRST_VOICE.family} />}
              job={jobs[FIRST_VOICE.id]}
              onStart={() => start(FIRST_VOICE.id)}
              onStop={() => stop(FIRST_VOICE.id)}
              onCancel={() => discard(FIRST_VOICE.id)}
            />
            {error && <div className="setup-fit slow voice-menu-error">{error}</div>}
            <div className="menu-sep" />
            <button
              className="option"
              onClick={() => {
                setSetup(false);
                onOpenModels();
              }}
            >
              <span className="option-text">
                <span className="option-title">Другие модели</span>
              </span>
              <I.CaretRight size={14} className="option-go" />
            </button>
          </div>
        )}
      </Presence>
    </div>
  );
}

interface Props {
  /** Подставить текст в поле (подсказки на пустом экране); n меняется при каждом нажатии. */
  prefill?: { text: string; n: number };
  /** Новый чат: поле выше на одну пустую строку. */
  tall?: boolean;
  images: string[];
  files: AttachedFile[];
  onAddFiles: (files: File[]) => void;
  /** Открыть окно выбора файлов / папки. */
  onPickFiles: () => void;
  onPickFolder: () => void;
  onRemoveImage: (index: number) => void;
  /** Убрать файл (по имени) или целую папку (folder). */
  onRemoveFile: (name: string, folder?: string) => void;
  onSend: (text: string) => void;
  /** Пока модель отвечает: сообщение встаёт в очередь — агент получит его после текущего шага. */
  onQueue: (text: string) => void;
  /** Очередь сообщений (видна над полем, можно убрать). */
  queued: string[];
  onUnqueue: (index: number) => void;
  onStop: () => void;
  onCommand: (name: string) => void;
  streaming: boolean;
  /** Модель для голосового ввода; null — ещё не скачана, микрофон предложит её скачать. */
  voiceModel: string | null;
  onVoiceModel: (id: string) => void;
  /** «Другие модели» — страница «Модели», раздел «Для голоса». */
  onOpenVoiceModels: () => void;
  onError: (text: string) => void;
  autoFocusKey: string;
  /** Из чего состоит контекст модели (без текста черновика). */
  context: { parts: ContextPart[]; exact: boolean };
  chat: Settings['chat'];
  onChatChange: (c: Settings['chat']) => void;
  /** Свои команды — в меню «/» выше встроенных. */
  ownCommands: OwnCommand[];
  /** Модель умеет пользоваться инструментами: без них интернет ей не дать. */
  canWeb: boolean;
  /** Проект чата (рабочая папка + чаты в ней); null — обычный чат без папки. */
  project: { id: string; name: string } | null;
  /** Все проекты — для меню под полем ввода. */
  projects: { id: string; name: string; folder?: string }[];
  onProjectChange: (projectId: string | null) => void;
  /** Рабочая папка чата: из неё выбирают файлы через «@»; null — папки нет. */
  folder: string | null;
  /** Окно Windows «Выбор папки». */
  onPickWorkFolder: () => void;
  /** «Начать с нуля» — новая пустая папка. */
  onNewWorkFolder: () => void;
  /** Память о пользователе в этом чате. */
  memoryOn: boolean;
  onMemoryChange: (on: boolean) => void;
  /** Сжать контекст (нет — сейчас сжимать нечего или модель занята). */
  onCompact?: () => void;
  /** Открыть прикреплённую картинку на весь экран. */
  onOpenImage: (src: string) => void;
  onOpenFiles: (view: AttachedView) => void;
  sendKey: 'enter' | 'ctrl-enter';
  /** Название модели и размер её памяти — от сервера. */
  modelName: string;
  /** Включить другую модель: путь к файлу или id модели по API. */
  onSwitchModel: (path: string) => void;
  /** Открыть страницу «Модели». */
  onOpenModels: () => void;
  /** Чат по API: добавленные модели и та, что отвечает в этом чате. Нет — отвечает модель на компьютере. */
  /** via — через какой сервис каждая модель; нужно, только когда их несколько. */
  cloud?: { models: CloudModel[]; current?: string; via?: Record<string, string> };
  contextSize: number;
  /** Видеокарта: скорость ответа, модель выгружена, «Освободить» и «Загрузить». Нет — показывать нечего. */
  gpu?: { tps?: number; asleep: boolean; locked?: boolean; onUnload: () => Promise<void>; onWake: () => void };
}

/** Кнопка-переключатель под полем ввода с выпадающим списком вверх. */
export function Chip({
  icon,
  label,
  muted,
  tone,
  children,
}: {
  icon?: ReactNode;
  label: string;
  muted?: string;
  /** danger — красный (режим «Полный доступ»). */
  tone?: 'danger';
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  return (
    <div className="chip-wrap" ref={ref}>
      <button className={'chip' + (open ? ' open' : '') + (tone ? ' ' + tone : '')} onClick={() => setOpen((o) => !o)}>
        {icon}
        <span>{label}</span>
        {muted && <span className="chip-muted">{muted}</span>}
        <I.Caret size={12} className="chip-caret" />
      </button>
      <Presence when={open}>{() => <div className="menu chip-menu">{children(() => setOpen(false))}</div>}</Presence>
    </div>
  );
}

export function Option({
  active,
  icon,
  title,
  description,
  disabled,
  onClick,
}: {
  active: boolean;
  icon?: ReactNode;
  title: string;
  description?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button className={'option' + (active ? ' active' : '')} disabled={disabled} onClick={onClick}>
      {icon}
      <span className="option-text">
        <span className="option-title">{title}</span>
        {description && <span className="option-desc">{description}</span>}
      </span>
      {active && <I.Check size={14} className="option-check" />}
    </button>
  );
}

/** Файлы под набранное после «@»: сначала совпало начало имени, потом имя, потом путь. */
function findFiles(names: string[], query: string): string[] {
  const q = query.toLowerCase().replace(/\\/g, '/');
  if (!q) return names.slice(0, 8);
  const rank = (f: string) => {
    const low = f.toLowerCase();
    const name = low.slice(low.lastIndexOf('/') + 1);
    return name.startsWith(q) ? 0 : name.includes(q) ? 1 : low.includes(q) ? 2 : 3;
  };
  return names
    .map((f) => [f, rank(f)] as const)
    .filter(([, r]) => r < 3)
    .sort((a, b) => a[1] - b[1])
    .slice(0, 8)
    .map(([f]) => f);
}

/** Скачанные модели в меню под полем ввода. Пока список не пришёл, видна только текущая. */
function ModelList({ current, locked, onPick }: { current: string; locked?: boolean; onPick: (path: string) => void }) {
  const [info, setInfo] = useState<SetupInfo | null>(cachedModels());
  useEffect(() => {
    refreshModels().then(setInfo, () => {});
  }, []);
  const models = info?.models ?? [];
  const isCurrent = (m: { path: string; name: string }) => (info?.model ? m.path.toLowerCase() === info.model.toLowerCase() : m.name === current);
  if (!models.some(isCurrent)) return <Option active title={current} onClick={() => {}} />;
  return (
    <>
      {models.map((m) => (
        <Option
          key={m.path}
          active={isCurrent(m)}
          disabled={locked && !isCurrent(m)}
          title={m.name}
          onClick={() => !isCurrent(m) && onPick(m.path)}
        />
      ))}
    </>
  );
}

/** Меню проекта: недавние проекты (папки), «Открыть папку», «Начать с нуля». */
function ProjectMenu({
  projects,
  current,
  onPick,
  onOpen,
  onNew,
}: {
  projects: { id: string; name: string; folder?: string }[];
  current: string | null;
  onPick: (id: string | null) => void;
  onOpen: () => void;
  onNew: () => void;
}) {
  const recent = projects.slice(0, 6);
  return (
    <div className="pmenu">
      {recent.length > 0 && (
        <>
          <div className="menu-label">Проекты</div>
          {recent.map((pr) => (
            <button key={pr.id} className="pmenu-item" onClick={() => onPick(pr.id)}>
              {pr.folder ? <I.Folder size={16} /> : <I.Projects size={16} />}
              <span className="pmenu-name">{pr.name}</span>
              {current === pr.id && <I.Check size={14} className="option-check" />}
            </button>
          ))}
          <div className="menu-sep" />
        </>
      )}
      <button className="pmenu-item" onClick={onOpen}>
        <I.WorkFolder size={16} />
        <span className="pmenu-name">Открыть папку</span>
      </button>
      <button className="pmenu-item" onClick={onNew}>
        <I.NewFolder size={16} />
        <span className="pmenu-name">Начать с нуля</span>
      </button>
      {current && (
        <button className="pmenu-item" onClick={() => onPick(null)}>
          <I.Close size={16} />
          <span className="pmenu-name">Без проекта</span>
        </button>
      )}
    </div>
  );
}

const PART_COLOR: Record<ContextPart['id'], string> = {
  rules: 'var(--ctx-rules)',
  project: 'color-mix(in srgb, var(--ctx-rules) 45%, var(--ctx-profile))',
  profile: 'var(--ctx-profile)',
  memory: 'var(--ctx-memory)',
  summary: 'var(--ctx-summary)',
  messages: 'var(--ctx-messages)',
  attachments: 'var(--ctx-attachments)',
};

const fmtK = (n: number) => (n >= 10_000 ? `${(n / 1000).toFixed(1).replace('.', ',')} тыс.` : n.toLocaleString('ru-RU'));
const fmtPct = (x: number) => `${(x * 100).toFixed(x > 0 && x < 0.1 ? 1 : 0).replace('.', ',')} %`;

/** Полоска заполненности и подробное окно: что именно занимает память модели. */
function ContextMeter({ parts, size, onCompact }: { parts: ContextPart[]; size: number; onCompact?: () => void }) {
  const used = parts.reduce((s, x) => s + x.tokens, 0);
  const pct = Math.min(1, used / size);
  const free = Math.max(0, size - used);
  const level = pct > 0.9 ? 'danger' : pct > 0.7 ? 'warn' : '';
  const shown = parts.filter((x) => x.tokens > 0);
  // Окно открывается нажатием (не наведением): мышь, идущая к микрофону, его не задевает
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  return (
    <div
      ref={ref}
      className={'context-meter ' + level + (open ? ' open' : '')}
      tabIndex={0}
      role="button"
      aria-expanded={open}
      aria-label={`Контекст занят на ${Math.round(pct * 100)} %`}
      data-tip={`Контекст: ${fmtK(used)} / ${fmtK(size)} (${Math.round(pct * 100)}%)`}
      onClick={(e) => !(e.target as HTMLElement).closest('.context-pop') && setOpen((o) => !o)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOpen((o) => !o))}
    >
      <span className="context-track">
        <span className="context-fill" style={{ width: `${pct * 100}%` }} />
      </span>
      <div className="context-pop">
        <div className="ctx-title">Контекст</div>
        <div className="ctx-sub">
          <span className="ctx-used">Использовано: {fmtPct(pct)}</span>
          <span className="ctx-total">
            {fmtK(used)} / {fmtK(size)}
          </span>
        </div>
        <div className="ctx-bar">
          {shown.map((x) => (
            <div key={x.id} style={{ width: `${(x.tokens / size) * 100}%`, background: PART_COLOR[x.id] }} />
          ))}
        </div>
        <div className="ctx-rows">
          {shown.map((x) => (
            <div key={x.id} className="ctx-row">
              <span className="ctx-dot" style={{ background: PART_COLOR[x.id] }} />
              <span className="ctx-label">{x.label}</span>
              <span className="ctx-num">{fmtK(x.tokens)}</span>
              <span className="ctx-pct">{fmtPct(x.tokens / size)}</span>
            </div>
          ))}
          <div className="ctx-row free">
            <span className="ctx-dot" />
            <span className="ctx-label">Свободно</span>
            <span className="ctx-num">{fmtK(free)}</span>
            <span className="ctx-pct">{fmtPct(free / size)}</span>
          </div>
        </div>
        {onCompact && (
          <button className="btn small ctx-compact" onClick={onCompact}>
            <I.Compress size={14} />
            Сжать контекст
          </button>
        )}
      </div>
    </div>
  );
}

/** Для какой модели уже подтянут список: меню модели открывается сразу, без задержки. */
let modelsFor = '';

export function Composer(p: Props) {
  useEffect(() => {
    if (!p.modelName || modelsFor === p.modelName) return;
    modelsFor = p.modelName;
    refreshModels().catch(() => {});
  }, [p.modelName]);
  const [text, setText] = useState('');
  const [plusOpen, setPlusOpen] = useState(false);
  const [gpuOpen, setGpuOpen] = useState(false);
  // Свободная видеопамять известна заранее: меню модели открывается сразу целиком
  useEffect(() => void refreshGpu(), []);
  const [cmdSel, setCmdSel] = useState(0);
  const [cmdDismissed, setCmdDismissed] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  /** Распознанная речь — туда, где стоит курсор, с пробелами по краям. */
  const insertText = (t: string) => {
    const el = ta.current;
    setText((prev) => {
      const a = el && document.activeElement === el ? el.selectionStart : prev.length;
      const b = el && document.activeElement === el ? el.selectionEnd : prev.length;
      const before = prev.slice(0, a);
      const after = prev.slice(b);
      return before + (before && !/\s$/.test(before) ? ' ' : '') + t + (after && !/^\s/.test(after) ? ' ' : '') + after;
    });
    el?.focus();
  };
  // Подсказка с пустого экрана: текст в поле, курсор в конец — дописать своё
  const fill = (t: string) => {
    setText(t);
    requestAnimationFrame(() => {
      const el = ta.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      el.scrollTop = el.scrollHeight;
    });
  };
  useEffect(() => {
    if (p.prefill) fill(p.prefill.text);
  }, [p.prefill]);
  const dict = useDictation(insertText, p.onError);
  const dictating = dict.state !== 'idle';
  // Запись закончилась — курсор обратно в поле, к вставленному тексту
  const wasDictating = useRef(false);
  useEffect(() => {
    if (wasDictating.current && !dictating) ta.current?.focus();
    wasDictating.current = dictating;
  }, [dictating]);
  const plusBtnRef = useRef<HTMLButtonElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);

  const hasAttachments = p.images.length > 0 || p.files.length > 0;
  const canSend = !p.streaming && (text.trim().length > 0 || hasAttachments);

  // ---- Слеш-команды ----
  const slashMatch = /^\/(\S*)$/.exec(text);
  // Сначала свои — строками, под ними встроенные — двумя колонками по cmdRows строк
  const [ownFound, builtIn] = useMemo(() => {
    const found = (list: (SlashCommand & { text?: string })[]) => (slashMatch ? list.filter((c) => c.name.startsWith(slashMatch[1].toLowerCase())) : []);
    return [found([...p.ownCommands.map((c) => ({ ...c, description: c.text })), NEW_COMMAND]), found(COMMANDS)];
  }, [slashMatch?.[1], p.ownCommands]);
  const commands = [...ownFound, ...builtIn];
  const cmdRows = Math.ceil(builtIn.length / 2);
  const cmdOpen = !!slashMatch && !cmdDismissed && commands.length > 0;
  useEffect(() => setCmdSel(0), [slashMatch?.[1]]);

  // ---- Файл через «@» ----
  const [caret, setCaret] = useState(0);
  const atMatch = p.folder && !slashMatch ? /(?:^|\s)@([^\s@"]*)$/.exec(text.slice(0, caret)) : null;
  const atQuery = atMatch?.[1];
  const [names, setNames] = useState<string[]>([]);
  // Список — заново при каждом «@»: агент мог создать новые файлы
  useEffect(() => {
    if (atQuery === undefined || !p.folder) return;
    let off = false;
    api.folderFiles(p.folder).then((l) => !off && setNames(l), () => !off && setNames([]));
    return () => {
      off = true;
    };
  }, [atQuery === undefined, p.folder]);
  const atFiles = useMemo(() => (atQuery === undefined ? [] : findFiles(names, atQuery)), [names, atQuery]);
  const atOpen = !!atMatch && !cmdDismissed && atFiles.length > 0;
  const [atSel, setAtSel] = useState(0);
  useEffect(() => setAtSel(0), [atQuery]);
  const pickFile = (file: string) => {
    const from = caret - atQuery!.length;
    const name = (/\s/.test(file) ? `"${file}"` : file) + ' ';
    const next = text.slice(0, from) + name + text.slice(caret).replace(/^ /, '');
    setText(next);
    setCaret(from + name.length);
    requestAnimationFrame(() => {
      ta.current?.focus();
      ta.current?.setSelectionRange(from + name.length, from + name.length);
    });
  };

  const runCommand = (c: SlashCommand & { text?: string }) => {
    // Своя — текст в поле, курсор под ним: дописать своё или сразу отправить
    if (c.text) return fill(c.text + '\n\n');
    setText('');
    p.onCommand(c.name);
  };

  // Высота поля подстраивается под текст; полоса прокрутки — только если текст не влезает.
  // До отрисовки и раньше плавной смены высоты ниже — иначе в конце был бы рывок
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    // Не выше 12 строк (и трети окна) — дальше прокрутка
    const max = Math.min(240, window.innerHeight * 0.3);
    el.style.height = Math.min(el.scrollHeight, max) + 'px';
    el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
  }, [text, dictating, p.tall]);
  // Высота поля меняется плавно (запись ↔ текст, строка «Слушаю…»): кнопки внизу стоят, поле растёт вверх
  const boxRef = useRef<HTMLDivElement>(null);
  const boxH = useRef(0);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    boxH.current = el.offsetHeight;
    const ro = new ResizeObserver(() => (boxH.current = el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const from = boxH.current;
    const to = el.offsetHeight;
    if (!from || Math.abs(from - to) < 2) return;
    // overflow: hidden — только на время анимации, иначе обрезались бы меню над кнопками
    el.animate(
      [
        { height: from + 'px', overflow: 'hidden' },
        { height: to + 'px', overflow: 'hidden' },
      ],
      { duration: 220, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' },
    );
  }, [dictating, dict.interim]);

  useEffect(() => {
    ta.current?.focus();
  }, [p.autoFocusKey]);


  useDismiss(plusOpen, () => setPlusOpen(false), plusBtnRef, plusMenuRef);

  const send = () => {
    // Модель ещё отвечает — не обрываем, а ставим сообщение в очередь
    if (p.streaming && text.trim()) {
      p.onQueue(expandCommand(text.trim(), p.ownCommands));
      setText('');
      return;
    }
    if (!canSend) return;
    p.onSend(expandCommand(text.trim(), p.ownCommands));
    setText('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (cmdOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setCmdSel((s) => (s + 1) % commands.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setCmdSel((s) => (s - 1 + commands.length) % commands.length);
        return;
      }
      // Влево и вправо — в соседнюю колонку, если там есть команда
      const side = cmdSel + (e.key === 'ArrowRight' ? cmdRows : e.key === 'ArrowLeft' ? -cmdRows : 0);
      if (side !== cmdSel && cmdSel >= ownFound.length && side >= ownFound.length && side < commands.length) {
        e.preventDefault();
        setCmdSel(side);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        runCommand(commands[cmdSel]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setCmdDismissed(true);
        return;
      }
    }
    if (atOpen) {
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (step || e.key === 'Enter' || e.key === 'Tab' || e.key === 'Escape') {
        e.preventDefault();
        if (step) setAtSel((s) => (s + step + atFiles.length) % atFiles.length);
        else if (e.key === 'Escape') setCmdDismissed(true);
        else pickFile(atFiles[atSel] ?? atFiles[0]);
        return;
      }
    }
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (p.sendKey === 'enter' || ctrl) {
      e.preventDefault();
      send();
    }
  };

  // Файлы из папок показываем одной «плашкой» на папку
  const slashItem = (c: SlashCommand & { text?: string }, i: number) => (
    <button
      key={(c.text ? 'own:' : '') + c.name}
      ref={i === cmdSel ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
      className={'slash-item' + (i === cmdSel ? ' selected' : '')}
      onMouseMove={() => i !== cmdSel && setCmdSel(i)}
      onMouseDown={(e) => {
        e.preventDefault();
        runCommand(c);
      }}
    >
      <span className="slash-name">/{c.name}</span>
      <span className="slash-desc">{c.description}</span>
    </button>
  );

  const looseFiles = p.files.filter((f) => !f.folder);
  const folders = [...new Set(p.files.filter((f) => f.folder).map((f) => f.folder!))].map((name) => {
    const list = p.files.filter((f) => f.folder === name);
    return { name, count: list.length, size: list.reduce((s, f) => s + f.size, 0) };
  });

  return (
    <div className="composer-wrap">
      <div className="composer-box">
        {cmdOpen && (
          <div
            className="slash-menu"
            // На пустом экране поле стоит посередине: меню не выше свободного места над ним
            ref={(el) => {
              if (el) el.style.maxHeight = Math.min(420, el.parentElement!.getBoundingClientRect().top - 24) + 'px';
            }}
          >
            {ownFound.length > 0 && <div className="menu-label">Свои команды</div>}
            {ownFound.map(slashItem)}
            {builtIn.length > 0 && <div className="menu-label">Команды</div>}
            <div className="slash-cols" style={{ '--rows': cmdRows } as CSSProperties}>
              {builtIn.map((c, i) => slashItem(c, ownFound.length + i))}
            </div>
          </div>
        )}

        {atOpen && (
          <div
            className="slash-menu"
            ref={(el) => {
              if (el) el.style.maxHeight = Math.min(420, el.parentElement!.getBoundingClientRect().top - 24) + 'px';
            }}
          >
            <div className="menu-label">Файлы</div>
            {atFiles.map((f, i) => {
              const cut = f.lastIndexOf('/') + 1;
              return (
                <button
                  key={f}
                  className={'slash-item file' + (i === atSel ? ' selected' : '')}
                  onMouseMove={() => i !== atSel && setAtSel(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pickFile(f);
                  }}
                >
                  <I.File size={16} />
                  <span className="file-name">{f.slice(cut)}</span>
                  {cut > 0 && <span className="slash-desc">{f.slice(0, cut - 1)}</span>}
                </button>
              );
            })}
          </div>
        )}

        <Presence when={plusOpen}>{() => (
          <div className="menu plus-menu" ref={plusMenuRef}>
            <button
              onClick={() => {
                setPlusOpen(false);
                p.onPickFiles();
              }}
            >
              <I.Attach size={16} /> Добавить файлы или фото <kbd>Ctrl+U</kbd>
            </button>
            <button
              onClick={() => {
                setPlusOpen(false);
                p.onPickFolder();
              }}
            >
              <I.AddFolder size={16} /> Добавить папку
            </button>
            <button
              onClick={() => {
                setPlusOpen(false);
                setText('/');
                setCmdDismissed(false);
                ta.current?.focus();
              }}
            >
              <I.Commands size={16} /> Слеш-команды
            </button>
          </div>
        )}</Presence>

        <div className="composer" ref={boxRef}>
          {hasAttachments && (
            <div className="composer-attachments">
              {p.images.map((src, i) => (
                <div key={'i' + i} className="attach-thumb">
                  <img src={src} alt="" aria-label="Открыть" onClick={() => p.onOpenImage(src)} />
                  <button className="attach-remove" aria-label="Убрать" onClick={() => p.onRemoveImage(i)}>
                    <I.Close size={12} />
                  </button>
                </div>
              ))}
              {folders.map((f) => (
                <div key={'d' + f.name} className="attach-chip">
                  <button className="attach-open" aria-label={`Открыть «${f.name}»`} onClick={() => p.onOpenFiles({ name: f.name, files: p.files.filter((x) => x.folder === f.name), folder: true })} />
                  <span className="attach-chip-icon">
                    <I.Folder size={16} />
                  </span>
                  <div className="attach-chip-text">
                    <div className="attach-chip-name">{f.name}</div>
                    <div className="attach-chip-meta">
                      {plural(f.count, 'файл', 'файла', 'файлов')} · {formatBytes(f.size)}
                    </div>
                  </div>
                  <button className="attach-remove" aria-label="Убрать" onClick={() => p.onRemoveFile('', f.name)}>
                    <I.Close size={12} />
                  </button>
                </div>
              ))}
              {looseFiles.map((f) => (
                <div key={'f' + f.name} className="attach-chip">
                  <button className="attach-open" aria-label={`Открыть «${f.name}»`} onClick={() => p.onOpenFiles({ name: f.name, files: [f] })} />
                  <span className="attach-chip-icon">
                    <I.FileKind name={f.name} size={16} />
                  </span>
                  <div className="attach-chip-text">
                    <div className="attach-chip-name">{f.name}</div>
                    <div className="attach-chip-meta">{formatBytes(f.size)}</div>
                  </div>
                  <button className="attach-remove" aria-label="Убрать" onClick={() => p.onRemoveFile(f.name)}>
                    <I.Close size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {/* Очередь: написали, пока модель отвечает — уйдёт после текущего шага */}
          {p.queued.length > 0 && (
            <div className="queued">
              {p.queued.map((q, i) => (
                <div key={i} className="queued-item">
                  <span className="queued-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="queued-text">{q}</span>
                  <button className="icon-btn small" aria-label="Убрать из очереди" onClick={() => p.onUnqueue(i)}>
                    <I.Close size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {/* Сверху текст на всю ширину, снизу строка кнопок */}
          <div className="composer-input">
            {/* Голос: уже написанное и распознанное по ходу речи (курсивом); пока ничего — «Слушаю…» */}
            {dictating && (
              <div className="dictation-text">
                {text}
                {text && ' '}
                {dict.interim ? <em>{dict.interim}</em> : <em className="listening">Слушаю…</em>}
              </div>
            )}
            <textarea
              ref={ta}
              rows={1}
              hidden={dictating}
              value={text}
              placeholder={p.folder ? 'Напишите сообщение, «/» для команд, «@» для файлов' : 'Напишите сообщение или «/» для команд'}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              onChange={(e) => {
                setText(e.target.value);
                setCaret(e.target.selectionStart);
                setCmdDismissed(false);
              }}
              onKeyDown={onKeyDown}
              onPaste={(e) => {
                const files = [...e.clipboardData.files];
                if (files.length) {
                  e.preventDefault();
                  p.onAddFiles(files);
                }
              }}
            />
          </div>
          <div className="composer-row">
            <button
              ref={plusBtnRef}
              className={'icon-btn' + (plusOpen ? ' pressed' : '')}
              aria-label="Добавить" data-tip=""
              onClick={() => setPlusOpen((o) => !o)}
            >
              <I.Plus size={18} className="plus-icon" />
            </button>
            {/* Посередине — пусто, а пока говорите — полоска громкости */}
            {dictating ? <Waveform levels={dict.levels} active={dict.state === 'rec'} /> : <div className="composer-spacer" />}
            <VoiceMic
              state={dict.state}
              onToggle={dict.toggle}
              model={p.voiceModel}
              onModel={p.onVoiceModel}
              onOpenModels={p.onOpenVoiceModels}
            />
            {/* «Отправить» (↵) или «стоп» (■). Модель отвечает, а в поле есть текст — кнопка отправляет его в очередь */}
            {p.streaming && !text.trim() ? (
              <button className="icon-btn ctl-btn stop" aria-label="Остановить ответ" onClick={p.onStop}>
                <I.Stop size={16} emphasis="fill" />
              </button>
            ) : (
              <button
                className={'icon-btn ctl-btn send' + (canSend || (p.streaming && text.trim()) ? ' ready' : '')}
                aria-label={p.streaming ? 'Отправить, когда агент закончит шаг' : 'Отправить'}
                disabled={!canSend && !(p.streaming && text.trim())}
                onClick={send}
              >
                <I.Enter size={18} />
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="composer-toolbar">
        <Chip
          icon={p.project ? <I.WorkFolder size={16} /> : <I.Folder size={16} />}
          label={p.project ? p.project.name : 'Без проекта'}
        >
          {(close) =>
            p.streaming ? (
              <div className="chip-note">Проект можно сменить, когда модель закончит.</div>
            ) : (
              <ProjectMenu
                projects={p.projects}
                current={p.project?.id ?? null}
                onPick={(id) => {
                  p.onProjectChange(id);
                  close();
                }}
                onOpen={() => {
                  close();
                  p.onPickWorkFolder();
                }}
                onNew={() => {
                  close();
                  p.onNewWorkFolder();
                }}
              />
            )
          }
        </Chip>
        <div className="composer-spacer" />
        <Chip
          label={p.modelName}
          muted={REASONING_LEVELS.find((l) => l.id === p.chat.reasoning)?.label}
        >
          {(close) => (
            <>
              {p.cloud ? (
                p.cloud.models.map((m) => (
                  <Option
                    key={m.id}
                    active={m.id === p.cloud?.current}
                    disabled={p.streaming && m.id !== p.cloud?.current}
                    title={m.name}
                    description={p.cloud?.via?.[m.service]}
                    onClick={() => {
                      close();
                      if (m.id !== p.cloud?.current) p.onSwitchModel(m.id);
                    }}
                  />
                ))
              ) : (
                <ModelList
                  current={p.modelName}
                  locked={p.streaming}
                  onPick={(path) => {
                    close();
                    p.onSwitchModel(path);
                  }}
                />
              )}
              {(!p.cloud || p.cloud.models.length > 0) && <div className="menu-sep" />}
              {REASONING_LEVELS.map((l) => (
                <Option
                  key={l.id}
                  active={p.chat.reasoning === l.id}
                  title={l.label}
                  onClick={() => {
                    p.onChatChange({ ...p.chat, reasoning: l.id });
                    close();
                  }}
                />
              ))}
              <div className="menu-sep" />
              {p.gpu && (
                <GpuRow
                  onOpen={() => {
                    close();
                    setGpuOpen(true);
                  }}
                />
              )}
              <button
                className="option"
                onClick={() => {
                  close();
                  p.onOpenModels();
                }}
              >
                <span className="option-text">
                  <span className="option-title">Другие модели</span>
                </span>
                <I.CaretRight size={14} className="option-go" />
              </button>
            </>
          )}
        </Chip>
        <button
          className="memory-btn"
          role="switch"
          aria-label="Память"
          data-tip={p.memoryOn ? 'Память о вас: включена' : 'Память о вас: выключена'}
          aria-checked={p.memoryOn}
          disabled={p.streaming}
          onClick={() => p.onMemoryChange(!p.memoryOn)}
        >
          <I.SlashToggle icon="brain" off={!p.memoryOn} />
        </button>
        {p.canWeb && (
          <button
            className="memory-btn web-btn"
            role="switch"
            aria-label="Интернет"
            data-tip={p.chat.web ? 'Интернет: включён' : 'Интернет: выключен'}
            aria-checked={p.chat.web}
            onClick={() => p.onChatChange({ ...p.chat, web: !p.chat.web })}
          >
            <I.SlashToggle icon="globe" off={!p.chat.web} />
          </button>
        )}
        {p.gpu && <GpuPop {...p.gpu} open={gpuOpen} onClose={() => setGpuOpen(false)} />}
        <ContextMeter parts={p.context.parts} size={p.contextSize} onCompact={p.onCompact} />
      </div>
    </div>
  );
}
