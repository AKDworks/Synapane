/*
 * Первоначальная настройка. Сначала — где работают модели: на компьютере, по API или и там и там; от этого зависят шаги.
 * Без неё модель не запускается. Всё, что Synapane нашёл сам, уже подставлено — остаётся «Дальше».
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { quantOf } from '../api/logic';
import * as I from '../icons';
import { useDismiss } from './Overlays';
import { MAX_CLOUD_MODELS, api, CONTEXT_SCALES, type CatalogModel, type CloudState, type ModelBuild, type ContextScale, type DownloadState, type ImageModel, type ModelCaps, type SetupInfo, type SetupModel, type Use, type VoiceModel } from '../api';
import { Logo } from './Logo';
import { CloudLogo, ModelLogo, familyOf } from './ModelLogo';
import { Price, Services, useCloudSearch } from './CloudModels';

type Step = 'use' | 'open' | 'server' | 'model' | 'memory' | 'cloud' | 'cloud-model' | 'voice' | 'name';
const LOCAL_STEPS: Step[] = ['server', 'model', 'memory'];
const CLOUD_STEPS: Step[] = ['cloud', 'cloud-model'];
const USES: { id: Use; icon: ReactNode; title: string; desc: string }[] = [
  { id: 'local', icon: <I.Local size={20} />, title: 'Локально', desc: 'Модели на этом компьютере через llama.cpp' },
  { id: 'api', icon: <I.Cloud size={20} />, title: 'API', desc: 'OpenRouter, OpenAI или свой сервер по ключу' },
  { id: 'both', icon: <I.Both size={20} />, title: 'Локально и API', desc: 'Оба режима, у каждого свои чаты и модели' },
];
type Scale = ContextScale;

/** Список карточек с прокруткой внутри: край, за которым есть ещё карточки, плавно растворяется. */
function SetupList({ children, ...rest }: { children: ReactNode; role?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState('');
  const check = () => {
    const e = ref.current;
    if (e) setEdge((e.scrollTop > 2 ? ' up' : '') + (e.scrollTop + e.clientHeight < e.scrollHeight - 2 ? ' down' : ''));
  };
  // После каждой отрисовки (список пришёл, началась загрузка) и при смене размера окна
  useEffect(check);
  useEffect(() => {
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);
  return (
    <div className={'setup-choices setup-list' + edge} ref={ref} onScroll={check} {...rest}>
      {children}
    </div>
  );
}

export const gb = (mb: number) => (mb / 1024).toFixed(1).replace('.', ',');

/** Сколько видеопамяти останется после модели (МБ). Запас на систему и другие программы — около 0,9 ГБ. */
export const spareMb = (m: Pick<SetupModel, 'sizeMb'>, gpuMb: number) => gpuMb - m.sizeMb * 1.05 - 900;

type Fit = 'gpu' | 'shared' | 'built-in' | 'slow' | 'cpu' | 'no';
/** Куда встанет модель. sizeMb — без той части, что остаётся на диске. */
function fitOf(name: string, sizeMb: number, info: Pick<SetupInfo, 'gpu' | 'ramMb'>): Fit | null {
  if (!info.gpu) return null;
  // Встроенная видеокарта берёт память у оперативной: складывать их нельзя
  if (info.gpu.integrated) return sizeMb > info.ramMb * 0.8 ? 'no' : spareMb({ sizeMb }, info.gpu.totalMb) >= 0 ? 'built-in' : 'cpu';
  if (spareMb({ sizeMb }, info.gpu.totalMb) >= 0) return 'gpu';
  const moe = /\bA\d+(\.\d+)?B\b/i.test(name);
  // Быстро, пока модель не читается с диска: вся в оперативной памяти (в видеокарте кэш) или та её часть, что не
  // поместилась в видеокарту. Запас — на контекст, Windows и программы; проверено замерами на 12 + 32 ГБ
  if (moe && (sizeMb + 1600 <= info.ramMb * 0.7 || sizeMb * 1.05 + 3000 <= info.gpu.totalMb + info.ramMb * 0.42)) return 'shared';
  if (sizeMb > info.gpu.totalMb + info.ramMb * 0.9) return 'no';
  // На процессоре остаётся больше трети обычной модели — ответы идут по паре слов в секунду
  if (!moe && info.gpu.totalMb - 900 < sizeMb * 0.63) return 'cpu';
  return 'slow';
}
const FIT_TEXT: Record<Fit, string> = {
  gpu: 'Полностью в видеопамяти',
  shared: 'Частично в ОЗУ, быстро',
  'built-in': 'Поместится, скорость средняя',
  slow: 'Превышает видеопамять, скорость ниже',
  cpu: 'В основном в ОЗУ, будет медленно',
  no: 'Не хватит памяти',
};
const goodFit = (f: Fit | null) => f === 'gpu' || f === 'shared' || f === 'built-in';

/**
 * Пометка «влезет ли»: целиком в видеокарту — быстро. Модели-«смеси» (A3B, A4B… в названии: из всех параметров
 * работают лишь несколько миллиардов на каждое слово) llama.cpp сама раскладывает: редко нужное — в оперативную
 * память, и скорость почти не страдает. Остальное, что не влезло, — заметно медленнее.
 */
export function FitLabel({ name, sizeMb, tableMb = 0, info }: { name: string; sizeMb: number; tableMb?: number; info: Pick<SetupInfo, 'gpu' | 'ramMb'> }) {
  const fit = fitOf(name, sizeMb - tableMb, info);
  return fit && <span className={'setup-fit ' + (goodFit(fit) ? 'ok' : 'slow')}>{FIT_TEXT[fit]}</span>;
}

/**
 * Сборка для этого компьютера: основная; не помещается — самая точная из тех, что помещаются. Точнее основной
 * советуем, только если она целиком в видеопамяти и ещё остаётся место на длинный разговор.
 */
export function bestBuild(c: CatalogModel, info: Pick<SetupInfo, 'gpu' | 'ramMb'>): ModelBuild {
  const main = c.builds.find((b) => b.id === c.id) ?? c.builds[0];
  const fit = (b: ModelBuild) => fitOf(c.name, b.sizeMb - (b.tableMb ?? 0), info);
  if (!info.gpu) return main;
  const roomy = info.gpu.integrated ? [] : c.builds.filter((b) => b.sizeMb > main.sizeMb && !/^Q8/.test(b.quant) && spareMb(b, info.gpu!.totalMb) >= 2500);
  if (roomy.length) return roomy[roomy.length - 1];
  if (goodFit(fit(main))) return main;
  return c.builds.filter((b) => b.sizeMb < main.sizeMb && goodFit(fit(b))).at(-1) ?? main;
}

/** Размер и квантование модели кнопкой: открывает список её сборок. Список поверх всего, чтобы его не обрезала прокрутка. */
export function BuildPick<B extends { id: string; quant?: string; sizeMb: number }>({ value, builds, best, fit, download, onPick }: { value: { sizeMb: number; quant?: string }; builds: B[]; /** Номер сборки, которую советуем. */ best?: string; /** Пометка «влезет ли». */ fit: (b: B) => ReactNode; /** У скачанной модели: пункты списка скачивают другую сборку. */ download?: boolean; onPick: (b: B) => void }) {
  const [at, setAt] = useState<CSSProperties | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = () => setAt(null);
  useDismiss(!!at, close, btn, menu);
  useEffect(() => {
    if (!at) return;
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [at]);
  const open = () => {
    if (at) return close();
    const r = btn.current!.getBoundingClientRect();
    const up = r.bottom + 12 + builds.length * 52 > window.innerHeight;
    // Узкое окно: меню прижимается к правому краю, а не уходит за него
    setAt({ left: Math.max(8, Math.min(r.left - 8, window.innerWidth - 368)), ...(up ? { top: 'auto', bottom: window.innerHeight - r.top + 6, transformOrigin: 'bottom left' } : { top: r.bottom + 6, transformOrigin: 'top left' }) });
  };
  return (
    <>
      <button ref={btn} className={'build-pick' + (at ? ' open' : '')} aria-haspopup="menu" aria-expanded={!!at} onClick={open}>
        {chatSize(value.sizeMb, value.quant)}
        <I.Caret size={12} />
      </button>
      {at &&
        createPortal(
          <div ref={menu} className="menu build-menu" role="menu" style={at}>
            {download && <div className="menu-label">Скачать другую сборку</div>}
            {builds.map((b) => (
              <button
                key={b.id}
                className={'option' + (b.quant === value.quant ? ' active' : '')}
                role="menuitem"
                onClick={() => {
                  close();
                  onPick(b);
                }}
              >
                <span className="option-text">
                  <span className="option-title">
                    {b.quant}
                    {b.id === best && !download && <span className="model-tag">Рекомендуем</span>}
                  </span>
                  <span className="option-desc">{fit(b)}</span>
                </span>
                <span className="option-side">{gb(b.sizeMb)} ГБ</span>
                {download ? <I.Download size={14} /> : <span className="build-check">{b.quant === value.quant && <I.Check size={14} />}</span>}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

/** Модель из каталога, которую можно скачать: одна карточка, сборка выбирается в ней. */
export function CatalogRow({
  c,
  info,
  jobs,
  onStart,
  onStop,
  onCancel,
}: {
  c: CatalogModel;
  info: SetupInfo;
  jobs: Record<string, DownloadState>;
  onStart: (id: string) => void;
  onStop: (id: string) => void;
  onCancel: (id: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  // Качается или остановлена — показываем её, что бы ни было выбрано
  const busy = c.builds.find((b) => jobActive(jobs[b.id]));
  const b = busy ?? c.builds.find((x) => x.id === picked) ?? bestBuild(c, info);
  return (
    <DownloadRow
      title={c.name}
      size={busy ? chatSize(b.sizeMb, b.quant) : <BuildPick value={b} builds={c.builds.filter((x) => !x.path)} best={bestBuild(c, info).id} fit={(x) => <FitLabel name={c.name} sizeMb={x.sizeMb} tableMb={x.tableMb} info={info} />} onPick={(x) => setPicked(x.id)} />}
      icon={<ModelLogo family={c.family} />}
      link={c.link}
      desc={
        <>
          <span className="model-desc">{c.desc}</span>
          <CapTags m={c} note={<FitLabel name={c.name} sizeMb={b.sizeMb} tableMb={b.tableMb} info={info} />} />
        </>
      }
      job={jobs[b.id]}
      onStart={() => onStart(b.id)}
      onStop={() => onStop(b.id)}
      onCancel={() => onCancel(b.id)}
    />
  );
}
export const jobActive = (j?: DownloadState) => !!j && (j.state === 'running' || j.state === 'stopped' || j.state === 'error');
/** Модель из каталога для скачанного файла: тот же путь или то же имя (файл скачан не через Synapane). */
export const catalogOf = (catalog: CatalogModel[], m: { path: string; name: string }) =>
  catalog.find((c) => c.builds.some((b) => b.path?.toLowerCase() === m.path.toLowerCase())) ?? catalog.find((c) => c.name.toLowerCase() === m.name.toLowerCase());

/** Размер, сборка или автор: приглушённо рядом с названием модели. */
export const Size = ({ children }: { children: ReactNode }) => <span className="model-size">{children}</span>;

/** Нижняя строка карточки: метки, за ними «влезет ли» (note). */
const Tags = ({ list, note }: { list: (string | false | undefined)[]; note?: ReactNode }) => (
  <span className="model-tags">
    {list.filter(Boolean).map((t) => (
      <span key={t as string} className="model-tag">
        {t}
      </span>
    ))}
    {note}
  </span>
);

/** Миллиарды параметров словами: «31 млрд», «2,8 трлн». */
export function sizeText(b: number): string {
  const [n, unit, digits] = b >= 1000 ? [b / 1000, 'трлн', 2] : [b, 'млрд', b < 50 ? 1 : 0];
  return `${String(Number(n.toFixed(digits))).replace('.', ',')} ${unit}`;
}

export function contextText(tokens: number): string {
  const k = Math.round(tokens / 1024);
  return k >= 950 ? `${Math.round(k / 1024)} млн` : `${k} тыс.`;
}

/** Метки «что умеет модель» на карточке языковой модели. */
export function CapTags({ m, note }: { m: ModelCaps & { size?: number }; note?: ReactNode }) {
  return (
    <Tags
      note={note}
      list={[
        m.size !== undefined && (m.size ? `${sizeText(m.size)} параметров` : 'Размер не раскрыт'),
        m.vision ? 'Видит картинки' : 'Только текст',
        m.thinking && 'Размышляет',
        m.tools && 'Инструменты',
        !!m.maxContext && `Контекст ${contextText(m.maxContext)}`,
      ]}
    />
  );
}

/** Влезет ли модель для картинок. */
export const ImageFit = ({ v }: { v: ImageModel }) =>
  v.fits === undefined ? null : v.fits ? <span className="setup-fit ok">Полностью в видеопамяти</span> : <span className="setup-fit slow">Частично в ОЗУ, рисует медленнее</span>;

/** То же для модели, которая рисует. */
export function ImageDesc({ v }: { v: ImageModel }) {
  return (
    <>
      <span className="model-desc">{v.desc}</span>
      <Tags
        note={<ImageFit v={v} />}
        list={['Рисует', v.edit && 'Меняет готовые картинки', v.lettering && 'Пишет текст']}
      />
    </>
  );
}

/** Карточка-вариант: значок, название, строка пояснения, отметка справа. */
export function Choice({
  icon,
  title,
  desc,
  badge,
  active,
  disabled,
  onClick,
}: {
  icon?: ReactNode;
  title: string;
  desc?: ReactNode;
  badge?: ReactNode;
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button className={'setup-choice' + (active ? ' active' : '')} role="radio" aria-checked={active} disabled={disabled} onClick={onClick}>
      {icon && <span className="setup-choice-icon">{icon}</span>}
      <span className="setup-choice-text">
        <span className="setup-choice-title">
          {title}
          {badge}
        </span>
        {desc && <span className="setup-choice-desc">{desc}</span>}
      </span>
      <I.Check size={18} className="setup-check" />
    </button>
  );
}

/** Страница модели: на Hugging Face и GitHub — с их значком, на другом сайте — просто ссылка. */
export function ModelLink({ link }: { link: string }) {
  const hf = link.startsWith('https://huggingface.co/');
  const github = link.startsWith('https://github.com/');
  return (
    <button className="icon-btn small setup-hf" aria-label={hf ? 'Страница на Hugging Face' : github ? 'Страница на GitHub' : 'Страница модели'} data-tip="" onClick={() => window.open(link, '_blank', 'noopener')}>
      {hf ? <ModelLogo family="huggingface" size={18} /> : github ? <I.GitHub size={18} emphasis="fill" /> : <I.External size={16} />}
    </button>
  );
}

/** Описание модели для голоса: сверху чем хороша, снизу языки метками. */
export function VoiceDesc({ v }: { v: VoiceModel }) {
  return (
    <>
      <span className="model-desc">{v.desc}</span>
      <Tags list={v.langs.split(/,\s*/).map((l) => l.charAt(0).toUpperCase() + l.slice(1))} />
    </>
  );
}
export const voiceSize = (v: VoiceModel) => `${v.author} · ${v.sizeMb < 1024 ? `${v.sizeMb} МБ` : `${gb(v.sizeMb)} ГБ`}`;
export const imageSize = (v: ImageModel) => `${v.author} · ${chatSize(v.sizeMb, v.quant)}`;
export const chatSize = (sizeMb: number, quant?: string | null) => `${gb(sizeMb)} ГБ${quant ? ` · ${quant}` : ''}`;

/** Строка «скачать»: название, размер или полоска загрузки, кнопка «Скачать / Стоп / Продолжить». */
export function DownloadRow({
  title,
  size,
  desc,
  icon,
  link,
  job,
  onStart,
  onStop,
  onCancel,
}: {
  title: string;
  size?: ReactNode;
  desc: ReactNode;
  icon?: ReactNode;
  /** Другие версии на Hugging Face — откроются в браузере. */
  link?: string;
  job?: DownloadState;
  onStart: () => void;
  onStop: () => void;
  /** Отменить: остановить и удалить скачанное. */
  onCancel?: () => void;
}) {
  const running = job?.state === 'running';
  const started = running || job?.state === 'stopped' || (job?.state === 'error' && job.doneMb > 0);
  const pct = job && job.totalMb ? Math.min(100, (job.doneMb / job.totalMb) * 100) : 0;
  return (
    <div className="setup-dl">
      <span className="setup-choice-icon">{icon ?? <I.Download size={20} />}</span>
      <span className="setup-choice-text">
        <span className="setup-choice-title">
          {title}
          {typeof size === 'string' ? <Size>{size}</Size> : size}
        </span>
        {started && job ? (
          <>
            <span className="setup-dl-bar">
              <span style={{ width: `${pct}%` }} />
            </span>
            <span className="setup-choice-desc">
              {job.totalMb < 1024 ? `${Math.round(job.doneMb)} из ${Math.round(job.totalMb)} МБ` : `${gb(job.doneMb)} из ${gb(job.totalMb)} ГБ`}
              {running ? '' : ' · остановлено'}
            </span>
          </>
        ) : (
          <span className="setup-choice-desc">{desc}</span>
        )}
        {job?.state === 'error' && <span className="setup-fit slow">{job.error}</span>}
      </span>
      {link && (
        <ModelLink link={link} />
      )}
      <button className="btn small" onClick={running ? onStop : onStart}>
        {running ? 'Стоп' : started ? 'Продолжить' : 'Скачать'}
      </button>
      {started && onCancel && (
        <button className="icon-btn small" aria-label="Отменить загрузку" data-tip="" onClick={onCancel}>
          <I.Close size={16} />
        </button>
      )}
    </div>
  );
}

/**
 * Загрузки llama.cpp и моделей (мастер и страница «Модели»): ход спрашиваем, пока что-то качается.
 * onDone — один раз на каждую законченную загрузку.
 */
export function useDownloads(initial: DownloadState[] | undefined, onDone: (d: DownloadState & { path: string }) => void) {
  const [jobs, setJobs] = useState<Record<string, DownloadState>>({});
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const [error, setError] = useState('');
  useEffect(() => {
    if (initial) setJobs(Object.fromEntries(initial.map((d) => [d.id, d])));
  }, [initial]);
  const anyRunning = Object.values(jobs).some((j) => j.state === 'running');
  useEffect(() => {
    if (!anyRunning) return;
    const t = window.setInterval(async () => {
      try {
        const list = await api.getDownloads();
        const old = jobsRef.current;
        for (const d of list) if (d.state === 'done' && d.path && old[d.id]?.state !== 'done') doneRef.current({ ...d, path: d.path });
        setJobs({ ...old, ...Object.fromEntries(list.map((d) => [d.id, d])) });
      } catch {
        // помощник недоступен — спросим в следующий раз
      }
    }, 700);
    return () => window.clearInterval(t);
  }, [anyRunning]);
  const start = async (id: string) => {
    setError('');
    try {
      await api.startDownload(id);
      setJobs((j) => ({ ...j, [id]: { id, state: 'running', doneMb: j[id]?.doneMb ?? 0, totalMb: j[id]?.totalMb ?? 0 } }));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const stop = (id: string) => {
    api.cancelDownload(id).catch(() => {});
    setJobs((j) => (j[id] ? { ...j, [id]: { ...j[id], state: 'stopped' } } : j));
  };
  const discard = (id: string) => {
    setJobs(({ [id]: _gone, ...rest }) => rest);
    api.discardDownload(id).catch((e) => setError((e as Error).message));
  };
  /** Подхватить загрузку, которую начали не здесь. */
  const watch = async () => {
    const running = (await api.getDownloads().catch(() => [])).filter((d) => d.state === 'running');
    if (running.length) setJobs((j) => ({ ...j, ...Object.fromEntries(running.map((d) => [d.id, d])) }));
  };
  return { jobs, start, stop, discard, watch, error };
}

export function SetupWizard({
  localOnly,
  onDone,
  onCancel,
}: {
  /** Synapane уже настроен для API, не хватает только модели на компьютере. */
  localOnly?: boolean;
  /** local — настроили модель на компьютере, она уже загружается. */
  onDone: (local: boolean) => void;
  onCancel?: () => void;
}) {
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [use, setUse] = useState<Use | null>(null);
  const [cloud, setCloud] = useState<CloudState>({ connections: [], models: [], current: null });
  /** Модель по API, с которой начать; не выбрали — включат потом на странице «Модели». */
  const [cloudPick, setCloudPick] = useState<string | null>(null);
  const [step, setStep] = useState<Step>(localOnly ? 'server' : 'use');
  const [openIn, setOpenIn] = useState<'app' | 'browser'>('browser');
  const [server, setServer] = useState<string | null>(null);
  const [models, setModels] = useState<SetupModel[]>([]);
  const [model, setModel] = useState<string | null>(null);
  const [scale, setScale] = useState<Scale>(4);
  const [name, setName] = useState('');
  // Модель для голоса — необязательно, шаг можно пропустить
  const [voices, setVoices] = useState<VoiceModel[]>([]);
  const [voice, setVoice] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getSetup().then(
      (s) => {
        setInfo(s);
        setUse(s.use);
        setOpenIn(s.openIn);
        setServer(s.server);
        setModels(s.models);
        setModel(s.model);
        setScale(s.contextScale);
        setName(s.name);
      },
      (e) => setError((e as Error).message),
    );
    api.getCloud().then(
      (c) => {
        setCloud(c);
        setCloudPick(c.current);
      },
      () => {},
    );
    api.getVoiceModels().then(
      (l) => {
        setVoices(l);
        setVoice((v) => v ?? l.find((x) => x.path)?.id ?? null);
      },
      () => {},
    );
  }, []);

  // Скачалось: llama-server — сразу выбран; модель — в список и выбрана, если ещё ничего не выбрано
  const { jobs, start: startDownload, stop: stopDownload, discard: discardDownload, error: dlError } = useDownloads(info?.downloads, (d) => {
    if (d.id === 'server') return setServer(d.path);
    if (voices.some((v) => v.id === d.id)) {
      setVoices((l) => l.map((v) => (v.id === d.id ? { ...v, path: d.path } : v)));
      return setVoice((cur) => cur ?? d.id);
    }
    const c = info?.catalog.find((x) => x.builds.some((b) => b.id === d.id));
    const b = c?.builds.find((x) => x.id === d.id);
    setModels((ms) => (ms.some((m) => m.path.toLowerCase() === d.path.toLowerCase()) ? ms : [...ms, { path: d.path, name: c?.name ?? d.id, sizeMb: b?.sizeMb ?? d.totalMb, tableMb: b?.tableMb }]));
    setModel((cur) => cur ?? d.path);
  });

  // Модели из каталога, которых ещё нет в списке найденных
  const toDownload = (info?.catalog ?? []).filter((c) => c.builds.some((b) => jobActive(jobs[b.id])) || !models.some((m) => catalogOf([c], m)));

  const current = models.find((m) => m.path.toLowerCase() === model?.toLowerCase());
  // Выбрали модель с меньшим пределом памяти — уменьшаем выбранный размер до него
  const maxContext = current?.maxContext;
  useEffect(() => {
    if (!info || !maxContext) return;
    setScale((s) => {
      let n = s;
      while (n > 1 && info.baseContextSize * n > maxContext) n = (n / 2) as Scale;
      return n;
    });
  }, [maxContext, info]);

  const withLocal = localOnly || use !== 'api';
  const steps: Step[] = localOnly
    ? LOCAL_STEPS
    : ['use', 'open', ...(withLocal ? LOCAL_STEPS : []), ...(use !== 'local' ? CLOUD_STEPS.filter((s) => s === 'cloud' || cloud.connections.length) : []), 'voice', 'name'];
  const index = steps.indexOf(step);
  const last = index === steps.length - 1;
  const canNext = step === 'use' ? !!use : step === 'server' ? !!server : step === 'model' ? !!model : true;
  /** Необязательный шаг, на котором ничего не выбрали. */
  const skip = (step === 'voice' && !voice) || (step === 'cloud' && !cloud.connections.length) || (step === 'cloud-model' && !cloudPick);
  /** Настройку проходят заново, а добавлено уже сколько можно — выбираем из них. */
  const cloudFull = cloud.models.length >= MAX_CLOUD_MODELS;
  const online = useCloudSearch(use && use !== 'local' ? cloud.connections.at(-1) : undefined);

  const pickFile = async (kind: 'server' | 'model') => {
    setPicking(true);
    setError('');
    try {
      const r = await api.pickSetupFile(kind, (kind === 'server' ? server : model) ?? undefined);
      if (!r) return;
      if (kind === 'server') setServer(r.path);
      else {
        // Рядом с выбранной моделью могли лежать и другие — показываем их все
        const seen = new Set(models.map((m) => m.path.toLowerCase()));
        setModels([...models, ...r.models.filter((m) => !seen.has(m.path.toLowerCase()))]);
        setModel(r.path);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPicking(false);
    }
  };

  const finish = async () => {
    if (withLocal && (!server || !model)) return;
    setSaving(true);
    setError('');
    try {
      await api.finishSetup({
        ...(use && !localOnly ? { use } : {}),
        openIn,
        name,
        ...(withLocal && server && model ? { local: { server, model, contextScale: scale } } : {}),
        ...(voice && !localOnly ? { voice } : {}),
      });
      if (steps.includes('cloud-model') && cloudPick) await api.switchModel(cloudPick);
      onDone(withLocal && use !== 'both');
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  const next = () => (last ? finish() : setStep(steps[index + 1]));
  const back = () => index > 0 && setStep(steps[index - 1]);

  return (
    <div className="setup-screen">
      <div className="setup-card" role="dialog" aria-label="Первоначальная настройка">
        {onCancel && (
          <button className="icon-btn setup-close" onClick={onCancel} aria-label="Закрыть">
            <I.Close size={18} />
          </button>
        )}
        {!info ? (
          <div className="setup-body setup-wait">{error || <span className="spinner" />}</div>
        ) : (
          // key — каждый шаг плавно появляется заново
          <div className="setup-body" key={step}>
            <div className="setup-logo">
              <Logo size={44} tile />
            </div>
            {step === 'use' && (
              <>
                <h1>Что настроить сейчас?</h1>
                <div className="setup-choices" role="radiogroup">
                  {USES.map((u) => (
                    <Choice key={u.id} icon={u.icon} title={u.title} desc={u.desc} active={use === u.id} onClick={() => setUse(u.id)} />
                  ))}
                </div>
              </>
            )}

            {step === 'cloud' && (
              <>
                <h1>Подключение по API</h1>
                <p className="setup-lead">Ключ зашифрован и хранится локально.</p>
                <Services
                  all
                  cloud={cloud}
                  onCloud={(c) => {
                    setCloud(c);
                    setCloudPick((id) => (c.connections.some((x) => id?.startsWith(x.service + ':')) ? id : c.current));
                  }}
                />
              </>
            )}

            {step === 'cloud-model' && (
              <>
                <h1>Модель по API</h1>
                {!cloudFull && online.bar}
                <SetupList role="radiogroup">
                  {(cloudFull ? cloud.models : online.found).map((m) => (
                    <Choice
                      key={m.id}
                      icon={<CloudLogo id={m.id} />}
                      title={m.name}
                      badge={<Price m={m} />}
                      desc={!!m.contextSize && <CapTags m={m} />}
                      active={cloudPick === m.id}
                      onClick={() => setCloudPick(cloudPick === m.id ? null : m.id)}
                    />
                  ))}
                  {!cloudFull && online.rest}
                </SetupList>
                {online.error && <p className="setup-error">{online.error}</p>}
              </>
            )}

            {step === 'open' && (
              <>
                <h1>Как открывать Synapane</h1>
                <div className="setup-choices" role="radiogroup">
                  <Choice
                    icon={<I.OpenBrowser size={20} />}
                    title="В браузере"
                    desc="Обычная вкладка"
                    badge={<span className="setup-badge">По умолчанию</span>}
                    active={openIn === 'browser'}
                    onClick={() => setOpenIn('browser')}
                  />
                  <Choice
                    icon={<I.OpenApp size={20} />}
                    title="Приложение"
                    desc="Отдельное окно"
                    active={openIn === 'app'}
                    onClick={() => setOpenIn('app')}
                  />
                </div>
              </>
            )}

            {step === 'server' && (
              <>
                <h1>Движок</h1>
                <p className="setup-lead">Локальные модели работают через llama-server из llama.cpp.</p>
                {server ? (
                  <div className="setup-found">
                    <span className="setup-found-icon ok">
                      <I.Check size={16} />
                    </span>
                    <span className="setup-found-text">
                      <span className="setup-found-title">llama-server найден</span>
                      <span className="setup-path">{server}</span>
                    </span>
                  </div>
                ) : (
                  <DownloadRow
                    title="llama.cpp"
                    desc={info.gpu ? `Официальная сборка для ${info.gpu.name.replace(/^(NVIDIA (GeForce )?|AMD )/, "")}` : 'Официальная сборка'}
                    job={jobs.server}
                    onStart={() => startDownload('server')}
                    onStop={() => stopDownload('server')}
                    onCancel={() => discardDownload('server')}
                  />
                )}
                <button className="btn setup-pick" disabled={picking} onClick={() => pickFile('server')}>
                  <I.Folder size={16} />
                  {server ? 'Указать другой' : 'Указать свой файл'}
                </button>
              </>
            )}

            {step === 'model' && (
              <>
                <h1>Модель</h1>
                <SetupList>
                {models.length > 0 && (
                  <div className="setup-choices" role="radiogroup">
                    {models.map((m) => {
                      return (
                        <Choice
                          key={m.path}
                          icon={<ModelLogo family={familyOf(m.name)} />}
                          title={m.name}
                          badge={<Size>{chatSize(m.sizeMb, quantOf(m.path))}</Size>}
                          desc={info.gpu && <FitLabel name={m.name} sizeMb={m.sizeMb} tableMb={m.tableMb} info={info} />}
                          active={m.path.toLowerCase() === model?.toLowerCase()}
                          onClick={() => setModel(m.path)}
                        />
                      );
                    })}
                  </div>
                )}
                {toDownload.length > 0 && (
                  <>
                    {models.length > 0 && <div className="menu-label setup-dl-label">Можно скачать</div>}
                    {toDownload.map((c) => (
                      <CatalogRow key={c.id} c={c} info={info} jobs={jobs} onStart={startDownload} onStop={stopDownload} onCancel={discardDownload} />
                    ))}
                  </>
                )}
                </SetupList>
                <button className="btn setup-pick" disabled={picking} onClick={() => pickFile('model')}>
                  <I.Folder size={16} />
                  Выбрать файл .gguf
                </button>
              </>
            )}

            {step === 'memory' && (
              <>
                <h1>Размер контекста</h1>
                <p className="setup-lead">
                  {info.gpu
                    ? `${info.gpu.name} · ${gb(info.gpu.totalMb)} ГБ ${info.gpu.integrated ? 'общей памяти' : 'видеопамяти'}`
                    : 'Видеокарта не найдена, рекомендуется обычный размер.'}
                </p>
                <SetupList role="radiogroup">
                  {CONTEXT_SCALES.map((n) => (
                    <Choice
                      key={n}
                      title={`${Math.round((info.baseContextSize * n) / 1024)} тыс. токенов`}
                      desc={
                        n === 1
                          ? 'Минимум видеопамяти'
                          : n === 2
                            ? 'Длинные чаты'
                            : n === 4
                              ? 'Длинные чаты и агент'
                              : n === 8
                                ? 'Большие проекты'
                                : n === 16
                                  ? 'Очень большие проекты'
                                  : 'Максимум'
                      }
                      disabled={!!current?.maxContext && n > 1 && info.baseContextSize * n > current.maxContext}
                      active={scale === n}
                      onClick={() => setScale(n)}
                    />
                  ))}
                </SetupList>
              </>
            )}

            {step === 'voice' && (
              <>
                <h1>Модель для голоса</h1>
                <p className="setup-lead">Распознавание речи для голосового ввода. Работает на CPU.</p>
                <SetupList>
                  {voices.map((v) =>
                    v.path ? (
                      <Choice
                        key={v.id}
                        icon={<ModelLogo family={v.family} />}
                        title={v.name}
                        badge={<Size>{voiceSize(v)}</Size>}
                        desc={<VoiceDesc v={v} />}
                        active={voice === v.id}
                        onClick={() => setVoice(voice === v.id ? null : v.id)}
                      />
                    ) : (
                      <DownloadRow
                        key={v.id}
                        title={v.name}
                        size={voiceSize(v)}
                        icon={<ModelLogo family={v.family} />}
                        link={v.link}
                        desc={<VoiceDesc v={v} />}
                        job={jobs[v.id]}
                        onStart={() => {
                          startDownload(v.id);
                          setVoice(v.id);
                        }}
                        onStop={() => stopDownload(v.id)}
                        onCancel={() => discardDownload(v.id)}
                      />
                    ),
                  )}
                </SetupList>
              </>
            )}

            {step === 'name' && (
              <>
                <h1>Как к вам обращаться</h1>
                <input
                  className="text-input setup-name"
                  placeholder="Например: Кирилл"
                  value={name}
                  maxLength={40}
                  autoFocus
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !saving && finish()}
                />
              </>
            )}

            {(error || dlError) && <p className="setup-error">{error || dlError}</p>}
          </div>
        )}

        <div className="setup-foot">
          <button className={'btn setup-back' + (index === 0 ? ' hidden' : '')} onClick={back} tabIndex={index === 0 ? -1 : 0}>
            <I.Back size={16} />
            Назад
          </button>
          <div className="setup-dots" aria-label={`Шаг ${index + 1} из ${steps.length}`}>
            {steps.map((s, i) => (
              <span key={s} className={'setup-dot' + (i === index ? ' on' : i < index ? ' done' : '')} />
            ))}
          </div>
          <div className="setup-next">
            <button className="btn primary" disabled={!info || !canNext || saving} onClick={next}>
              {last ? (saving ? (withLocal ? 'Запускаю…' : 'Сохраняю…') : 'Готово') : skip ? 'Пропустить' : 'Дальше'}
              {!last && <I.Forward size={16} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
