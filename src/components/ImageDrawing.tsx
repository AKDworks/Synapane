import { useEffect, useRef, type CSSProperties } from 'react';

/** Размер карточки картинки в чате: и пока рисуется, и готовой — одинаковый, чтобы ничего не прыгало. */
export function imageBox(shape: unknown): CSSProperties {
  if (shape === 'portrait') return { width: 'min(280px, 100%)', aspectRatio: '832 / 1216' };
  if (shape === 'landscape') return { width: 'min(420px, 100%)', aspectRatio: '1216 / 832' };
  return { width: 'min(280px, 100%)', aspectRatio: '1 / 1' };
}

/**
 * Сколько процентов готово: подготовка (освободить видеокарту, запустить движок, прочитать модель) — до 20 %,
 * сами шаги рисования — до 95 %, сохранение — остальное.
 */
export function drawPercent(stage?: string, step?: number, steps?: number): number {
  if (stage === 'starting') return 6;
  if (stage === 'loading') return 12;
  if (stage === 'drawing') return 20 + Math.round(((step ?? 0) / (steps || 1)) * 75);
  if (stage === 'saving') return 97;
  return 2;
}

/** Цвет из темы приложения как «r,g,b» (для прозрачности на холсте). */
function rgb(el: HTMLElement, name: string, fallback: string): string {
  const probe = document.createElement('span');
  probe.style.color = `var(${name}, ${fallback})`;
  el.appendChild(probe);
  const m = getComputedStyle(probe).color.match(/\d+(\.\d+)?/g);
  probe.remove();
  return m ? m.slice(0, 3).join(',') : '128,128,128';
}

/**
 * «Волна»: сетка точек; через секунду от центра начинают спокойно расходиться волны цвета акцента. Ничего не говорит
 * о будущей картинке — просто показывает, что идёт работа.
 */
function Wave() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const accent = rgb(c, '--accent', '#d97757');
    const dot = rgb(c, '--text-primary', '#f0eee6');
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const GAP = 13; // расстояние между точками
    let raf = 0;
    let start = -1;
    const draw = (now: number) => {
      if (start < 0) start = now;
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
      const t = still ? 0 : (now - start) / 1000;
      // Первую секунду — просто серые точки, потом волна плавно набирает силу за секунду
      const on = still ? 0 : Math.min(1, Math.max(0, t - 1));
      const nx = Math.floor(w / GAP);
      const ny = Math.floor(h / GAP);
      const ox = (w - (nx - 1) * GAP) / 2;
      const oy = (h - (ny - 1) * GAP) / 2;
      for (let y = 0; y < ny; y++)
        for (let x = 0; x < nx; x++) {
          const cx = ox + x * GAP;
          const cy = oy + y * GAP;
          const wave = Math.sin(Math.hypot(cx - w / 2, cy - h / 2) * 0.06 - t * 3.2);
          const k = Math.max(0, wave) ** 4 * on;
          g.fillStyle = k > 0.25 ? `rgba(${accent},${0.25 + 0.75 * k})` : `rgba(${dot},${0.1 + 0.1 * Math.max(0, wave) * on})`;
          g.beginPath();
          g.arc(cx, cy, 1.2 + k * 2.6, 0, Math.PI * 2);
          g.fill();
        }
      if (!still) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} className="image-drawing-wave" aria-hidden="true" />;
}

/**
 * Картинка рисуется: квадратная карточка с «Волной», под ней «Рисую… N %» и, если можно, «Остановить».
 * Форма нужной картинки неважна.
 */
export function DrawingCard({ stage, step, steps, onStop }: { stage?: string; step?: number; steps?: number; onStop?: () => void }) {
  const pct = drawPercent(stage, step, steps);
  return (
    <div className="image-drawing" style={{ width: imageBox('square').width }} role="status" aria-label="Рисую изображение">
      <div className="image-drawing-card" style={imageBox('square')}>
        <Wave />
      </div>
      <div className="image-drawing-row">
        <span className="image-drawing-pct">Рисую… {pct} %</span>
        {onStop && (
          <button className="btn small image-drawing-stop" onClick={onStop}>
            <span className="image-drawing-stop-icon" aria-hidden="true" />
            Остановить
          </button>
        )}
      </div>
    </div>
  );
}
