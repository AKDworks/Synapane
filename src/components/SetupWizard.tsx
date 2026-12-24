/*
 * Первоначальная настройка: как открывать Synapane, где llama-server, какая модель, сколько памяти, имя.
 * Без неё модель не запускается. Всё, что Synapane нашёл сам, уже подставлено — остаётся «Дальше».
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { quantOf } from '../api/logic';
import * as I from '../icons';
import { api, CONTEXT_SCALES, type ContextScale, type DownloadState, type ImageModel, type ModelCaps, type SetupInfo, type SetupModel, type VoiceModel } from '../api';
import { Logo } from './Logo';
import { ModelLogo, familyOf } from './ModelLogo';

type Step = 'open' | 'server' | 'model' | 'memory' | 'voice' | 'name';
const STEPS: Step[] = ['open', 'server', 'model', 'memory', 'voice', 'name'];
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

/**
 * Пометка «влезет ли»: целиком в видеокарту — быстро. Модели-«смеси» (A3B, A4B… в названии: из всех параметров
 * работают лишь несколько миллиардов на каждое слово) llama.cpp сама раскладывает: редко нужное — в оперативную
 * память, и скорость почти не страдает. Остальное, что не влезло, — заметно медленнее.
 */
export function FitLabel({ name, sizeMb, info }: { name: string; sizeMb: number; info: Pick<SetupInfo, 'gpu' | 'ramMb'> }) {
  if (!info.gpu) return null;
  if (spareMb({ sizeMb }, info.gpu.totalMb) >= 0) return <span className="setup-fit ok">Полностью в видеопамяти</span>;
  const moe = /\bA\d+(\.\d+)?B\b/i.test(name);
  // Остаток модели помещается в оперативную память с запасом для Windows и программ
  if (moe && sizeMb * 1.05 <= info.gpu.totalMb + info.ramMb * 0.6) return <span className="setup-fit ok">Частично в ОЗУ, скорость сохраняется</span>;
  if (sizeMb > info.gpu.totalMb + info.ramMb * 0.9) return <span className="setup-fit slow">Не хватит памяти</span>;
  // На процессоре остаётся больше трети обычной модели — ответы идут по паре слов в секунду
  if (!moe && info.gpu.totalMb - 900 < sizeMb * 0.63) return <span className="setup-fit slow">В основном в ОЗУ, будет медленно</span>;
  return <span className="setup-fit slow">Превышает видеопамять, скорость ниже</span>;
}

const Tags = ({ list }: { list: (string | false | undefined)[] }) => (
  <span className="model-tags">
    {list.filter(Boolean).map((t) => (
      <span key={t as string} className="model-tag">
        {t}
      </span>
    ))}
  </span>
);

/** Метки «что умеет модель» на карточке языковой модели. */
export function CapTags({ m }: { m: ModelCaps }) {
  const k = m.maxContext ? Math.round(m.maxContext / 1024) : 0;
  return (
    <Tags
      list={[
        m.vision ? 'Видит картинки' : 'Только текст',
        m.thinking && 'Размышляет',
        m.tools && 'Инструменты',
        !!k && `Контекст до ${k >= 1000 ? `${Math.round(k / 1024)} млн` : `${k} тыс.`}`,
      ]}
    />
  );
}

/** То же для модели, которая рисует. */
export function ImageDesc({ v }: { v: ImageModel }) {
  return (
    <>
      <span className="model-desc">{v.desc}</span>
      <span className="model-meta">
        {v.author} · {gb(v.sizeMb)} ГБ
        {v.fits !== undefined &&
          (v.fits ? <span className="setup-fit ok">Полностью в видеопамяти</span> : <span className="setup-fit slow">Частично в ОЗУ, рисует медленнее</span>)}
      </span>
      <Tags list={['Рисует', v.edit && 'Меняет готовые картинки', v.lettering && 'Пишет текст']} />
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

/** Строка «скачать»: название, размер или полоска загрузки, кнопка «Скачать / Стоп / Продолжить». */
/** Описание модели для голоса: сверху чем хороша, снизу автор, размер и языки метками. */
export function VoiceDesc({ v }: { v: VoiceModel }) {
  return (
    <>
      <span className="model-desc">{v.desc}</span>
      <span className="model-meta">
        {v.author} · {v.sizeMb} МБ
        {v.langs.split(/,\s*/).map((l) => (
          <span key={l} className="model-tag">
            {l.charAt(0).toUpperCase() + l.slice(1)}
          </span>
        ))}
      </span>
    </>
  );
}

export function DownloadRow({
  title,
  desc,
  icon,
  link,
  job,
  onStart,
  onStop,
  onCancel,
}: {
  title: string;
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
        <span className="setup-choice-title">{title}</span>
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
        <button className="icon-btn small setup-hf" aria-label="Другие версии на Hugging Face" data-tip="" onClick={() => window.open(link, '_blank', 'noopener')}>
          <ModelLogo family="huggingface" size={18} />
        </button>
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
  return { jobs, start, stop, discard, error };
}

export function SetupWizard({ onDone, onCancel }: { onDone: () => void; onCancel?: () => void }) {
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [step, setStep] = useState<Step>('open');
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
        setOpenIn(s.openIn);
        setServer(s.server);
        setModels(s.models);
        setModel(s.model);
        setScale(s.contextScale);
        setName(s.name);
      },
      (e) => setError((e as Error).message),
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
    const c = info?.catalog.find((x) => x.id === d.id);
    setModels((ms) => (ms.some((m) => m.path.toLowerCase() === d.path.toLowerCase()) ? ms : [...ms, { path: d.path, name: c?.name ?? d.id, sizeMb: c?.sizeMb ?? d.totalMb }]));
    setModel((cur) => cur ?? d.path);
  });

  // Модели из каталога, которых ещё нет в списке найденных
  const toDownload = (info?.catalog ?? []).filter((c) => !models.some((m) => c.path && m.path.toLowerCase() === c.path.toLowerCase()) && jobs[c.id]?.state !== 'done');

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

  const index = STEPS.indexOf(step);
  const canNext = step === 'server' ? !!server : step === 'model' ? !!model : true;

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
    if (!server || !model) return;
    setSaving(true);
    setError('');
    try {
      await api.finishSetup({ openIn, server, model, contextScale: scale, name, ...(voice ? { voice } : {}) });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  const next = () => (index < STEPS.length - 1 ? setStep(STEPS[index + 1]) : finish());
  const back = () => index > 0 && setStep(STEPS[index - 1]);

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
            {step === 'open' && (
              <>
                <h1>Как открывать Synapane</h1>
                <div className="setup-choices" role="radiogroup">
                  <Choice
                    icon={<I.OpenBrowser size={20} />}
                    title="В браузере"
                    desc="Вкладка в вашем браузере"
                    badge={<span className="setup-badge">По умолчанию</span>}
                    active={openIn === 'browser'}
                    onClick={() => setOpenIn('browser')}
                  />
                  <Choice
                    icon={<I.OpenApp size={20} />}
                    title="Приложение"
                    desc="Своё окно, как у обычной программы"
                    active={openIn === 'app'}
                    onClick={() => setOpenIn('app')}
                  />
                </div>
              </>
            )}

            {step === 'server' && (
              <>
                <h1>Программа для запуска модели</h1>
                <p className="setup-lead">Synapane запускает модель через llama-server из llama.cpp.</p>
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
                    desc={info.gpu ? `Официальная сборка для ${info.gpu.name.replace(/^(NVIDIA (GeForce )?|AMD )/, "")}` : 'Официальная сборка для вашего компьютера'}
                    job={jobs.server}
                    onStart={() => startDownload('server')}
                    onStop={() => stopDownload('server')}
                    onCancel={() => discardDownload('server')}
                  />
                )}
                <button className="btn setup-pick" disabled={picking} onClick={() => pickFile('server')}>
                  <I.Folder size={15} />
                  {server ? 'Указать другой' : 'У меня уже есть — указать файл'}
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
                          desc={
                            <>
                              {gb(m.sizeMb)} ГБ{quantOf(m.path) && ` · ${quantOf(m.path)}`}
                              <FitLabel name={m.name} sizeMb={m.sizeMb} info={info} />
                            </>
                          }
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
                    {toDownload.map((c) => {
                      return (
                        <DownloadRow
                          key={c.id}
                          title={c.name}
                          icon={<ModelLogo family={c.family} />}
                          link={c.link}
                          desc={
                            <>
                              <span className="model-desc">{c.desc}</span>
                              <span className="model-meta">
                                {gb(c.sizeMb)} ГБ{c.quant && ` · ${c.quant}`}
                                <FitLabel name={c.name} sizeMb={c.sizeMb} info={info} />
                              </span>
                              <CapTags m={c} />
                            </>
                          }
                          job={jobs[c.id]}
                          onStart={() => startDownload(c.id)}
                          onStop={() => stopDownload(c.id)}
                          onCancel={() => discardDownload(c.id)}
                        />
                      );
                    })}
                  </>
                )}
                </SetupList>
                <button className="btn setup-pick" disabled={picking} onClick={() => pickFile('model')}>
                  <I.Folder size={15} />
                  {models.length ? 'Выбрать файл .gguf' : 'У меня уже есть — выбрать файл .gguf'}
                </button>
              </>
            )}

            {step === 'memory' && (
              <>
                <h1>Память модели</h1>
                <p className="setup-lead">
                  {info.gpu
                    ? `${info.gpu.name} · ${gb(info.gpu.totalMb)} ГБ видеопамяти`
                    : 'Отдельную видеокарту не нашёл, советую обычный размер.'}
                </p>
                <SetupList role="radiogroup">
                  {CONTEXT_SCALES.map((n) => (
                    <Choice
                      key={n}
                      title={`${Math.round((info.baseContextSize * n) / 1024)} тыс. токенов`}
                      desc={
                        n === 1
                          ? 'Быстрее всего, короткие разговоры'
                          : n === 2
                            ? 'Длиннее разговоры'
                            : n === 4
                              ? 'Длинные разговоры и работа агента'
                              : n === 8
                                ? 'Большие проекты, нужно больше видеопамяти'
                                : n === 16
                                  ? 'Очень большие проекты'
                                  : 'Максимум для самых больших проектов'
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
                <p className="setup-lead">Для голосового ввода. Работает на процессоре, видеопамять не занимает.</p>
                <SetupList>
                  {voices.map((v) =>
                    v.path ? (
                      <Choice
                        key={v.id}
                        icon={<ModelLogo family={v.family} />}
                        title={v.name}
                        desc={<VoiceDesc v={v} />}
                        active={voice === v.id}
                        onClick={() => setVoice(voice === v.id ? null : v.id)}
                      />
                    ) : (
                      <DownloadRow
                        key={v.id}
                        title={v.name}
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
            <I.Back size={15} />
            Назад
          </button>
          <div className="setup-dots" aria-label={`Шаг ${index + 1} из ${STEPS.length}`}>
            {STEPS.map((s, i) => (
              <span key={s} className={'setup-dot' + (i === index ? ' on' : i < index ? ' done' : '')} />
            ))}
          </div>
          <div className="setup-next">
            <button className="btn primary" disabled={!info || !canNext || saving} onClick={next}>
              {step === 'name' ? (saving ? 'Запускаю…' : 'Готово') : step === 'voice' && !voice ? 'Пропустить' : 'Дальше'}
              {step !== 'name' && <I.Forward size={15} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
