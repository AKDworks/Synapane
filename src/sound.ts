/*
 * Звук к подмигиванию логотипа. Считается на лету, без файлов.
 * Времена те же, что у анимации в Logo.tsx: поворот, два моргания, возврат.
 */

/** Один тон: частота едет от from к to, громкость быстро растёт и мягко гаснет. */
function tone(ctx: BaseAudioContext, out: AudioNode, at: number, dur: number, from: number, to: number, loud: number, rise = 0.006, glide = dur) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.setValueAtTime(from, at);
  osc.frequency.exponentialRampToValueAtTime(to, at + glide);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(loud, at + rise);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(gain).connect(out);
  osc.start(at);
  osc.stop(at + dur);
}

/** Капля: короткий подскок частоты и тихий призвук сверху, как у деревянной пластинки. */
function drop(ctx: BaseAudioContext, out: AudioNode, at: number, note: number) {
  tone(ctx, out, at, 0.3, note * 0.62, note, 0.5, 0.008, 0.055);
  tone(ctx, out, at + 0.03, 0.09, note * 4, note * 4, 0.05);
}

export function winkSound(ctx: BaseAudioContext) {
  const out = ctx.createGain();
  out.gain.value = 0.72;
  out.connect(ctx.destination);
  const t = ctx.currentTime + 0.01;
  // Поворот: мягкий подъём
  tone(ctx, out, t, 0.36, 196, 440, 0.3, 0.2, 0.32);
  // Глаза закрываются дважды, второй раз выше
  drop(ctx, out, t + 0.41, 587.33);
  drop(ctx, out, t + 0.665, 880);
  // Возврат: мягкий спуск, затихает вместе с поворотом, без хвоста
  tone(ctx, out, t + 0.82, 0.33, 440, 196, 0.3, 0.14, 0.3);
}

export function playWink() {
  try {
    const ctx = new AudioContext();
    winkSound(ctx);
    setTimeout(() => void ctx.close(), 1500);
  } catch {
    // Нет устройства вывода: остаётся одна анимация
  }
}
