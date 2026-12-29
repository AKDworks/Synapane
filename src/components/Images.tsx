import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import * as I from '../icons';
import { api, MAX_EDIT_IMAGES, type GalleryImage, type ImageJob, type ImageModel, type ImageShape, type StoredChat, type StoredMessage } from '../api';
import { copyImage, makeTitle, prepareEdit, uid, type EditSource } from '../utils';
import { IMAGE_STYLES, type ImageStyle } from '../imageStyles';
import { DrawingCard, imageBox } from './ImageDrawing';
import { Lightbox, Presence, useSlidingThumb } from './Overlays';
import { gb, useDownloads } from './SetupWizard';
import { CopyButton } from './Message';
import { ModelLogo } from './ModelLogo';
import { askNotify, notify } from '../notify';
import { Chip, Option, useDictation, VoiceMic, Waveform } from './Composer';

/** Таблетки под полем: основные стили, кроме Логотипа (он в сетке), и «Другие» — ко всем стилям. */
const MAIN = IMAGE_STYLES.filter((s) => s.main && s.id !== 'logo');

/**
 * Форма — сама: просят вертикальную (портрет, обои на телефон, постер) или горизонтальную (пейзаж, баннер,
 * обои на рабочий стол) — такую и рисуем; иначе берём форму, которая лучше подходит выбранному стилю.
 */
const PORTRAIT = /вертикальн|портрет|в полный рост|на телефон|для телефона|сторис|постер|плакат|афиш|обложк[ау] книг|portrait|vertical|poster/i;
const LANDSCAPE =
  /горизонтальн|пейзаж|панорам|баннер|рабочий стол|для компьютера|обложк[ау] (для )?(видео|ютуб)|широк|landscape|horizontal|banner|panorama|wallpaper/i;
function autoShape(text: string, style: ImageStyle | null): ImageShape {
  if (PORTRAIT.test(text)) return 'portrait';
  if (LANDSCAPE.test(text)) return 'landscape';
  return style?.shape ?? 'square';
}

/** Один «ход» чата рисования: ваше описание (и стиль) и то, что нарисовалось. */
interface Turn {
  key: string;
  text: string;
  styleId?: string;
  shape: ImageShape;
  /** Правка: что меняли (копии поменьше) и отношение сторон первой картинки — у результата оно такое же. */
  sources?: string[];
  ratio?: number;
  job?: ImageJob;
  error?: string;
}

/** Место под картинку: правка повторяет пропорции исходной. */
const turnBox = (t: Turn): CSSProperties =>
  t.ratio ? { width: `min(${t.ratio > 1.15 ? 420 : 280}px, 100%)`, aspectRatio: String(t.ratio) } : imageBox(t.shape);

/** Чат рисования хранится как обычный чат (kind: 'images') — он виден в истории слева. */
interface Thread {
  id: string;
  title: string;
  createdAt: number;
  turns: Turn[];
}
/** Чат рисования живёт и после ухода со страницы: вернулись — он на месте, рисование продолжается. */
let saved: Thread | null = null;

/** Чат удалили из истории: если он открыт на странице — забываем его. true — был открыт. */
export function forgetImagesChat(id: string): boolean {
  if (saved?.id !== id) return false;
  saved = null;
  return true;
}

/** Ход → два сообщения: ваше описание и ответ с вызовом draw_image (так же их хранит обычный чат). */
function toChat(t: Thread): StoredChat {
  const messages: StoredMessage[] = t.turns.flatMap((x) => {
    const st = x.job?.state;
    const status = x.error ? 'error' : st === 'done' ? 'done' : st === 'running' || !x.job ? 'running' : 'stopped';
    const at = parseInt(x.key, 36) || Date.now();
    return [
      { id: x.key + 'u', role: 'user', content: x.text, createdAt: at, ...(x.styleId ? { imageStyle: x.styleId } : {}), ...(x.sources ? { images: x.sources } : {}) },
      {
        id: x.key + 'a',
        role: 'assistant',
        content: '',
        createdAt: at,
        steps: [
          {
            content: '',
            calls: [
              {
                id: x.key + 'c',
                name: 'draw_image',
                arguments: JSON.stringify({ prompt: x.text, shape: x.shape, ratio: x.ratio }),
                status,
                output: x.error,
                info: { image: x.job?.image?.id, imageModel: x.job?.image?.model, job: x.job?.id },
              },
            ],
          },
        ],
      },
    ] as StoredMessage[];
  });
  return { id: t.id, title: t.title, kind: 'images', createdAt: t.createdAt, updatedAt: Date.now(), messages };
}

/** Сохранённый чат → ходы. Рисование, которое шло, когда окно закрыли, — проверим по id задания. */
function fromChat(c: StoredChat): Thread {
  const turns: Turn[] = [];
  for (let i = 0; i < c.messages.length; i++) {
    const u = c.messages[i];
    if (u.role !== 'user') continue;
    const call = c.messages[i + 1]?.steps?.[0]?.calls[0];
    let shape: ImageShape = 'square';
    let ratio: number | undefined;
    try {
      ({ shape = 'square', ratio } = JSON.parse(call?.arguments ?? '{}') as { shape?: ImageShape; ratio?: number });
    } catch {
      // старый формат — квадрат
    }
    const info = call?.info ?? {};
    const job: ImageJob | undefined = info.job
      ? {
          id: info.job,
          state: call?.status === 'done' ? 'done' : call?.status === 'running' ? 'running' : call?.status === 'error' ? 'error' : 'cancelled',
          stage: 'drawing',
          image: info.image ? { id: info.image, prompt: u.content, model: info.imageModel ?? '', width: 0, height: 0, createdAt: u.createdAt } : undefined,
        }
      : undefined;
    turns.push({ key: u.id.replace(/u$/, ''), text: u.content, styleId: u.imageStyle, shape, ratio, sources: u.images?.length ? u.images : undefined, job, error: call?.status === 'error' ? call.output : undefined });
  }
  return { id: c.id, title: c.title, createdAt: c.createdAt, turns };
}

/**
 * Страница «Изображения» — как стартовый экран чата: «Что нарисуем?», поле ввода, ряд стилей
 * и ниже ваши изображения ровной сеткой. Модель чата на время рисования выгружается, если нужно.
 */
/** Описание, которое ждёт, пока на странице «Модели» качают переводчик. */
let kept = '';

export function ImagesPage({
  translator,
  onOpenTranslators,
  model,
  onModel,
  attachRef,
  onOpenModels,
  open,
  onSaved,
  onCurrent,
  titleOf,
  voiceModel,
  onVoiceModel,
  onOpenVoiceModels,
  onVoiceError,
}: {
  /** Выбранная модель для картинок; null — ещё не скачана. */
  model: string | null;
  onModel: (id: string) => void;
  /** Сюда окно отдаёт картинки, которые перетащили или вставили, пока открыта эта страница. */
  attachRef: RefObject<((f: File[]) => void) | null>;
  onOpenModels: () => void;
  /** Выбранная модель перевода; null — ещё не скачана. */
  translator: string | null;
  onOpenTranslators: () => void;
  /** Открыть этот чат рисования (нажали на него в истории слева). */
  open: StoredChat | null;
  /** Чат сохранён — список слева надо обновить. */
  onSaved: () => void;
  /** Какой чат рисования сейчас на экране (null — главная). */
  onCurrent: (id: string | null) => void;
  /** Название чата из истории слева: его могли переименовать. */
  titleOf: (id: string) => string | undefined;
  /** Голосовой ввод — как в поле чата. */
  voiceModel: string | null;
  onVoiceModel: (id: string) => void;
  onOpenVoiceModels: () => void;
  onVoiceError: (text: string) => void;
}) {
  const [list, setList] = useState<GalleryImage[] | null>(null);
  const [text, setText] = useState(kept);
  useEffect(() => void (kept = ''), []);
  const [style, setStyle] = useState<ImageStyle | null>(null);
  const [current, setCurrent] = useState<Thread | null>(saved);
  const thread = current?.turns ?? [];
  const threadRef = useRef(current);
  /** Меняем чат — и в памяти страницы (на случай ухода и возврата). */
  const setThreadAll = (t: Thread | null) => {
    threadRef.current = t;
    saved = t;
    setCurrent(t);
  };
  const setThread = (fn: (t: Turn[]) => Turn[]) => {
    if (threadRef.current) setThreadAll({ ...threadRef.current, turns: fn(threadRef.current.turns) });
  };
  // Переименовали в истории слева — то же название в шапке и при следующем сохранении
  const named = current ? titleOf(current.id) : undefined;
  useEffect(() => {
    const t = threadRef.current;
    if (named && t && t.id === current?.id && t.title !== named) setThreadAll({ ...t, title: named });
  }, [named, current?.id]);
  /** Сохранить чат рисования (виден в истории слева). */
  const persist = () => {
    const t = threadRef.current;
    if (!t?.turns.length) return;
    api.saveChat(toChat(t)).then(
      () => onSaved(),
      () => {},
    );
  };
  const patchTurn = (key: string, patch: Partial<Turn>) => setThread((t) => t.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const busy = thread.some((t) => t.job?.state === 'running');
  const bottom = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  /** Изображения, которые удалили из галереи, — в чате вместо них надпись. */
  const [gone, setGone] = useState<Set<string>>(new Set());
  /** Открытое во весь экран изображение. */
  const [viewing, setViewing] = useState<{ src: string; model?: string | true } | null>(null);
  /** Что внизу: ещё стили примерами или свои изображения. */
  const [below, setBelow] = useState<'styles' | 'mine'>('styles');
  /** Чат рисования или стартовый экран (со стилями / моими изображениями). */
  // Открыли страницу — главная; чат — только когда его выбрали в истории слева
  const [mode, setMode] = useState<'home' | 'chat'>(open ? 'chat' : 'home');
  // Какой чат сейчас на экране (подсветка в истории слева); на главной — никакой.
  // Рисование, которое идёт в фоне, подсветку не меняет
  const shownId = mode === 'chat' ? (current?.id ?? null) : null;
  const shownRef = useRef(shownId);
  shownRef.current = shownId;
  useEffect(() => onCurrent(shownId), [shownId]);
  const grid = useRef<HTMLDivElement>(null);
  const belowRef = useSlidingThumb<HTMLDivElement>(below);
  const box = useRef<HTMLTextAreaElement>(null);
  // Голос: распознанный текст дописывается в поле
  const dict = useDictation((t) => {
    setText((prev) => (prev.trim() ? prev.replace(/\s*$/, ' ') + t : t));
    requestAnimationFrame(() => box.current?.focus());
  }, onVoiceError);
  const dictating = dict.state !== 'idle';

  // ---------- Перевод описания ----------
  const [translating, setTranslating] = useState(false);
  /** Последний перевод: пока его не правили, русский текст можно вернуть. */
  const [before, setBefore] = useState<{ ru: string; en: string } | null>(null);
  const russian = /[а-яё]/i.test(text);
  const undo = !!text && before?.en === text;
  const toEnglish = async () => {
    if (!translator) {
      // Переводчик ещё не скачан: открываем его в «Моделях», текст дождётся
      kept = text;
      return onOpenTranslators();
    }
    setTranslating(true);
    try {
      const en = await api.translate(text);
      setBefore({ ru: text, en });
      setText(en);
      requestAnimationFrame(() => box.current?.focus());
    } catch (e) {
      onVoiceError((e as Error).message);
    } finally {
      setTranslating(false);
    }
  };

  // ---------- Правка готовой картинки ----------
  /** Картинки для правки по порядку: первая — основная, из остальных можно взять человека или предмет. */
  const [sources, setSources] = useState<EditSource[]>([]);
  const editing = sources.length > 0;
  const file = useRef<HTMLInputElement>(null);
  const [models, setModels] = useState<ImageModel[]>([]);
  const loadModels = () => api.getImageModels().then(setModels, () => {});
  useEffect(() => void loadModels(), []);
  const { jobs, start, error: dlError } = useDownloads(undefined, () => void loadModels());
  const cur = models.find((m) => m.id === model);
  /** Другая скачанная модель, которая умеет править. */
  const editor = models.find((m) => m.edit && m.path);
  const canEdit = !!cur?.edit && !cur.editMissingMb;
  const ready = !!text.trim() && !busy && (!editing || canEdit);
  /** Добавить картинки для правки. */
  const attach = async (files: File[]) => {
    try {
      const next = await Promise.all(files.slice(0, MAX_EDIT_IMAGES).map(prepareEdit));
      auto.current = null;
      if (sources.length + files.length > MAX_EDIT_IMAGES) onVoiceError(`Для правки можно приложить не больше ${MAX_EDIT_IMAGES} картинок.`);
      setSources((s) => [...s, ...next].slice(0, MAX_EDIT_IMAGES));
      requestAnimationFrame(() => box.current?.focus());
    } catch {
      onVoiceError('Не получилось открыть картинку.');
    }
  };
  /**
   * Следующая просьба в чате — про последнюю картинку, поэтому она сама встаёт в поле ввода
   * (если модель умеет править). Убрали её крестиком — нарисуется новая с нуля.
   */
  const auto = useRef<string | null>(null);
  const lastImage = busy ? undefined : [...thread].reverse().find((t) => t.job?.state === 'done' && t.job.image && !gone.has(t.job.image.id))?.job?.image?.id;
  useEffect(() => {
    if (mode !== 'chat' || !canEdit) {
      // Ушли из чата или включили модель, которая не правит: приложенное само — убираем
      if (auto.current) setSources([]);
      auto.current = null;
      return;
    }
    if (!lastImage) return;
    let left = false;
    prepareEdit(api.imageUrl(lastImage)).then(
      (next) => {
        if (left) return;
        setSources((s) => {
          if (s.length && !auto.current) return s;
          auto.current = lastImage;
          return [next];
        });
        // Поле подросло на приложенную картинку — не даём ему закрыть готовую
        setTimeout(toEnd, 60);
      },
      () => {},
    );
    return () => void (left = true);
  }, [mode, canEdit, lastImage, current?.id]);
  /** «Изменить» у нарисованной: правим именно её. */
  const editImage = async (id: string) => {
    try {
      auto.current = null;
      setSources([await prepareEdit(api.imageUrl(id))]);
      requestAnimationFrame(() => box.current?.focus());
    } catch {
      onVoiceError('Не получилось открыть картинку.');
    }
  };
  /** «Изменить» у своего изображения в галерее: поле ввода — на стартовом экране. */
  const editMine = (id: string) => {
    setMode('home');
    setBelow('styles');
    void editImage(id);
  };
  useEffect(() => {
    if (!model) return;
    attachRef.current = (f) => void attach(f);
    return () => void (attachRef.current = null);
  }, [model, sources.length]);

  const load = () => api.listImages().then(setList, (e) => setError((e as Error).message));
  useEffect(() => {
    load();
    // Вернулись на страницу, а рисование ещё идёт — продолжаем следить
    for (const t of threadRef.current?.turns ?? []) if (t.job?.state === 'running') void follow(t.key, t.job.id);
  }, []);
  // Нажали на чат рисования в истории — открываем его
  useEffect(() => {
    if (!open || open.id === threadRef.current?.id) {
      if (open) setMode('chat');
      return;
    }
    const t = fromChat(open);
    setSources([]);
    setThreadAll(t);
    setMode('chat');
    for (const x of t.turns) if (x.job?.state === 'running') void follow(x.key, x.job.id);
  }, [open]);
  // Новый ход — прокручиваем вниз, как в чате
  const toEnd = () => bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  useEffect(() => {
    toEnd();
  }, [thread.length]);

  // Поле растёт вместе с текстом
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 180) + 'px';
  }, [text]);

  /** Следим за рисованием хода, пока не закончится. */
  const follow = async (key: string, id: string) => {
    for (;;) {
      await new Promise((r) => setTimeout(r, 500));
      let j: ImageJob;
      try {
        j = await api.getImageJob(id);
      } catch {
        // Задания уже нет (Synapane перезапускали) — рисование прервалось
        patchTurn(key, { error: 'Рисование прервалось.' });
        persist();
        return;
      }
      if (!threadRef.current?.turns.some((t) => t.key === key)) return;
      patchTurn(key, { job: j, error: j.state === 'error' ? (j.error ?? 'Не удалось нарисовать.') : undefined });
      if (j.state !== 'running') {
        persist();
        load();
        if (j.state !== 'cancelled') notify(threadRef.current.title, j.state === 'error' ? 'Не получилось нарисовать' : 'Картинка готова', id);
        return;
      }
    }
  };

  const send = () => {
    const t = text.trim();
    if (!t || !ready || translating) return;
    setText('');
    void draw(t, style, sources, autoShape(t, style));
  };
  /** «Нарисовать ещё раз»: то же описание новым ходом, прежняя картинка остаётся. */
  const again = async (t: Turn) => {
    const st = IMAGE_STYLES.find((x) => x.id === t.styleId) ?? null;
    try {
      const src = await Promise.all((t.sources ?? []).map(prepareEdit));
      if (src.length && !canEdit) return void setBack(t.text, st, src);
      await draw(t.text, st, src, t.shape);
    } catch {
      onVoiceError('Не получилось открыть картинку.');
    }
  };
  /** Вернуть описание, стиль и картинки в поле ввода. */
  const setBack = (s: string, st: ImageStyle | null, src: EditSource[]) => {
    auto.current = null;
    setText(s);
    setStyle(st);
    setSources(src);
    requestAnimationFrame(() => box.current?.focus());
  };
  const rewrite = async (t: Turn) => {
    try {
      setBack(t.text, IMAGE_STYLES.find((x) => x.id === t.styleId) ?? null, await Promise.all((t.sources ?? []).map(prepareEdit)));
    } catch {
      onVoiceError('Не получилось открыть картинку.');
    }
  };

  /** Новый ход: описание уходит в чат, справа — ваше сообщение, под ним рисуется картинка. */
  const draw = async (t: string, style: ImageStyle | null, src: EditSource[], shape: ImageShape) => {
    askNotify();
    setError('');
    const key = Date.now().toString(36);
    // Со стартового экрана — новый чат, из чата — следующий ход в нём же
    const turn: Turn = { key, text: t, styleId: style?.id, shape, ...(src.length ? { sources: src.map((x) => x.thumb), ratio: src[0].width / src[0].height } : {}) };
    if (mode === 'home' || !threadRef.current) setThreadAll({ id: uid(), title: makeTitle(t, 'Изображение'), createdAt: Date.now(), turns: [turn] });
    else setThread((th) => [...th, turn]);
    setMode('chat');
    auto.current = null;
    setSources([]);
    try {
      const id = await api.drawImage(style ? `${t}, ${style.suffix}` : t, shape, t, src.length ? { images: src.map((x) => x.full), width: src[0].width, height: src[0].height } : undefined);
      patchTurn(key, { job: { id, state: 'running', stage: 'unloading' } });
      persist();
      void follow(key, id);
    } catch (e) {
      patchTurn(key, { error: (e as Error).message });
      persist();
    }
  };

  /** Удалить своё изображение (из галереи и из чата). */
  const remove = async (id: string) => {
    await api.deleteImage(id).catch((e) => setError((e as Error).message));
    load();
  };

  /** Стиль: нажали — выбран (и форма как у примера), нажали ещё раз — снят. */
  const pickStyle = (s: ImageStyle) => {
    if (style?.id === s.id) return setStyle(null);
    setStyle(s);
    box.current?.focus();
  };

  const job = cur && jobs[cur.id];
  /** Картинку приложили, а выбранная модель править не может: что с этим сделать. */
  const editHelp = editing && cur && !canEdit && (
    <div className="images-edit-help">
      {!cur.edit ? (
        <>
          <span>{cur.name} не меняет готовые картинки.</span>
          <button className="btn small" onClick={() => (editor ? onModel(editor.id) : onOpenModels())}>
            {editor ? `Включить ${editor.name}` : 'Выбрать модель'}
          </button>
        </>
      ) : job?.state === 'running' ? (
        <span>Скачиваю файл для правки, осталось {gb(Math.max(0, job.totalMb - job.doneMb))} ГБ</span>
      ) : (
        <>
          <span>{job?.error || dlError || `Для правки нужен ещё один файл, ${gb(cur.editMissingMb ?? 0)} ГБ.`}</span>
          <button className="btn small" onClick={() => void start(cur.id)}>
            Скачать
          </button>
        </>
      )}
    </div>
  );

  const composer = model ? (
    <div className="composer" onClick={(e) => e.target === e.currentTarget && box.current?.focus()}>
      {editing && (
        <div className="composer-attachments">
          {sources.map((s, i) => (
            <div key={i} className="attach-thumb">
              <img src={s.thumb} alt={`Картинка ${i + 1} для правки`} onClick={() => setViewing({ src: s.thumb })} />
              {sources.length > 1 && <span className="attach-num">{i + 1}</span>}
              {/* Убрали единственную картинку — следующая рисуется с нуля */}
              <button className="attach-remove" aria-label={mode === 'chat' && sources.length === 1 ? 'Рисовать с нуля' : 'Убрать'} {...(mode === 'chat' && sources.length === 1 ? { 'data-tip': '' } : {})} onClick={() => {
                auto.current = null;
                setSources((x) => x.filter((_, k) => k !== i));
              }}>
                <I.Close size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      {editHelp}
      <div className="composer-input">
        {dictating && (
          <div className="dictation-text">
            {text}
            {text && ' '}
            {dict.interim ? <em>{dict.interim}</em> : <em className="listening">Слушаю…</em>}
          </div>
        )}
        <textarea
          ref={box}
          rows={1}
          hidden={dictating}
          readOnly={translating}
          value={text}
          placeholder={editing ? (sources.length > 1 ? 'Например: добавь человека со второго фото на первое' : 'Что изменить?') : style ? `Опишите изображение в стиле «${style.name}»` : 'Опишите изображение'}
          onPaste={(e) => {
            const f = [...e.clipboardData.files].filter((x) => x.type.startsWith('image/'));
            if (!f.length) return;
            e.preventDefault();
            void attach(f);
          }}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
      </div>
      <div className="composer-row">
        <input
          ref={file}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          hidden
          onChange={(e) => {
            const f = [...(e.target.files ?? [])];
            e.target.value = '';
            if (f.length) void attach(f);
          }}
        />
        <button className="icon-btn ctl-btn" aria-label="Добавить изображение для правки" data-tip="" onClick={() => file.current?.click()}>
          <I.ImageAdd size={18} />
        </button>
        {dictating ? <Waveform levels={dict.levels} active={dict.state === 'rec'} /> : <div className="composer-spacer" />}
        {/* Какая модель рисует; здесь же её можно сменить */}
        {cur && !dictating && (
          <Chip icon={<ModelLogo family={cur.family} size={16} />} label={cur.name}>
            {(close) => (
              <>
                {models
                  .filter((m) => m.path)
                  .map((m) => (
                    <Option
                      key={m.id}
                      active={m.id === model}
                      title={m.name}
                      description={models.filter((x) => x.path && x.name === m.name).length > 1 ? m.quant : undefined}
                      onClick={() => {
                        close();
                        if (m.id !== model) onModel(m.id);
                      }}
                    />
                  ))}
                <div className="menu-sep" />
                <button
                  className="option"
                  onClick={() => {
                    close();
                    onOpenModels();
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
        )}
        <VoiceMic state={dict.state} onToggle={dict.toggle} model={voiceModel} onModel={onVoiceModel} onOpenModels={onOpenVoiceModels} />
        <button
          className={'icon-btn ctl-btn send' + (ready ? ' ready' : '')}
          aria-label={editing ? 'Изменить' : 'Нарисовать'}
          disabled={!ready}
          onClick={send}
        >
          <I.Enter size={18} />
        </button>
        {/* Значок на месте всегда, чтобы строка не прыгала; нечего переводить — бледный */}
        {!dictating && (
          <button
            className={'icon-btn ctl-btn send images-translate' + (russian || undo ? ' ready' : '')}
            aria-label={undo ? 'Вернуть русский' : 'Перевести на английский'}
            data-tip=""
            aria-disabled={translating || !(russian || undo)}
            onClick={() => {
              if (translating) return;
              if (undo) setText(before!.ru);
              else if (russian) void toEnglish();
            }}
          >
            {translating ? <span className="spinner" /> : undo ? <I.Undo size={18} /> : <I.Translate size={18} />}
          </button>
        )}
      </div>
    </div>
  ) : (
    <div className="images-nomodel">
      <span>Чтобы рисовать, скачайте модель для изображений.</span>
      <button className="btn small primary" onClick={onOpenModels}>
        Открыть модели
      </button>
    </div>
  );

  /** «Другие»: из чата — на стартовый экран со всеми стилями, на нём — прокрутить к сетке стилей. */
  const others = () => {
    setBelow('styles');
    if (mode === 'chat') {
      setMode('home');
    }
    else grid.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  // Выбранный стиль не из таблеток (например, Логотип из сетки) — показываем его на месте «Других»
  const extra = style && !MAIN.some((m) => m.id === style.id) ? style : null;

  /** Основные стили — как подсказки под полем ввода на главной, только с примером в кружке. */
  const pills = (
    <div className="starters">
      {MAIN.map((s) => (
        <button
          key={s.id}
          className={'starter style-pill' + (style?.id === s.id ? ' on' : '')}
          aria-pressed={style?.id === s.id}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => pickStyle(s)}
        >
          <img src={s.image} alt="" draggable={false} />
          {s.name}
        </button>
      ))}
      {extra ? (
        <button className="starter style-pill on" aria-pressed onMouseDown={(e) => e.preventDefault()} onClick={() => pickStyle(extra)}>
          <img src={extra.image} alt="" draggable={false} />
          {extra.name}
        </button>
      ) : (
        <button className="starter" onMouseDown={(e) => e.preventDefault()} onClick={others}>
          <I.Palette size={16} />
          Другие
        </button>
      )}
    </div>
  );

  // Просмотр во весь экран: крестик, мимо картинки или Esc — закрыть
  const viewer = <Presence when={viewing}>{(v) => <Lightbox src={v.src} model={v.model} onClose={() => setViewing(null)} />}</Presence>;

  // ---------- Чат рисования: после первого описания страница превращается в переписку ----------
  if (mode === 'chat' && thread.length)
    return (
      <>
      <header className="chat-title">
        <span className="chat-title-text">{current?.title}</span>
      </header>
      <div className="page images-chat">
        <div className="images-thread">
          {thread.map((t) => {
            const st = IMAGE_STYLES.find((x) => x.id === t.styleId);
            const img = t.job?.state === 'done' ? t.job.image : undefined;
            return (
              <div key={t.key} className="images-turn">
                <div className="msg msg-user">
                  {t.sources && (
                    <div className="msg-images">
                      {t.sources.map((src, i) => (
                        <button key={i} className="msg-image" aria-label="Открыть изображение" onClick={() => setViewing({ src })}>
                          <img src={src} alt="" />
                          {t.sources!.length > 1 && <span className="attach-num">{i + 1}</span>}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="msg-user-bubble">{t.text}</div>
                  {st && (
                    <span className="images-turn-style">
                      <img src={st.image} alt="" draggable={false} />
                      {st.name}
                    </span>
                  )}
                  <div className="msg-user-actions">
                    <CopyButton text={t.text} />
                    <button className="icon-btn small" aria-label="Изменить промпт" data-tip="" onClick={() => void rewrite(t)}>
                      <I.Rename size={16} />
                    </button>
                  </div>
                </div>
                <div className="images-turn-result">
                  {t.error ? (
                    <p className="setup-error">{t.error}</p>
                  ) : img && gone.has(img.id) ? (
                    <p className="images-none">Изображение удалено.</p>
                  ) : img ? (
                    <div className="images-turn-image" style={turnBox(t)}>
                      <button
                        className="images-open"
                        aria-label="Открыть изображение"
                        onClick={() => setViewing({ src: api.imageUrl(img.id), model: img.model })}
                      >
                        <img src={api.imageUrl(img.id)} alt="" draggable={false} onError={() => setGone((g) => new Set(g).add(img.id))} />
                      </button>
                    </div>
                  ) : t.job?.state === 'cancelled' ? (
                    <p className="images-none">Остановлено.</p>
                  ) : (
                    <DrawingCard
                      stage={t.job?.stage}
                      step={t.job?.step}
                      steps={t.job?.steps}
                      onStop={t.job ? () => void api.cancelImageJob(t.job!.id) : undefined}
                    />
                  )}
                  {/* Что можно сделать с картинкой: видно всегда */}
                  {(t.error || (t.job && t.job.state !== 'running')) && (
                    <div className="msg-footer images-actions">
                      {img && !gone.has(img.id) && (
                        <button className="icon-btn small" aria-label="Изменить изображение" data-tip="" onClick={() => void editImage(img.id)}>
                          <I.Restyle size={16} />
                        </button>
                      )}
                      <button className="icon-btn small" aria-label="Нарисовать ещё раз" data-tip="" disabled={busy} onClick={() => void again(t)}>
                        <I.Retry size={16} />
                      </button>
                      {img && !gone.has(img.id) && (
                        <>
                          <CopyButton label="Копировать изображение" copy={() => copyImage(api.imageUrl(img.id))} />
                          <a className="icon-btn small" aria-label="Скачать изображение" data-tip="" href={api.imageUrl(img.id)} download={`synapane-${img.id}.png`}>
                            <I.Download size={16} />
                          </a>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {/* Поле ввода внизу, как в чате */}
        <div className="images-chat-dock">
          {composer}
          {pills}
        </div>
        <div ref={bottom} />
        {viewer}
      </div>
      </>
    );

  return (
    <div className="page">
      <div className="page-inner images-page">
        <div className="page-header with-lead">
          <h1>Изображения</h1>
        </div>
        {/* Переключатель под заголовком, как вкладки на странице «Модели» */}
        <div className="segmented images-switch" role="tablist" ref={belowRef}>
          <button role="tab" aria-selected={below === 'styles'} className={below === 'styles' ? 'on' : ''} onClick={() => setBelow('styles')}>
            Стили
          </button>
          <button role="tab" aria-selected={below === 'mine'} className={below === 'mine' ? 'on' : ''} onClick={() => setBelow('mine')}>
            Мои изображения
          </button>
        </div>
        {/* «Мои изображения» — только галерея: рисуют со вкладки «Стили» */}
        {below === 'styles' && (
          <div className="images-home">
            <div className="greeting">
              <I.Palette size={36} className="images-mark" />
              <h1>Что нарисуем?</h1>
            </div>
            {composer}
            {pills}
            {error && <p className="setup-error images-error">{error}</p>}
          </div>
        )}

        <div className={'images-gallery' + (below === 'mine' ? ' alone' : '')} ref={grid}>
          {/* Подпись только над стилями: «Мои изображения» и так написано на переключателе */}
          {below === 'styles' && <div className="menu-label models-label">Все стили</div>}
          {below === 'styles' && (
            <div className="images-grid" key="styles">
              {IMAGE_STYLES.map((s) => (
                <div key={s.id} className={'images-tile style-tile' + (style?.id === s.id ? ' on' : '')}>
                  <button className="style-tile-pick" aria-pressed={style?.id === s.id} onClick={() => pickStyle(s)}>
                    <img src={s.image} alt="" loading="lazy" draggable={false} />
                    <span className="style-tile-name">{s.name}</span>
                  </button>
                  {/* Глазик: посмотреть пример целиком */}
                  <button className="tile-eye" aria-label={`Посмотреть пример «${s.name}»`} onClick={() => setViewing({ src: s.image, model: true })}>
                    <I.Eye size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {below === 'mine' && list && !list.length && (
            <div className="page-empty">
              <I.Palette size={32} />
              <p>Изображений пока нет</p>
              <button
                className="btn small"
                onClick={() => {
                  setBelow('styles');
                  requestAnimationFrame(() => box.current?.focus());
                }}
              >
                <I.Plus size={14} /> Нарисовать
              </button>
            </div>
          )}
          {below === 'mine' && !!list?.length && (
            // Свои изображения — в том виде, как нарисованы: вертикальные, горизонтальные, квадратные, без обрезки
            <div className="images-grid masonry" key="mine">
              {list.map((g) => (
                <div key={g.id} className="images-tile" style={{ aspectRatio: `${g.width} / ${g.height}` }}>
                  <button className="images-open" aria-label="Открыть изображение" onClick={() => setViewing({ src: api.imageUrl(g.id), model: g.model })}>
                    <img src={api.imageUrl(g.id)} alt="" loading="lazy" draggable={false} />
                  </button>
                  <div className="images-tile-over">
                    <span className="images-tile-prompt">{g.label || g.prompt}</span>
                  </div>
                  {/* В углу при наведении: изменить, удалить и посмотреть целиком */}
                  {model && (
                    <button className="tile-eye third" aria-label="Изменить изображение" data-tip="" onClick={() => editMine(g.id)}>
                      <I.Restyle size={16} />
                    </button>
                  )}
                  <button className="tile-eye second danger" aria-label="Удалить изображение" data-tip="" onClick={() => void remove(g.id)}>
                    <I.Delete size={16} />
                  </button>
                  <button className="tile-eye" aria-label="Посмотреть изображение" data-tip="" onClick={() => setViewing({ src: api.imageUrl(g.id), model: g.model })}>
                    <I.Eye size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {viewer}
    </div>
  );
}
