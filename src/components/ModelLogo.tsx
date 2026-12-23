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
import salute from '../assets/model-logos/salute.png';
import k2 from '../assets/model-logos/k2.png';
import vosk from '../assets/model-logos/vosk.jpg';
import moonshine from '../assets/model-logos/moonshine.png';
import tongyi from '../assets/model-logos/tongyi.webp';
import bfl from '../assets/model-logos/bfl.webp';

const LOGOS: Record<string, string> = { qwen, gemma, nvidia, liquid, deepseek, mistral, meta, microsoft, zhipu, huggingface, salute, k2, vosk, moonshine, tongyi, bfl };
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
  return undefined;
}

/** Логотип семейства; неизвестное — обычный значок модели. */
export function ModelLogo({ family, size = 20 }: { family?: string; size?: number }) {
  const src = family ? LOGOS[family] : undefined;
  if (!src) return <I.ModelFile size={size} />;
  return <img src={src} width={size} height={size} alt="" draggable={false} data-family={family} className={family && ROUND.has(family) ? 'logo-round' : undefined} />;
}
