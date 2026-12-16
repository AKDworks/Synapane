/*
 * Запись с микрофона для голосового ввода: звук сразу 16 кГц, моно, float32 — то, что ждёт модель распознавания.
 * Браузер сам понижает частоту (AudioContext с sampleRate 16000), а AudioWorklet собирает отсчёты.
 * Попутно считаем громкость — для полоски в поле ввода и чтобы находить паузы между фразами.
 */

const WORKLET = `
class SynRec extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor('syn-rec', SynRec);
`;

/** Громкость считаем кусками по 50 мс. */
export const LEVEL_SAMPLES = 800;

export interface Recording {
  /** Сколько отсчётов записано. */
  length: () => number;
  /** Кусок записи [from, to) — копия. */
  slice: (from: number, to?: number) => Float32Array;
  /** Закончить запись (последний кусок успевает дойти). */
  stop: () => Promise<void>;
  /** Бросить запись. */
  cancel: () => void;
}

/** onLevel — громкость 0…1 каждые 50 мс и сколько отсчётов записано к этому моменту. */
export async function startRecording(onLevel?: (level: number, at: number) => void): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const ctx = new AudioContext({ sampleRate: 16000 });
  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
  try {
    await ctx.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  const src = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, 'syn-rec');
  // Один растущий буфер: куски записи достаются копированием, без склейки всего заново
  let buf = new Float32Array(16000 * 30);
  let len = 0;
  let sum = 0;
  let count = 0;
  node.port.onmessage = (e: MessageEvent<Float32Array>) => {
    const d = e.data;
    if (len + d.length > buf.length) {
      const next = new Float32Array(buf.length * 2);
      next.set(buf.subarray(0, len));
      buf = next;
    }
    buf.set(d, len);
    len += d.length;
    if (!onLevel) return;
    for (const v of d) sum += v * v;
    count += d.length;
    if (count >= LEVEL_SAMPLES) {
      const rms = Math.sqrt(sum / count);
      // Речь обычно 0,01–0,2 — растягиваем, чтобы тихое тоже было видно
      onLevel(Math.min(1, Math.sqrt(rms * 8)), len);
      sum = 0;
      count = 0;
    }
  };
  src.connect(node);
  const close = () => {
    src.disconnect();
    node.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
  };
  return {
    length: () => len,
    slice: (from, to = len) => buf.slice(Math.max(0, from), Math.min(len, to)),
    stop: async () => {
      await new Promise((r) => setTimeout(r, 120));
      close();
    },
    cancel: close,
  };
}
