/*
 * Маленький переводчик Firefox с русского на английский: движок Bergamot (WebAssembly) в отдельном потоке.
 * Поток живёт один перевод и отдаёт память. workerData: engine — папка движка, model — папка модели, text.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { parentPort, workerData } from 'node:worker_threads';

/** Слова для рисования, которых маленькая модель не знает: подставляем английские до перевода. */
const WORDS: [string, string][] = [
  ['цундере', 'tsundere'],
  ['яндере', 'yandere'],
  ['кудере', 'kuudere'],
  ['(?:стрижк(?:а|ой) )?каре', 'bob cut'],
  ['косух(?:а|е|у|и|ой)', 'leather jacket'],
  ['водолазк(?:а|е|у|и|ой)', 'turtleneck'],
  ['(?:худи|толстовк(?:а|е|у|ой|и) с капюшоном)', 'hoodie'],
  ['гольф(?:ы|ах|ами)', 'knee socks'],
  ['кед(?:ы|ах|ами)', 'sneakers'],
  ['подтяжк(?:и|ах|ами)', 'suspenders'],
  ['краснеет', 'blushing'],
  ['маяк', 'lighthouse'],
  ['охапк(?:а|е|у|и|ой) полевых цветов', 'bouquet of wildflowers'],
];
/** Кадр: эти слова модель путает, поэтому ставим их готовыми в конец. */
const FRAMES: Record<string, string> = {
  'по пояс': 'upper body',
  'по плечи': 'portrait',
  'в полный рост': 'full body',
  'крупный план': 'close-up',
  'вид сзади': 'from behind',
  'вид сбоку': 'from side',
  'вид сверху': 'from above',
  'вид снизу': 'from below',
};
const FRAME = new RegExp(`,\\s*(${Object.keys(FRAMES).join('|')})(?=\\s*(?:,|\\.|$))`, 'gi');

/** Умножение матриц: сборка движка ждёт эти функции снаружи, запасные лежат в ней самой. */
const GEMM = {
  int8_prepare_a: 'int8PrepareAFallback',
  int8_prepare_b: 'int8PrepareBFallback',
  int8_prepare_b_from_transposed: 'int8PrepareBFromTransposedFallback',
  int8_prepare_b_from_quantized_transposed: 'int8PrepareBFromQuantizedTransposedFallback',
  int8_prepare_bias: 'int8PrepareBiasFallback',
  int8_multiply_and_add_bias: 'int8MultiplyAndAddBiasFallback',
  int8_select_columns_of_b: 'int8SelectColumnsOfBFallback',
};
const CONFIG = `beam-size: 1
normalize: 1.0
word-penalty: 0
cpu-threads: 0
gemm-precision: int8shiftAlphaAll
skip-cost: true
alignment: soft
quiet: true
quiet-translation: true
max-length-break: 128
mini-batch-words: 1024
workspace: 128
max-length-factor: 2.0
`;

/** Движок собран Emscripten без описания типов. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
function loadEngine(dir: string): Promise<Any> {
  const g = globalThis as Any;
  // Код движка рассчитан на браузер
  g.self = g;
  g.location = { href: 'file:///bergamot.js' };
  return new Promise((resolve, reject) => {
    g.Module = {
      instantiateWasm(info: Any, accept: (i: WebAssembly.Instance) => void) {
        const wasm_gemm = Object.fromEntries(Object.entries(GEMM).map(([k, name]) => [k, (...a: unknown[]) => g.Module.asm[name](...a)]));
        WebAssembly.instantiate(fs.readFileSync(path.join(dir, 'bergamot-translator-worker.wasm')), { ...info, wasm_gemm }).then(({ instance }) => accept(instance), reject);
        return {};
      },
      onRuntimeInitialized: () => resolve(g.Module),
    };
    vm.runInThisContext(fs.readFileSync(path.join(dir, 'bergamot-translator-worker.js'), 'utf8'));
  });
}

async function translate(engine: string, model: string, text: string): Promise<string> {
  const M = await loadEngine(engine);
  const memory = (name: string, align: number) => {
    const b = fs.readFileSync(path.join(model, name));
    const m = new M.AlignedMemory(b.length, align);
    m.getByteArrayView().set(b);
    return m;
  };
  const vocabs = new M.AlignedMemoryList();
  vocabs.push_back(memory('vocab.bin', 64));
  const loaded = new M.TranslationModel(CONFIG, memory('model.bin', 256), memory('lex.bin', 64), vocabs, null);
  const frames: string[] = [];
  let ru = text.trim().replace(FRAME, (_, f: string) => (frames.push(FRAMES[f.toLowerCase()]), ''));
  for (const [word, en] of WORDS) ru = ru.replace(new RegExp(`(?<![а-яё])(?:${word})(?![а-яё])`, 'gi'), en);
  const input = new M.VectorString();
  input.push_back(ru);
  const options = new M.VectorResponseOptions();
  options.push_back({ alignment: false, html: false, qualityScores: false });
  const out: string = new M.BlockingService({ cacheSize: 0 }).translate(loaded, input, options).get(0).getTranslatedText().trim();
  return frames.length ? [out.replace(/\.$/, ''), ...frames].join(', ') : out;
}

const { engine, model, text } = workerData as { engine: string; model: string; text: string };
translate(engine, model, text).then(
  (out) => parentPort!.postMessage({ text: out }),
  (e) => parentPort!.postMessage({ error: String((e as Error)?.message ?? e) }),
);
