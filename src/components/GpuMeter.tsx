/*
 * Значок видеокарты под полем ввода и окно при наведении:
 * шкала-«заряд» видеопамяти, график нагрузки за минуту, скорость ответа, нагрев и «Освободить».
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import * as I from '../icons';
import { api, type GpuInfo } from '../api';
import { useDismiss } from './Overlays';

const gb = (mb: number) => (mb / 1024).toFixed(1).replace('.', ',');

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

export function GpuMeter({
  tps,
  asleep,
  locked,
  onUnload,
  onWake,
}: {
  /** Скорость последнего (или текущего) ответа, токенов в секунду. */
  tps?: number;
  /** Модель выгружена кнопкой «Освободить». */
  asleep: boolean;
  /** Модель сейчас отвечает — выгружать нельзя. */
  locked?: boolean;
  onUnload: () => Promise<void>;
  onWake: () => void;
}) {
  const [gpu, setGpu] = useState<GpuInfo | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // Окно открывается нажатием (не наведением): мышь, идущая к микрофону, его не задевает
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), ref);

  // Окно открыто — обновляем каждые 2 с (как приходят данные), закрыто — изредка, ради цвета значка
  useEffect(() => {
    let stop = false;
    let timer: number | undefined;
    const tick = async () => {
      if (!document.hidden) {
        const g = await api.getGpu();
        if (stop) return;
        setGpu(g);
      }
      timer = window.setTimeout(tick, open ? 2000 : 10_000);
    };
    tick();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [open, asleep]);

  if (!gpu) return null;
  const free = Math.max(0, gpu.totalMb - gpu.usedMb);
  const model = asleep ? 0 : (gpu.modelMb ?? 0);
  const other = Math.max(0, gpu.usedMb - model);
  const pct = (mb: number) => `${Math.min(100, (mb / gpu.totalMb) * 100)}%`;
  const level = gpu.usedMb > gpu.totalMb * 0.95 ? 'danger' : gpu.usedMb > gpu.totalMb * 0.85 ? 'warn' : '';

  const release = async () => {
    setBusy(true);
    try {
      await onUnload();
      setGpu(await api.getGpu());
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      ref={ref}
      className={'gpu-meter ' + level + (open ? ' open' : '')}
      tabIndex={0}
      role="button"
      aria-expanded={open}
      aria-label={`Видеокарта: свободно ${gb(free)} ГБ из ${Math.round(gpu.totalMb / 1024)}`}
      data-tip=""
      onClick={(e: MouseEvent) => !(e.target as HTMLElement).closest('.gpu-pop') && setOpen((o) => !o)}
      onKeyDown={(e: KeyboardEvent) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOpen((o) => !o))}
    >
      <I.Gpu size={18} />
      <div className="gpu-pop">
        <div className="gpu-scale" aria-hidden="true">
          {model > 0 && <div className="gpu-seg model" style={{ height: pct(model) }} />}
          {other > 0 && <div className="gpu-seg other" style={{ height: pct(other) }} />}
        </div>
        <div className="gpu-main">
          <div className="gpu-free">
            <span className="gpu-big">{gb(free)} ГБ</span>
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
                <I.Power size={13} />
                Загрузить
              </button>
            ) : (
              <button className="btn small" disabled={busy || locked} onClick={release}>
                <I.Power size={13} />
                {busy ? 'Освобождаю…' : 'Освободить'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
