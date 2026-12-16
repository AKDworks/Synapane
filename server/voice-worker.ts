/*
 * Распознавание речи в отдельном процессе: модель загружается один раз (около 2 секунд) и дальше
 * отвечает за доли секунды. Помощник не подвисает, пока идёт распознавание, а чтобы освободить память,
 * процесс просто закрывают. Связь — только через канал с родителем, без сети.
 */
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type { VoiceKind } from './download.ts';

type Msg = { type: 'load'; dir: string; kind: VoiceKind } | { type: 'run'; id: number; samples: Float32Array };

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let sherpa: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let rec: any = null;
let kind: VoiceKind = 'nemo';

const send = (m: object) => process.send?.(m);
const threads = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)));

function load(dir: string, k: VoiceKind) {
  sherpa ??= require('sherpa-onnx-node');
  kind = k;
  const f = (name: string) => path.join(dir, name);
  const base = { tokens: f('tokens.txt'), numThreads: threads, provider: 'cpu', debug: 0 };
  const featConfig = { sampleRate: 16000, featureDim: 80 };
  if (k === 'moonshine') {
    rec = new sherpa.OfflineRecognizer({ featConfig, modelConfig: { ...base, moonshine: { encoder: f('encoder_model.ort'), mergedDecoder: f('decoder_model_merged.ort') } } });
    return;
  }
  const transducer = {
    encoder: f('encoder.int8.onnx'),
    decoder: f('decoder.onnx'),
    joiner: f(k === 'nemo' ? 'joiner.onnx' : 'joiner.int8.onnx'),
  };
  rec =
    k === 'streaming'
      ? new sherpa.OnlineRecognizer({ featConfig, modelConfig: { ...base, transducer } })
      : new sherpa.OfflineRecognizer({ featConfig, modelConfig: { ...base, transducer, ...(k === 'nemo' ? { modelType: 'nemo_transducer' } : {}) } });
}

function recognize(samples: Float32Array): string {
  const s = rec.createStream();
  s.acceptWaveform({ sampleRate: 16000, samples });
  if (kind === 'streaming') {
    // Потоковой модели нужен хвост тишины, чтобы договорить последнее слово
    s.acceptWaveform({ sampleRate: 16000, samples: new Float32Array(8000) });
    s.inputFinished();
    while (rec.isReady(s)) rec.decode(s);
  } else rec.decode(s);
  const text = String(rec.getResult(s).text ?? '').trim();
  // Модели без пунктуации пишут всё строчными — первую букву делаем заглавной
  return kind === 'transducer' || kind === 'streaming' ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

process.on('message', (m: Msg) => {
  try {
    if (m.type === 'load') {
      load(m.dir, m.kind);
      send({ type: 'ready' });
    } else send({ type: 'result', id: m.id, text: recognize(m.samples) });
  } catch (e) {
    send({ type: 'error', id: m.type === 'run' ? m.id : undefined, message: (e as Error).message });
  }
});
// Помощник закрылся — закрываемся и мы
process.on('disconnect', () => process.exit(0));
