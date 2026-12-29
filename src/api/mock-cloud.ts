/*
 * Модели по API для заглушки (npm run dev): кусочек списка OpenRouter от 25 декабря 2026 года.
 * Настоящий список помощник берёт у сервиса сам.
 */
import type { CloudModel, CloudService, CloudUsageDay } from './types';

/** Имя у сервиса, название, память, видит ли картинки, размышляет ли, цена запроса и ответа за миллион токенов. */
const LIST: [string, string, number, boolean, boolean, number, number][] = [
  // С ?cloud первые три уже добавлены, а расходы показаны по первым четырём
  ['openai/gpt-6.3-astra', 'GPT-6.3 Astra', 1050000, true, true, 8, 40],
  ['anthropic/claude-opus-5.6', 'Claude Opus 5.6', 1000000, true, true, 4, 20],
  ['deepseek/deepseek-v4.1-flash-1214', 'DeepSeek V4.1 Flash 1214', 1048576, true, true, 0.02, 0.1],
  ['z-ai/glm-5.3-flash', 'GLM 5.3 Flash', 1048576, true, true, 0.075, 0.25],
  ['openai/gpt-6.2-sol', 'GPT-6.2 Sol', 1050000, true, true, 2, 10],
  ['anthropic/claude-sonnet-5.6', 'Claude Sonnet 5.6', 1000000, true, true, 2, 10],
  ['google/gemini-helium', 'Gemini Helium', 1048576, true, true, 1.5, 7.5],
  ['qwen/qwen4-35b-a3b', 'Qwen4 35B A3B', 1048576, true, true, 0.02, 0.15],
  ['z-ai/glm-5.3:free', 'GLM 5.3', 1048576, false, true, 0, 0],
  ['google/gemma-4-31b-it:free', 'Gemma 4 31B', 262144, true, true, 0, 0],
  ['nvidia/nemotron-3.5-super-vl:free', 'Nemotron 3.5 Super VL', 1000000, true, true, 0, 0],
  ['openai/gpt-6-luna', 'GPT-6 Luna', 1050000, true, true, 0.1, 0.5],
  ['anthropic/claude-haiku-5.5', 'Claude Haiku 5.5', 1000000, true, true, 0.1, 0.5],
  ['qwen/qwen4-max', 'Qwen4 Max', 1000000, true, true, 1.425, 4.275],
  ['mistralai/mistral-5-flash', 'Mistral 5 Flash', 1048576, true, true, 0.084, 0.24],
  ['mistralai/mistral-5-nano', 'Mistral 5 Nano', 1048576, true, true, 0.042, 0.12],
  ['meta/muse-ember-1.1', 'Muse Ember 1.1', 1048576, true, true, 0.07, 0.35],
  ['google/gemini-4-hydrogen', 'Gemini 4 Hydrogen', 1048576, true, true, 1.5, 7.5],
  ['google/gemini-3.8-flash', 'Gemini 3.8 Flash', 1048576, true, true, 0.825, 4.125],
  ['moonshotai/kimi-k3.1-pro', 'Kimi K3.1 Pro', 1048576, true, true, 0.3, 8],
  ['x-ai/grok-4.7', 'Grok 4.7', 500000, true, true, 2, 6],
  ['z-ai/glm-5.4', 'GLM 5.4', 1048576, true, true, 1.4, 4.4],
  ['deepseek/deepseek-v4.1-flash', 'DeepSeek V4.1 Flash', 1048576, true, true, 0.13, 0.59],
  ['meta/muse-spark-1.3', 'Muse Spark 1.3', 1048576, true, true, 1.25, 4.25],
  ['qwen/qwen3.8-flash', 'Qwen3.8 Flash', 1000000, true, true, 0.15, 0.47],
  ['google/gemma-4-26b-a4b-it:free', 'Gemma 4 26B A4B', 262144, true, true, 0, 0],
  ['nvidia/nemotron-3.5-lightning:free', 'Nemotron 3.5 Lightning', 1000000, false, true, 0, 0],
  ['prime-intellect/intellect-4:free', 'INTELLECT-4', 1048576, false, true, 0, 0],
  ['particle-ai/particle-1:free', 'Particle-1', 1048576, true, true, 0, 0],
  ['mistralai/pixtral-large-2502', 'Pixtral Large 2502', 128000, true, false, 2, 6],
];

/** Параметры в миллиардах, где их нет в названии, и оценка Artificial Analysis. Остальные число не раскрывают. */
const SIZE: Record<string, number> = {
  'deepseek/deepseek-v4.1-flash-1214': 552,
  'z-ai/glm-5.3-flash': 320,
  'qwen/qwen4-35b-a3b': 35,
  'z-ai/glm-5.3:free': 753.33,
  'google/gemma-4-31b-it:free': 31,
  'nvidia/nemotron-3.5-super-vl:free': 120,
  'mistralai/mistral-5-flash': 422,
  'mistralai/mistral-5-nano': 95,
  'moonshotai/kimi-k3.1-pro': 2800,
  'z-ai/glm-5.4': 753.99,
  'deepseek/deepseek-v4.1-flash': 552,
  'google/gemma-4-26b-a4b-it:free': 26,
  'nvidia/nemotron-3.5-lightning:free': 30,
  'prime-intellect/intellect-4:free': 284,
};
const SMART: Record<string, number> = {
  'openai/gpt-6.3-astra': 61,
  'anthropic/claude-opus-5.6': 65,
  'deepseek/deepseek-v4.1-flash-1214': 40,
  'z-ai/glm-5.3-flash': 26,
  'openai/gpt-6.2-sol': 54,
  'anthropic/claude-sonnet-5.6': 59,
  'google/gemini-helium': 55,
  'qwen/qwen4-35b-a3b': 24,
  'nvidia/nemotron-3.5-super-vl:free': 13,
  'openai/gpt-6-luna': 24,
  'anthropic/claude-haiku-5.5': 34,
  'qwen/qwen4-max': 39,
  'mistralai/mistral-5-flash': 37,
  'mistralai/mistral-5-nano': 34,
  'meta/muse-ember-1.1': 37,
  'google/gemini-4-hydrogen': 51,
  'moonshotai/kimi-k3.1-pro': 43,
  'x-ai/grok-4.7': 34,
  'z-ai/glm-5.4': 37,
};

/**
 * Дни до сегодняшнего, одни и те же при каждом открытии. day — насколько день занятой: в выходные тише,
 * бывают всплески, со временем человек пользуется чаще, а сегодня ещё не кончилось.
 */
export function mockDays<T>(count: number, models: (day: number, rnd: (k: number) => number) => T[]): { date: string; models: T[] }[] {
  return Array.from({ length: count }, (_, i) => {
    const ago = count - 1 - i;
    const d = new Date();
    d.setDate(d.getDate() - ago);
    const rnd = (k: number) => Math.abs(Math.sin((ago + 7) * 12.9898 + k * 78.233) * 43758.5453) % 1;
    const day = (d.getDay() % 6 === 0 ? 0.35 : 1) * (rnd(90) > 0.86 ? 1.9 : 0.55 + rnd(91) * 0.8) * (1.12 - ago * 0.005) * (ago ? 1 : 0.5);
    return { date: d.toLocaleDateString('sv-SE'), models: rnd(92) < 0.05 ? [] : models(day, rnd) };
  }).filter((d) => d.models.length);
}

/** Расходы на первые четыре модели списка: дорогие нужны реже, дешёвые каждый день. */
export function mockCloudUsage(): CloudUsageDay[] {
  // Доля дней, запросов в день, токенов в запросе и в ответе
  const habits = [
    [0.55, 4, 4200, 780],
    [0.7, 6, 5100, 690],
    [0.95, 26, 6400, 540],
    [0.6, 14, 5600, 480],
  ];
  return mockDays(75, (day, rnd) =>
    mockCloudModels('openrouter').slice(0, 4).flatMap((m, k) => {
      const [often, usual, input, output] = habits[k];
      if (rnd(k) > often) return [];
      const requests = Math.max(1, Math.round(usual * day * (0.5 + rnd(k + 10))));
      const tokensIn = Math.round(requests * input * (0.6 + rnd(k + 20) * 0.8));
      const tokensOut = Math.round(requests * output * (0.6 + rnd(k + 30) * 0.8));
      return [{ id: m.id, name: m.name, requests, tokensIn, tokensOut, cost: (tokensIn * m.priceIn! + tokensOut * m.priceOut!) / 1e6 }];
    }),
  );
}

export function mockCloudModels(service: CloudService): CloudModel[] {
  return LIST.filter(([id]) => service === 'openrouter' || id.startsWith('openai/')).map(([raw, name, contextSize, vision, thinking, priceIn, priceOut]) => ({
    id: `${service}:${service === 'openrouter' ? raw : raw.split('/')[1]}`,
    service,
    name,
    contextSize,
    vision,
    thinking,
    tools: true,
    priceIn,
    priceOut,
    size: SIZE[raw] ?? 0,
    smart: SMART[raw],
  }));
}
