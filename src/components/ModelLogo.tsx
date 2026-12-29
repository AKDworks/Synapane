/*
 * Логотипы семейств моделей. Картинки лежат в проекте (без интернета).
 * Источник — @lobehub/icons-static-svg, лицензия MIT. Логотипы моделей для голоса — аватары их организаций на GitHub.
 */
import * as I from '../icons';
import deepseek from '../assets/model-logos/deepseek.svg';
import gemma from '../assets/model-logos/gemma.svg';
import huggingface from '../assets/model-logos/huggingface.svg';
import liquid from '../assets/model-logos/liquid.svg';
import meta from '../assets/model-logos/meta.svg';
import microsoft from '../assets/model-logos/microsoft.svg';
import mistral from '../assets/model-logos/mistral.svg';
import nvidia from '../assets/model-logos/nvidia.svg';
import qwen from '../assets/model-logos/qwen.svg';
import zhipu from '../assets/model-logos/zhipu.svg';
import openai from '../assets/model-logos/openai.svg';
import claude from '../assets/model-logos/claude.svg';
import gemini from '../assets/model-logos/gemini.svg';
import firefox from '../assets/model-logos/firefox.svg';
import hunyuan from '../assets/model-logos/hunyuan.svg';
import aionlabs from '../assets/model-logos/aionlabs.svg';
import grok from '../assets/model-logos/grok.svg';
import minimax from '../assets/model-logos/minimax.svg';
import nova from '../assets/model-logos/nova.svg';
import kimi from '../assets/model-logos/kimi.svg';
import cohere from '../assets/model-logos/cohere.svg';
import perplexity from '../assets/model-logos/perplexity.svg';
import ling from '../assets/model-logos/ling.svg';
import mimo from '../assets/model-logos/mimo.svg';
import sakana from '../assets/model-logos/sakana.svg';
import upstage from '../assets/model-logos/upstage.svg';
import bytedance from '../assets/model-logos/bytedance.svg';
import stepfun from '../assets/model-logos/stepfun.svg';
import ernie from '../assets/model-logos/ernie.svg';
import perceptron from '../assets/model-logos/perceptron.svg';
import inference from '../assets/model-logos/inference.svg';
import reka from '../assets/model-logos/reka.svg';
import relace from '../assets/model-logos/relace.svg';
import morph from '../assets/model-logos/morph.svg';
import reflection from '../assets/model-logos/reflection.svg';
import fireworks from '../assets/model-logos/fireworks.svg';
import ibm from '../assets/model-logos/ibm.svg';
import venice from '../assets/model-logos/venice.svg';
import openrouter from '../assets/model-logos/openrouter.svg';
import salute from '../assets/model-logos/salute.png';
import k2 from '../assets/model-logos/k2.png';
import vosk from '../assets/model-logos/vosk.jpg';
import moonshine from '../assets/model-logos/moonshine.png';
import tongyi from '../assets/model-logos/tongyi.webp';
import bfl from '../assets/model-logos/bfl.webp';

const LOGOS: Record<string, string> = { firefox, qwen, gemma, nvidia, liquid, deepseek, mistral, meta, microsoft, zhipu, huggingface, salute, k2, vosk, moonshine, tongyi, bfl, openai, claude, gemini, hunyuan, aionlabs, grok, minimax, nova, kimi, cohere, perplexity, ling, mimo, sakana, upstage, bytedance, stepfun, ernie, perceptron, inference, reka, relace, morph, reflection, fireworks, ibm, venice, openrouter };
/** Одноцветные светлые логотипы: в светлой теме их затемняет styles.css. */
const MONO = new Set(['liquid', 'openai', 'aionlabs', 'grok', 'kimi', 'mimo', 'perceptron', 'inference', 'reka', 'relace', 'reflection', 'fireworks', 'ibm', 'openrouter']);
/** Квадратные картинки (аватары) — скругляем, как значок приложения. */
const ROUND = new Set(['salute', 'k2', 'vosk', 'moonshine', 'tongyi', 'bfl']);

/** Семейство по названию файла модели: «Qwen4 14B» → qwen, «gemma 3 12b it» → gemma. */
export function familyOf(name: string): string | undefined {
  const n = name.toLowerCase();
  if (/qwen|qwq/.test(n)) return 'qwen';
  if (/gemma/.test(n)) return 'gemma';
  if (/nemotron|nvidia/.test(n)) return 'nvidia';
  if (/lfm|liquid/.test(n)) return 'liquid';
  if (/deepseek/.test(n)) return 'deepseek';
  if (/mistral|ministral|magistral|devstral|codestral/.test(n)) return 'mistral';
  if (/llama/.test(n)) return 'meta';
  if (/\bphi/.test(n)) return 'microsoft';
  if (/glm/.test(n)) return 'zhipu';
  if (/\bgpt[-\s]/.test(n)) return 'openai';
  if (/claude/.test(n)) return 'claude';
  if (/gemini/.test(n)) return 'gemini';
  if (/grok/.test(n)) return 'grok';
  if (/kimi/.test(n)) return 'kimi';
  if (/minimax/.test(n)) return 'minimax';
  if (/hunyuan/.test(n)) return 'hunyuan';
  if (/mimo/.test(n)) return 'mimo';
  if (/granite/.test(n)) return 'ibm';
  if (/ernie/.test(n)) return 'ernie';
  if (/command[-\s]/.test(n)) return 'cohere';
  return undefined;
}

/** Производитель в адресе модели OpenRouter («anthropic/claude-…») → логотип. */
const VENDORS: Record<string, string> = {
  openai: 'openai',
  anthropic: 'claude',
  qwen: 'qwen',
  mistralai: 'mistral',
  'z-ai': 'zhipu',
  deepseek: 'deepseek',
  meta: 'meta',
  'meta-llama': 'meta',
  nvidia: 'nvidia',
  microsoft: 'microsoft',
  liquid: 'liquid',
  tencent: 'hunyuan',
  'aion-labs': 'aionlabs',
  'x-ai': 'grok',
  minimax: 'minimax',
  amazon: 'nova',
  moonshotai: 'kimi',
  cohere: 'cohere',
  perplexity: 'perplexity',
  inclusionai: 'ling',
  xiaomi: 'mimo',
  sakana: 'sakana',
  upstage: 'upstage',
  bytedance: 'bytedance',
  'bytedance-seed': 'bytedance',
  stepfun: 'stepfun',
  baidu: 'ernie',
  perceptron: 'perceptron',
  'inference-net': 'inference',
  rekaai: 'reka',
  relace: 'relace',
  morph: 'morph',
  reflection: 'reflection',
  fireworks: 'fireworks',
  'ibm-granite': 'ibm',
  cognitivecomputations: 'venice',
  openrouter: 'openrouter',
};

/** Логотип модели по API; id вида «openrouter:anthropic/claude-…» или «openai:gpt-…». */
export function cloudFamily(id: string): string | undefined {
  const colon = id.indexOf(':');
  const service = id.slice(0, colon), name = id.slice(colon + 1);
  if (service === 'openai') return 'openai';
  const vendor = name.includes('/') ? name.slice(0, name.indexOf('/')) : '';
  if (vendor === 'google') return familyOf(name) ?? 'gemini';
  return VENDORS[vendor] ?? familyOf(name);
}

/** Логотип модели по API; неизвестный производитель — облако. */
export function CloudLogo({ id, size = 20 }: { id: string; size?: number }) {
  const family = cloudFamily(id);
  return family ? <ModelLogo family={family} size={size} /> : <I.Cloud size={size} />;
}

/** Логотип семейства; неизвестное — обычный значок модели. */
export function ModelLogo({ family, size = 20 }: { family?: string; size?: number }) {
  const src = family ? LOGOS[family] : undefined;
  if (!src) return <I.ModelFile size={size} />;
  return <img src={src} width={size} height={size} alt="" draggable={false} data-family={family} className={family && ROUND.has(family) ? 'logo-round' : family && MONO.has(family) ? 'logo-mono' : undefined} />;
}
