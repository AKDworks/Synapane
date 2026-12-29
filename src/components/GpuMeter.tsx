/*
 * Видеокарта: строка в меню модели (сколько памяти свободно) и окно, которое она открывает:
 * шкала-«заряд» видеопамяти, график нагрузки за минуту, скорость ответа, нагрев и «Освободить».
 */
import { useEffect, useRef, useState } from 'react';
import * as I from '../icons';
import { api, type GpuInfo } from '../api';
import { useDismiss } from './Overlays';

const gb = (mb: number) => (mb / 1024).toFixed(1).replace('.', ',');

/** Последние данные: строка и окно открываются сразу, без пустого места. */
let last: GpuInfo | null = null;
export const refreshGpu = () => api.getGpu().then((g) => (last = g));

const freeOf = (g: GpuInfo) => Math.max(0, g.totalMb - g.usedMb);

/** Строка «Видеокарта» в меню модели. */
export function GpuRow({ onOpen }: { onOpen: () => void }) {
  const [gpu, setGpu] = useState(last);
  useEffect(() => void refreshGpu().then(setGpu, () => {}), []);
  if (!gpu) return null;
  return (
    <button className="option" onClick={onOpen}>
      <span className="option-text">
        <span className="option-title">Видеокарта</span>
      </span>
      <span className="option-side">{gb(freeOf(gpu))} ГБ свободно</span>
      <I.CaretRight size={14} className="option-go" />
    </button>
  );
}

/** График нагрузки: линия и заливка под ней. 0–100 % → высота. */
function LoadGraph({ load }: { load: number[] }) {
  const W = 200;
  const H = 44;
  if (load.length < 2) return <div className="gpu-graph" />;
  const step = W / (load.length - 1);
  const pts = load.map((v, i) => `${(i * step).toFixed(1)},${(H - 2 - (Math.min(100, v) / 100) * (H - 4)).toFixed(1)}`);
  return (
    <svg className="gpu-graph" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <path className="gpu-graph-fill" d={`M0,${H} L${pts.join(' L')} L${W},${H} Z`} />
      <polyline className="gpu-graph-line" points={pts.join(' ')} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function GpuPop({
  open,
  onClose,
  tps,
  asleep,
  locked,
  onUnload,
  onWake,
}: {
  open: boolean;
  onClose: () => void;
  /** Скорость последнего (или текущего) ответа, токенов в секунду. */
  tps?: number;
  /** Модель выгружена кнопкой «Освободить». */
  asleep: boolean;
  /** Модель сейчас отвечает — выгружать нельзя. */
  locked?: boolean;
  onUnload: () => Promise<void>;
  onWake: () => void;
}) {
  const [gpu, setGpu] = useState(last);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, onClose, ref);

  // Окно открыто — обновляем каждые 2 с (как приходят данные), закрыто — не спрашиваем
  useEffect(() => {
    if (!open) return;
    let stop = false;
    let timer: number | undefined;
    const tick = async () => {
      if (!document.hidden) {
        const g = await refreshGpu().catch(() => last);
        if (stop) return;
        setGpu(g);
      }
      timer = window.setTimeout(tick, 2000);
    };
    setGpu(last);
    tick();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [open, asleep]);

  if (!gpu) return null;
  const model = asleep ? 0 : (gpu.modelMb ?? 0);
  const other = Math.max(0, gpu.usedMb - model);
  const pct = (mb: number) => `${Math.min(100, (mb / gpu.totalMb) * 100)}%`;

  const release = async () => {
    setBusy(true);
    try {
      await onUnload();
      setGpu(await refreshGpu());
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={ref} className={'gpu-pop' + (open ? ' open' : '')} role="dialog" aria-label="Видеокарта">
      <div className="gpu-scale" aria-hidden="true">
        {model > 0 && <div className="gpu-seg model" style={{ height: pct(model) }} />}
        {other > 0 && <div className="gpu-seg other" style={{ height: pct(other) }} />}
      </div>
      <div className="gpu-main">
        <div className="gpu-free">
          <span className="gpu-big">{gb(freeOf(gpu))} ГБ</span>
          <span className="gpu-sub">свободно из {Math.round(gpu.totalMb / 1024)}</span>
        </div>
        <div className="gpu-legend">
          {asleep ? (
            <span>Модель выгружена</span>
          ) : gpu.onCpu ? (
            <span>Модель на процессоре</span>
          ) : (
            model > 0 && (
              <span>
                <i className="model" />
                Модель {gb(model)}
              </span>
            )
          )}
          <span>
            <i className="other" />
            {model > 0 ? 'Другие' : 'Занято'} {gb(other)}
          </span>
        </div>
        <LoadGraph load={gpu.load} />
        <div className="gpu-foot">
          <div className="gpu-stats">
            {!asleep && tps !== undefined && (
              <div>
                <span className="gpu-num">{tps.toFixed(1).replace('.', ',')}</span>
                <span className="gpu-sub">ток/с</span>
              </div>
            )}
            {gpu.temperature !== undefined && (
              <div>
                <span className="gpu-num">{gpu.temperature} °C</span>
                <span className="gpu-sub">нагрев</span>
              </div>
            )}
          </div>
          {asleep ? (
            <button className="btn small" onClick={onWake}>
              <I.Power size={14} />
              Загрузить
            </button>
          ) : (
            <button className="btn small" disabled={busy || locked} onClick={release}>
              <I.Power size={14} />
              {busy ? 'Освобождаю…' : 'Освободить'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
