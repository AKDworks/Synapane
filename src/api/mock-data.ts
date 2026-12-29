import type { Project, StoredChat } from './types';

/* Данные заглушки для npm run dev: ответы-заготовки и витрина чатов (по ней сняты скриншоты README). */

export interface MockReply {
  reasoning: string;
  content: string;
}

const fence = '```';

export const REPLY_CODE: MockReply = {
  reasoning:
    'Пользователь хочет пример кода. Покажу короткую функцию на Python с понятными комментариями, а потом объясню, как она работает. Стоит добавить пример запуска.',
  content: `Вот простая функция, которая считает, сколько раз встречается каждое слово в тексте:

${fence}python
from collections import Counter
import re

def count_words(text: str, top: int = 5) -> list[tuple[str, int]]:
    """Возвращает самые частые слова в тексте."""
    words = re.findall(r"\\w+", text.lower())
    return Counter(words).most_common(top)


if __name__ == "__main__":
    sample = "Кот сидел на окне. Кот смотрел на улицу, а улица смотрела на кота."
    for word, n in count_words(sample):
        print(f"{word:>10} — {n}")
${fence}

**Как это работает:**

1. \`re.findall(r"\\w+", ...)\` вытаскивает из текста все слова.
2. \`Counter\` считает, сколько раз встретилось каждое.
3. \`most_common(top)\` возвращает самые частые.

Запустить можно так:

${fence}bash
python count_words.py
${fence}

Если нужно, могу переписать это на JavaScript или добавить чтение текста из файла.`,
};

export const REPLY_TABLE: MockReply = {
  reasoning:
    'Нужно сравнение в виде таблицы. Возьму три понятных критерия и сведу их, после таблицы дам короткий вывод.',
  content: `Сравнение форматов квантования для локальных моделей:

| Формат | Размер (35B) | Качество | Когда брать |
|---|---|---|---|
| **Q8_0** | ~37 ГБ | почти без потерь | много видеопамяти |
| **Q4_K_M** | ~21 ГБ | хорошее | золотая середина |
| **IQ3_M** | ~15 ГБ | заметно хуже на сложных задачах | мало видеопамяти |

> Для MoE-моделей вроде Qwen 4 35B-A3B часть слоёв можно держать в оперативной памяти — это позволяет запускать модели крупнее, чем объём видеокарты.

**Вывод:** при 12 ГБ видеопамяти IQ3_M с выгрузкой экспертов на CPU — разумный выбор.`,
};

export const REPLY_IMAGE: MockReply = {
  reasoning:
    'Пользователь прислал картинку. Заглушка её не видит, поэтому отвечу шаблонно, но в правильном формате.',
  content: `Картинку получил.

*(Это заглушка режима разработки: модель не подключена, поэтому описать содержимое я не могу.)*`,
};

export const REPLIES_GENERAL: MockReply[] = [
  {
    reasoning:
      'Вопрос общий. Отвечу структурированно: короткое вступление, несколько пунктов, вывод. Markdown поможет читать.\n\nНужно не перегружать ответ — три-четыре пункта достаточно.',
    content: `Хороший вопрос! Если коротко — **локальная модель** работает целиком на твоём компьютере, без интернета.

### Плюсы
- **Приватность** — переписка никуда не уходит.
- **Без ограничений** по количеству сообщений.
- **Работает офлайн** — хоть в самолёте.

### Минусы
- Нужна мощная видеокарта.
- Модель меньше облачных, поэтому на сложных задачах может ошибаться.
- Скорость зависит от железа: у тебя это примерно *15 токенов в секунду*.

В целом для повседневных задач — переписка, черновики текстов, объяснения, простой код — локальной модели обычно хватает.`,
  },
  {
    reasoning: 'Пользователь просто поздоровался или написал что-то короткое. Отвечу дружелюбно и коротко, предложу помощь.',
    content: `Привет! Я работаю прямо на твоём компьютере.

Могу помочь с текстами, объяснить что-нибудь, написать код или посмотреть на картинку. Что делаем?`,
  },
  {
    reasoning:
      'Попробую дать ответ с нумерованным списком и выделенным советом в конце. Также полезно показать инлайн-код.',
    content: `Вот план из пяти шагов:

1. **Сформулируй задачу** одним предложением.
2. **Разбей её** на маленькие части — каждая на 15–30 минут.
3. **Начни с самой простой**, чтобы набрать темп.
4. **Записывай**, что сделано — например, в файл \`progress.md\`.
5. **Раз в день** пересматривай план.

---

*Совет:* если застрял больше чем на полчаса — сделай перерыв или спроси кого-нибудь. Часто решение приходит само.`,
  },
];

/** Правка артефакта кусками «найти → заменить» (заглушка: правит секундомер). */
export const REPLY_EDIT: MockReply = {
  reasoning: 'Нужно поменять внешний вид цифр. Не переписываю файл целиком — меняю только стиль .time.',
  content: `Сделаю цифры крупнее и оранжевыми — меняю только стиль времени:

${fence}edit
<<<<<<< SEARCH
  .time { font-size: 72px; font-variant-numeric: tabular-nums; letter-spacing: 2px; margin-bottom: 24px; }
=======
  .time { font-size: 88px; font-variant-numeric: tabular-nums; letter-spacing: 2px; margin-bottom: 24px;
          color: #d97757; }
>>>>>>> REPLACE
${fence}

И кнопку «Старт» сделаю потемнее, чтобы не спорила с цифрами:

${fence}edit
<<<<<<< SEARCH
  button.main { background: #d97757; border-color: transparent; color: #fff; }
=======
  button.main { background: #b5573a; border-color: transparent; color: #fff; }
>>>>>>> REPLACE
${fence}

Готово — это версия 2, прошлую можно открыть стрелкой в панели.`,
};

export const REPLY_ARTIFACT: MockReply = {
  reasoning:
    'Пользователь хочет небольшое приложение. Сделаю секундомер одной HTML-страницей: крупные цифры, кнопки «Старт», «Круг» и «Сброс», список кругов. Всё на чистом JavaScript, без внешних библиотек.',
  content: `Готово — секундомер одной страницей. Он открылся справа: можно сразу нажимать.

${fence}html
<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<title>Секундомер</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
         background: #1f1e1d; color: #f0eee6; font-family: system-ui, sans-serif; }
  .card { text-align: center; }
  .time { font-size: 72px; font-variant-numeric: tabular-nums; letter-spacing: 2px; margin-bottom: 24px; }
  button { font: inherit; font-size: 16px; padding: 10px 22px; margin: 0 4px; border-radius: 10px;
           border: 1px solid #3a3936; background: #30302e; color: inherit; cursor: pointer; }
  button.main { background: #d97757; border-color: transparent; color: #fff; }
  ol { text-align: left; color: #c2c0b6; max-height: 180px; overflow: auto; }
</style>
</head>
<body>
<div class="card">
  <div class="time" id="t">00:00.00</div>
  <button class="main" id="go">Старт</button>
  <button id="lap">Круг</button>
  <button id="reset">Сброс</button>
  <ol id="laps"></ol>
</div>
<script>
  let start = 0, acc = 0, timer = null;
  const t = document.getElementById('t'), go = document.getElementById('go');
  const fmt = ms => {
    const m = Math.floor(ms / 60000), s = Math.floor(ms / 1000) % 60, c = Math.floor(ms / 10) % 100;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(c).padStart(2, '0');
  };
  const now = () => acc + (timer ? Date.now() - start : 0);
  go.onclick = () => {
    if (timer) { acc = now(); clearInterval(timer); timer = null; go.textContent = 'Старт'; }
    else { start = Date.now(); timer = setInterval(() => t.textContent = fmt(now()), 31); go.textContent = 'Пауза'; }
  };
  document.getElementById('lap').onclick = () => {
    const li = document.createElement('li'); li.textContent = fmt(now());
    document.getElementById('laps').prepend(li);
  };
  document.getElementById('reset').onclick = () => {
    clearInterval(timer); timer = null; acc = 0; t.textContent = fmt(0); go.textContent = 'Старт';
    document.getElementById('laps').innerHTML = '';
  };
</script>
</body>
</html>
${fence}

Что умеет:
- **Старт / Пауза** — запускает и останавливает отсчёт.
- **Круг** — записывает текущее время в список.
- **Сброс** — обнуляет всё.

Хочешь — добавлю звук, тёмную/светлую тему или обратный отсчёт.`,
};

const now = Date.now();
const M = 60_000;
const H = 3600_000;
const D = 24 * H;

/* ---------- Витрина: проекты, чаты, артефакты и документы для скриншотов ---------- */

const DOCS = 'C:\\Users\\user\\Documents';
const CAFE = `${DOCS}\\Кофейня`;
const DIPLOMA = `${DOCS}\\Диплом`;
const BOT = `${DOCS}\\tg-bot`;

export const REPLY_MOON: MockReply = {
  reasoning:
    'Нужны большая Луна на выбранный день и месяц целиком. Картинок не беру: моря и кратеры нарисую на canvas, тень посчитаю от угла между Луной и Солнцем. Тогда страница работает без интернета и верна для любой даты.',
  content: `Сделал календарь Луны. Он уже открыт справа.

${fence}html
<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Луна</title>
<style>
  * { box-sizing: border-box; margin: 0; }
  body { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px;
         padding: 18px 20px; color: #eceffa; font: 15px/1.4 system-ui, sans-serif; overflow-x: hidden;
         background: radial-gradient(90% 60% at 50% 26%, #263256, #111830 55%, #080c19) fixed; }
  #sky { position: fixed; inset: 0; width: 100%; height: 100%; z-index: -1; }
  .halo { padding: 70px; margin: -60px -70px -66px; background: radial-gradient(closest-side, rgb(170 190 255 / var(--glow)) 56%, rgb(170 190 255 / calc(var(--glow) * .3)) 74%, transparent); }
  #moon { display: block; width: min(300px, 38vh, 78vw); }
  h1 { font: 400 34px/1.1 Georgia, serif; text-align: center; }
  .date { color: #a9b4d6; text-align: center; margin-top: 6px; }
  .facts { display: flex; gap: 34px; text-align: center; }
  .facts b { display: block; font-size: 20px; font-weight: 500; }
  .facts span { color: #8f9bc2; font-size: 13px; }
  .month { width: min(430px, 100%); }
  .head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; font-weight: 500; }
  .head button { width: 30px; height: 30px; border: 0; border-radius: 50%; background: none; color: #a9b4d6; font-size: 20px; cursor: pointer; }
  .head button:hover { background: #ffffff14; }
  .days { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
  .days button { display: grid; justify-items: center; gap: 2px; padding: 5px 0 3px; border: 0; border-radius: 12px;
                 background: none; color: #a9b4d6; font: 12px system-ui; cursor: pointer; transition: background .15s; }
  .days button:hover { background: #ffffff0f; }
  .days .on { background: #ffffff1f; color: #fff; }
  .days .today { color: #ffd98a; }
</style>
</head>
<body>
<canvas id="sky"></canvas>
<div class="halo" id="halo"><canvas id="moon" width="660" height="660"></canvas></div>
<div><h1 id="name"></h1><div class="date" id="date"></div></div>
<div class="facts">
  <div><b id="lit"></b><span>освещено</span></div>
  <div><b id="full"></b><span>до полнолуния</span></div>
  <div><b id="fresh"></b><span>до новолуния</span></div>
</div>
<div class="month">
  <div class="head"><button id="prev">‹</button><span id="title"></span><button id="next">›</button></div>
  <div class="days" id="days"></div>
</div>
<script>
const $ = id => document.getElementById(id), rad = Math.PI / 180, sin = x => Math.sin(x * rad);
const day = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// Угол между Луной и Солнцем: 0 новолуние, 90 первая четверть, 180 полнолуние
function angle(date) {
  const d = date / 864e5 - 10957.5, m = 134.963 + 13.064993 * d, g = 357.529 + 0.98560028 * d, e = 297.85 + 12.190749 * d;
  const moon = 218.316 + 13.176396 * d + 6.289 * sin(m) + 1.274 * sin(2 * e - m) + 0.658 * sin(2 * e) + 0.214 * sin(2 * m) - 0.186 * sin(g);
  const sun = 280.459 + 0.98564736 * d + 1.915 * sin(g) + 0.02 * sin(2 * g);
  return ((moon - sun) % 360 + 360) % 360;
}
const hits = (date, a) => { const from = (angle(date) - a + 540) % 360 - 180, to = (angle(day(date, 1)) - a + 540) % 360 - 180; return from <= 0 && to > 0 && to - from < 90; };
const until = (date, a) => { let n = 0; while (!hits(day(date, n), a)) n++; return n; };
const days = n => n ? n + ' ' + (n % 10 === 1 && n !== 11 ? 'день' : n % 10 > 1 && n % 10 < 5 && (n < 11 || n > 14) ? 'дня' : 'дней') : 'сегодня';
function phase(date) {
  const exact = ['Новолуние', 'Первая четверть', 'Полнолуние', 'Последняя четверть'].find((_, i) => hits(date, i * 90));
  return exact || ['Растущий серп', 'Растущая Луна', 'Убывающая Луна', 'Убывающий серп'][Math.floor(angle(+date + 432e5) / 90)];
}

// Поверхность: шум, моря на своих местах и кратеры
const N = 660, R = N / 2 - 3, map = [];
const hash = (x, y, z) => { const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return h - Math.floor(h); };
function noise(x, y, z) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), s = t => t * t * (3 - 2 * t), a = s(x - X), b = s(y - Y), c = s(z - Z);
  const mix = (p, q, t) => p + (q - p) * t, row = (j, k) => mix(hash(X, Y + j, Z + k), hash(X + 1, Y + j, Z + k), a);
  return mix(mix(row(0, 0), row(1, 0), b), mix(row(0, 1), row(1, 1), b), c);
}
const fbm = (x, y, z, n) => { let v = 0, a = .5; while (n--) { v += a * noise(x, y, z); x *= 2.03; y *= 2.03; z *= 2.03; a *= .5; } return v; };
// x, y, радиус, глубина цвета: Дождей, Ясности, Спокойствия, Кризисов, Изобилия, Нектара, Бурь, Влажности, Облаков, Холода
const seas = [[-.27,.53,.31,1],[.27,.45,.2,1],[.45,.14,.25,1],[.8,.29,.11,1],[.72,-.08,.17,.9],[.55,-.26,.11,.8],[-.68,.22,.3,.95],[-.58,-.08,.26,.85],[-.6,-.4,.13,.95],[-.24,-.34,.24,.85],[-.02,.8,.14,.6],[-.3,.82,.12,.6],[.02,.1,.12,.5]];
let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const craters = [[-.14,-.68,.05,1],[-.33,.17,.045,.8],[-.61,.14,.026,.7],[-.66,.4,.022,.8],[.02,-.83,.09,0],[-.16,.78,.04,0]];
for (let i = 0; i < 420; i++) { const a = rnd() * 6.283, r = Math.sqrt(rnd()) * .97, x = r * Math.cos(a), y = r * Math.sin(a);
  if (y < .1 || rnd() < .35) craters.push([x, y, .008 + .045 * rnd() ** 4 + (y < -.3 ? .008 : 0), 0]); }

const height = new Float32Array(N * N), tone = new Float32Array(N * N);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = (i - N / 2) / R, y = (N / 2 - j) / R, q = x * x + y * y; if (q > 1.02) continue;
  const z = Math.sqrt(Math.max(0, 1 - q)), w = fbm(x * 4 + 9, y * 4, z * 4, 4) - .47; let sea = 0;
  for (const [a, b, r, k] of seas) { const d = Math.hypot(x - a, y - b) / r + w * 1.5; sea = Math.max(sea, k * Math.min(1, Math.max(0, (1.2 - d) / .5))); }
  const grain = fbm(x * 13, y * 13, z * 13 + 5, 4);
  height[j * N + i] = grain * (.05 - .035 * sea); tone[j * N + i] = .8 + (grain - .47) * .42 - sea * (.4 - w * .25);
}
for (const [x, y, r, rays] of craters) {
  const z = Math.sqrt(1 - x * x - y * y), reach = rays ? .62 : r * 1.7, i0 = N / 2 + x * R, j0 = N / 2 - y * R, s = reach * R;
  for (let j = Math.max(0, j0 - s | 0); j < Math.min(N, j0 + s); j++) for (let i = Math.max(0, i0 - s | 0); i < Math.min(N, i0 + s); i++) {
    const X = (i - N / 2) / R, Y = (N / 2 - j) / R, q = X * X + Y * Y; if (q > 1) continue;
    const d = Math.hypot(X - x, Y - y, Math.sqrt(1 - q) - z) / r, k = j * N + i;
    if (d < 1.7) height[k] += r * (d < 1 ? .5 * d * d - .38 : .12 * (1.7 - d) / .7);
    if (rays) { const a = Math.atan2(Y - y, X - x), beam = Math.max(0, noise(Math.cos(a) * 7 + 3, Math.sin(a) * 7, x * 9) - .5) * 2;
      tone[k] += rays * (d < 1.6 ? .16 : beam * .34 * Math.exp(-(d - 1) * r / .2)); }
  }
}
for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
  const x = (i + .5 - N / 2) / R, y = (N / 2 - j - .5) / R, q = x * x + y * y; if (q >= 1) continue;
  const k = j * N + i, z = Math.sqrt(1 - q), f = R * Math.min(.5, z * z * 1.4), dx = (height[k + 1] - height[k - 1]) * f, dy = (height[k - N] - height[k + N]) * f;
  const a = x - dx, b = y - dy, l = Math.hypot(a, b, z); map.push([k * 4, a / l, z / l, z, tone[k], Math.min(1, (1 - Math.sqrt(q)) * R / 1.6)]);
}
const ctx = $('moon').getContext('2d');
function paint(a) {
  const img = ctx.createImageData(N, N), px = img.data, lx = sin(a), lz = -Math.cos(a * rad);
  for (const [k, nx, nz, z, t, edge] of map) {
    const l = Math.max(0, nx * lx + nz * lz), v = Math.min(1, 1.9 * l / (l + z * .75 + .22)) * t, glow = .035 * t;
    px[k] = 255 * (v * 1.02 + glow * .7); px[k + 1] = 255 * (v * .985 + glow * .9); px[k + 2] = 255 * (v * .91 + glow * 1.5); px[k + 3] = 255 * edge;
  }
  ctx.putImageData(img, 0, 0);
  $('halo').style.setProperty('--glow', .1 + .14 * (1 - Math.cos(a * rad)));
}

function mini(a) {
  const c = document.createElement('canvas'), x = c.getContext('2d'); c.width = c.height = 52; c.style.width = '25px';
  x.fillStyle = '#ffffff1c'; x.beginPath(); x.arc(26, 26, 22, 0, 7); x.fill();
  const right = a < 180, w = 22 * Math.cos(a * rad); x.fillStyle = '#f1ead8'; x.beginPath();
  x.arc(26, 26, 22, -Math.PI / 2, Math.PI / 2, !right);
  x.ellipse(26, 26, Math.abs(w), 22, 0, Math.PI / 2, -Math.PI / 2, right ? w > 0 : w < 0); x.fill(); return c;
}

const today = day(new Date(), 0); let picked = today, shown = null;
function draw(date) {
  const from = shown === null ? angle(+date + 432e5) : shown, to = angle(+date + 432e5), turn = (to - from + 540) % 360 - 180, t0 = performance.now();
  picked = date; shown = to;
  (function step(t) { const p = Math.min(1, Math.max(0, (t - t0) / 500)); paint(from + turn * (1 - (1 - p) ** 3)); if (p < 1 && turn) requestAnimationFrame(step); })(t0);
  $('name').textContent = phase(date); $('lit').textContent = Math.round((1 - Math.cos(to * rad)) * 50) + ' %';
  $('date').textContent = date.toLocaleDateString('ru', { day: 'numeric', month: 'long', weekday: 'long' });
  $('full').textContent = days(until(date, 180)); $('fresh').textContent = days(until(date, 0));
  const y = date.getFullYear(), m = date.getMonth(), first = new Date(y, m, 1);
  $('title').textContent = first.toLocaleDateString('ru', { month: 'long' }).replace(/^./, c => c.toUpperCase()) + ' ' + y;
  $('days').replaceChildren(...Array.from({ length: new Date(y, m + 1, 0).getDate() }, (_, i) => {
    const d = new Date(y, m, i + 1), b = document.createElement('button'); b.append(mini(angle(+d + 432e5)), String(i + 1));
    if (!i) b.style.gridColumn = (first.getDay() + 6) % 7 + 1;
    b.className = (+d === +date ? 'on ' : '') + (+d === +today ? 'today' : ''); b.onclick = () => draw(d); return b;
  }));
}
$('prev').onclick = () => draw(new Date(picked.getFullYear(), picked.getMonth() - 1, 1));
$('next').onclick = () => draw(new Date(picked.getFullYear(), picked.getMonth() + 1, 1));

const sky = $('sky').getContext('2d');
(onresize = () => {
  const w = $('sky').width = innerWidth * 2, h = $('sky').height = innerHeight * 2; seed = 11;
  for (let i = 0; i < 170; i++) { sky.globalAlpha = .15 + rnd() * .6; sky.fillStyle = rnd() < .2 ? '#ffe2b8' : '#dfe6ff'; sky.beginPath(); sky.arc(rnd() * w, rnd() * h, .6 + rnd() ** 3 * 2.4, 0, 7); sky.fill(); }
})();
draw(today);
</script>
</body>
</html>
${fence}

- **Луна** нарисована кодом: моря и крупные кратеры на своих местах, тень считается для каждой даты.
- **Календарь** показывает весь месяц. Нажмите на день, и Луна повернётся к нему.
- **Стрелки** листают месяцы, можно заглянуть на годы вперёд.

Могу добавить восход и заход Луны для вашего города.`,
};

/** Лендинг кофейни: агент пишет его в рабочую папку, он же открывается в просмотре. */
const CAFE_HTML = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Кофейня «Зерно»</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header class="hero">
    <nav><span class="logo">зерно</span><a href="#menu">Меню</a><a href="#visit">Как добраться</a></nav>

    <svg class="scene" viewBox="-250 -250 500 500" aria-hidden="true">
      <defs>
        <radialGradient id="plate" cx="38%" cy="32%"><stop offset="0" stop-color="#fffaf2"/><stop offset=".7" stop-color="#eee0ce"/><stop offset="1" stop-color="#cdb89f"/></radialGradient>
        <radialGradient id="crema"><stop offset="0" stop-color="#b87339"/><stop offset=".7" stop-color="#a4612b"/><stop offset=".9" stop-color="#8a4c1f"/><stop offset="1" stop-color="#5c3012"/></radialGradient>
        <linearGradient id="cup" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fffdf9"/><stop offset="1" stop-color="#e6d7c4"/></linearGradient>
        <radialGradient id="milk" cx="42%" cy="34%" r="75%"><stop offset="0" stop-color="#fffaf0"/><stop offset=".75" stop-color="#f8e8cf"/><stop offset="1" stop-color="#ecd0a8"/></radialGradient>
        <linearGradient id="roast" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a0683c"/><stop offset="1" stop-color="#40210f"/></linearGradient>
        <g id="bean"><ellipse rx="19" ry="13" fill="url(#roast)"/><path d="M-18 1C-8-7-3 7 5 1S13-5 18-2" fill="none" stroke="#28130a" stroke-width="2.6" stroke-linecap="round"/><path d="M-11-8Q-3-11 6-9" fill="none" stroke="#d9a271" stroke-opacity=".5" stroke-width="2" stroke-linecap="round"/></g>
      </defs>
      <circle r="190" fill="url(#plate)"/>
      <circle r="176" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="3"/>
      <circle r="142" fill="#d9c6ae" opacity=".55"/>
      <circle cy="-1" r="139" fill="#f3e8da"/>
      <circle cx="12" cy="17" r="121" fill="#4b2f1b" opacity=".45" class="soft"/>
      <path d="M86 90 131 135" stroke="#d3bfa6" stroke-width="31" stroke-linecap="round"/>
      <path d="M86 86 131 131" stroke="#fffaf2" stroke-width="25" stroke-linecap="round"/>
      <circle r="120" fill="url(#cup)"/>
      <circle r="109" fill="#8f6f53"/>
      <circle cy="3" r="106" fill="url(#crema)"/>
      <g transform="translate(1 4) rotate(-18)">
        <path d="M0 62C-20 40-66 20-66-16-66-42-46-56-27-56-12-56-3-47 0-36 3-47 12-56 27-56 46-56 66-42 66-16 66 20 20 40 0 62Z" fill="#7d4218" opacity=".45" class="blur"/>
        <path d="M0 58C-20 37-62 18-62-16-62-40-44-53-26-53-12-53-3-45 0-34 3-45 12-53 26-53 44-53 62-40 62-16 62 18 20 37 0 58Z" fill="url(#milk)"/>
      </g>
      <path d="M-86-44A97 97 0 0 1-30-91" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="6" stroke-linecap="round"/>
      <g class="beans">
        <use href="#bean" transform="translate(-206 138) rotate(28)"/><use href="#bean" transform="translate(-164 186) rotate(-40)"/>
        <use href="#bean" transform="translate(-222 186) rotate(80) scale(.92)"/><use href="#bean" transform="translate(-112 216) rotate(12) scale(.95)"/>
        <use href="#bean" transform="translate(-196 -146) rotate(-22) scale(.9)"/><use href="#bean" transform="translate(-150 122) rotate(64) scale(.9)"/>
      </g>
    </svg>

    <div class="intro">
      <h1>Кофе, который обжариваем <em>сами</em></h1>
      <p>Каждую пятницу, небольшими партиями. Зерно из Эфиопии, Колумбии и Бразилии.</p>
      <a class="cta" href="#menu">Смотреть меню</a>
    </div>
  </header>

  <main>
    <section id="menu">
      <h2>Меню</h2>
      <div class="drinks">
        <article><i class="cup small" style="--mix: #4a2814 0 58%, #b9793f 0 70%"></i><div><h3>Эспрессо</h3><p>Плотный, с нотами шоколада</p></div><b>150 ₽</b></article>
        <article><i class="cup" style="--mix: #4a2814 0 28%, #d9b48c 0 62%, #fffaf0 0 88%"></i><div><h3>Капучино</h3><p>Молоко и густая пенка</p></div><b>220 ₽</b></article>
        <article><i class="cup" style="--mix: #4a2814 0 22%, #e6cba6 0 80%, #fffaf0 0 88%"></i><div><h3>Флэт уайт</h3><p>Двойной эспрессо, мало пены</p></div><b>240 ₽</b></article>
        <article><i class="cup" style="--mix: #c79a6b 0 70%, #cdb7dc 0 76%, #fffaf0 0 88%"></i><div><h3>Раф лаванда</h3><p>Сливки, ваниль, лаванда</p></div><b>280 ₽</b></article>
      </div>
    </section>

    <section class="roast">
      <h2>Обжарили в эту пятницу</h2>
      <ul>
        <li><b>Эфиопия Иргачефф</b><span>жасмин, бергамот, персик</span></li>
        <li><b>Колумбия Уила</b><span>карамель, красное яблоко</span></li>
        <li><b>Бразилия Серрадо</b><span>фундук, молочный шоколад</span></li>
      </ul>
    </section>

    <section id="visit" class="visit">
      <div><h2>Как добраться</h2><p>ул. Садовая, 12<br>3 минуты от метро</p></div>
      <div><h2>Часы работы</h2><p>Пн–Пт 8:00–21:00<br>Сб–Вс 9:00–22:00</p></div>
    </section>
  </main>
  <footer>Кофейня «Зерно»</footer>
</body>
</html>
`;
const CAFE_CSS = `:root { --bean: #3b2a20; --cream: #f6efe6; --accent: #c8763f; --soft: #8a7565; --serif: Georgia, 'Times New Roman', serif; }
* { box-sizing: border-box; }
body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: var(--bean); background: var(--cream); }
h1, h2, h3, p, ul { margin: 0; padding: 0; }
h2 { font: 400 30px/1.2 var(--serif); }

.hero { position: relative; overflow: hidden; min-height: 470px; padding: 26px 40px 44px; color: #fff;
        background: radial-gradient(circle at 82% 46%, #7a5339, var(--bean) 70%); }
nav { position: relative; z-index: 1; display: flex; gap: 26px; align-items: center; }
nav a { color: #eadccb; text-decoration: none; font-size: 15px; }
nav a:hover { color: #fff; }
.logo { margin-right: auto; font: 700 25px var(--serif); }

.scene { position: absolute; top: 50%; right: max(-140px, calc(50% - 560px)); width: 480px; transform: translateY(-46%);
         filter: drop-shadow(0 26px 34px rgba(20, 10, 4, .5)); }
.soft { filter: blur(11px); }
.blur { filter: blur(3px); }
.beans { filter: drop-shadow(0 5px 5px rgba(20, 10, 4, .45)); }

.intro { position: relative; z-index: 1; width: 280px; margin-top: 48px; }
h1 { font: 400 42px/1.1 var(--serif); }
h1 em { color: #f0b07c; }
.intro p { max-width: 230px; margin: 18px 0 26px; color: #ecdfd0; }
.cta { display: inline-block; padding: 13px 26px; border-radius: 999px; background: var(--accent); color: #fff;
       font-weight: 600; text-decoration: none; }
.cta:hover { background: #d98a53; }

main { display: grid; gap: 52px; max-width: 1040px; margin: 0 auto; padding: 34px 40px 52px; }
.drinks { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 12px; margin-top: 18px; }
article { display: flex; gap: 14px; align-items: center; padding: 14px 16px 14px 14px; border-radius: 18px; background: #fff;
          box-shadow: 0 6px 20px rgba(59, 42, 32, .07); }
article div { flex: 1; }
article h3 { font-size: 16px; line-height: 1.3; }
article p { color: var(--soft); font-size: 13px; line-height: 1.35; }
article b { color: var(--accent); white-space: nowrap; }

.cup { flex: none; width: 38px; height: 50px; border: 2px solid #e3d5c4; border-top: 0; border-radius: 3px 3px 13px 13px;
       background: linear-gradient(to top, var(--mix), transparent 0) padding-box; }
.cup.small { height: 34px; margin-top: 16px; border-radius: 3px 3px 11px 11px; }

.roast ul { display: grid; margin-top: 14px; list-style: none; }
.roast li { display: flex; justify-content: space-between; gap: 20px; padding: 14px 0; border-bottom: 1px solid #e2d3c1; }
.roast span { color: var(--soft); text-align: right; }

.visit { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; padding: 28px; border-radius: 22px; background: #ebddcb; }
.visit h2 { font-size: 22px; margin-bottom: 8px; }
footer { padding: 0 0 32px; text-align: center; color: #a08c7c; font-size: 14px; }

@media (max-width: 520px) {
  .hero, main { padding-left: 22px; padding-right: 22px; }
  .scene { top: auto; bottom: -190px; right: -120px; transform: none; }
  .hero { padding-bottom: 230px; }
}
`;
/** Правки второго ответа: шапка темнее, кнопка и прокрутка плавные. */
const CAFE_EDITS = [
  ['#7a5339, var(--bean) 70%', '#64432d, #2c1e16 70%'],
  ['font-weight: 600; text-decoration: none; }', 'font-weight: 600; text-decoration: none; transition: background .2s; }'],
  ['body { margin: 0;', 'html { scroll-behavior: smooth; }\nbody { margin: 0;'],
];

/** Каким всё было до ответов агента: id ответа → файлы (без prev — файла не было). */
export const SEED_UNDO: Record<string, { folder: string; path: string; prev: string | undefined }[]> = {};

/** Файлы рабочих папок проектов: заглушка показывает их в просмотре сайта. */
export const SEED_FILES: Record<string, Record<string, string>> = {
  [CAFE]: { 'index.html': CAFE_HTML, 'style.css': CAFE_EDITS.reduce((css, [a, b]) => css.replace(a, b), CAFE_CSS) },
};

const call = (id: string, name: string, args: object, info: object, output: string) => ({
  id,
  name,
  arguments: JSON.stringify(args),
  status: 'done' as const,
  info,
  output,
});
const lines = (t: string) => t.split('\n').length - 1;

const PRESENTATION = {
  path: 'Защита.pptx',
  title: 'Нейросети в ранней диагностике заболеваний сетчатки',
  subtitle: 'Выпускная квалификационная работа · кафедра прикладной информатики',
  theme: 'dark',
  slides: [
    {
      title: 'Актуальность',
      bullets: [
        'Диабетическая ретинопатия поражает каждого третьего пациента с диабетом',
        'Офтальмологов не хватает: очередь на осмотр до 3 месяцев',
        'Ранняя стадия протекает без симптомов',
        'Автоматический скрининг снижает нагрузку на врачей',
      ],
    },
    {
      title: 'Цель и задачи',
      text: 'Разработать модель, которая по снимку глазного дна определяет стадию ретинопатии с точностью не ниже врача-эксперта.',
      bullets: ['Собрать и разметить датасет', 'Сравнить архитектуры', 'Проверить на независимой выборке'],
    },
    {
      title: 'Данные',
      bullets: ['35 126 снимков глазного дна', '5 стадий по шкале ETDRS', 'Разметка двумя врачами, спорные случаи третьим'],
    },
    {
      title: 'Сравнение моделей',
      table: [
        ['Модель', 'Точность', 'Чувствительность', 'Время, мс'],
        ['ResNet-50', '87,4%', '84,1%', '38'],
        ['EfficientNet-B4', '91,2%', '89,6%', '52'],
        ['ViT-B/16', '92,8%', '91,3%', '71'],
      ],
    },
    {
      title: 'Результаты',
      bullets: ['Точность 92,8% на независимой выборке', 'Ошибки в основном на снимках низкого качества', 'Анализ одного снимка за 71 мс'],
    },
    {
      title: 'Выводы',
      bullets: ['Модель сопоставима с врачом-экспертом', 'Подходит для первичного скрининга', 'Дальше: проверка в клинике'],
    },
  ],
};

const DOCUMENT = {
  path: 'Введение.docx',
  format: 'docx',
  title: 'Введение',
  blocks: [
    { type: 'heading', text: 'Актуальность темы', level: 2 },
    {
      type: 'paragraph',
      text: 'Диабетическая ретинопатия остаётся одной из главных причин потери зрения у людей трудоспособного возраста. На ранних стадиях заболевание протекает бессимптомно, поэтому решающее значение имеет регулярный скрининг. Однако число пациентов растёт быстрее, чем число специалистов, способных проводить осмотр.',
    },
    {
      type: 'paragraph',
      text: 'Методы глубокого обучения позволяют автоматизировать первичный анализ снимков глазного дна и направлять к врачу только тех пациентов, у которых обнаружены признаки заболевания.',
    },
    { type: 'heading', text: 'Цель и задачи исследования', level: 2 },
    { type: 'paragraph', text: 'Цель работы: разработать и проверить модель классификации стадий ретинопатии по снимкам глазного дна.' },
    {
      type: 'numbered',
      items: [
        'Проанализировать существующие подходы к автоматическому скринингу.',
        'Подготовить и разметить набор данных.',
        'Обучить и сравнить несколько архитектур нейросетей.',
        'Оценить качество лучшей модели на независимой выборке.',
      ],
    },
    { type: 'heading', text: 'Объект и предмет исследования', level: 2 },
    {
      type: 'paragraph',
      text: 'Объект исследования: процесс скрининга диабетической ретинопатии. Предмет: методы классификации медицинских изображений на основе свёрточных нейросетей и трансформеров.',
    },
  ],
};

const SPREADSHEET = {
  path: 'Меню и себестоимость.xlsx',
  sheets: [
    {
      name: 'Напитки',
      rows: [
        ['Позиция', 'Объём, мл', 'Цена, ₽', 'Себестоимость, ₽', 'Маржа, ₽'],
        ['Эспрессо', '40', '150', '38', '=C2-D2'],
        ['Американо', '250', '170', '41', '=C3-D3'],
        ['Капучино', '300', '220', '62', '=C4-D4'],
        ['Латте', '350', '240', '68', '=C5-D5'],
        ['Раф лавандовый', '350', '280', '84', '=C6-D6'],
        ['Фильтр дня', '300', '190', '45', '=C7-D7'],
        ['Какао', '300', '210', '57', '=C8-D8'],
      ],
    },
    { name: 'Десерты', rows: [['Позиция', 'Цена, ₽', 'Себестоимость, ₽'], ['Чизкейк', '290', '96'], ['Круассан', '160', '48']] },
  ],
};

const BOT_REPLY = `Для напоминаний по расписанию хватит aiogram 3 и встроенного планировщика APScheduler:

${fence}python
import asyncio

from aiogram import Bot, Dispatcher
from aiogram.filters import Command
from aiogram.types import Message
from apscheduler.schedulers.asyncio import AsyncIOScheduler

bot = Bot(token="ВАШ_ТОКЕН")
dp = Dispatcher()
scheduler = AsyncIOScheduler(timezone="Europe/Moscow")


@dp.message(Command("remind"))
async def remind(message: Message):
    # /remind 18:30 Позвонить маме
    try:
        _, time_str, *text = message.text.split()
        hour, minute = map(int, time_str.split(":"))
    except ValueError:
        return await message.answer("Формат: /remind ЧЧ:ММ текст")

    scheduler.add_job(
        bot.send_message, "cron", hour=hour, minute=minute,
        args=[message.chat.id, " ".join(text)],
    )
    await message.answer(f"Буду напоминать каждый день в {time_str}")


async def main():
    scheduler.start()
    await dp.start_polling(bot)


if __name__ == "__main__":
    asyncio.run(main())
${fence}

Что здесь происходит:
1. **/remind 18:30 текст** добавляет ежедневную задачу в планировщик.
2. **APScheduler** сам отправит сообщение в нужное время.
3. Задачи пока живут в памяти. Чтобы они переживали перезапуск, их стоит хранить в SQLite: могу показать, как.`;

const SOCIAL_REPLY = `Вот три поста для запуска осеннего меню:

**1. Анонс**
> Осень пришла и принесла с собой тыквенный латте. С понедельника в «Зерне» сезонное меню: пряный раф, глинтвейн без алкоголя и тыквенный чизкейк. Заходите погреться.

**2. История продукта**
> Почему наш раф лавандовый пахнет летом? Лаванду мы берём у фермы под Анапой и сушим сами. Сироп варим каждое утро, поэтому вкус каждый раз чуть другой.

**3. Вовлечение**
> Какой напиток должен вернуться в меню: имбирный капучино или халва-латте? Пишите в комментариях, победитель появится в ноябре.

Для каждого поста подойдёт фото крупным планом на тёмном фоне. Могу подобрать хештеги или сделать версии короче для сторис.`;

const assistant = (id: string, content: string, reasoning: string, t: number, extra: object = {}) => {
  const tokens = Math.round((content.length + reasoning.length) / 3.1);
  // Скорость и время у каждого ответа свои, как у Qwen4 35B на RTX 4070
  const tokensPerSecond = 33 + (content.length % 83) / 10;
  const reasoningMs = 1800 + (content.length % 3000);
  return {
  id,
  role: 'assistant' as const,
  content,
  reasoning,
  reasoningMs,
  stats: { tokens, tokensPerSecond, durationMs: Math.round((tokens / tokensPerSecond) * 1000) + reasoningMs },
  createdAt: t,
  ...extra,
  };
};
const user = (id: string, content: string, t: number) => ({ id, role: 'user' as const, content, createdAt: t });

export const SEED_PROJECTS: Project[] = [
  {
    id: 'p-cafe',
    name: 'Кофейня «Зерно»',
    description: '',
    folder: CAFE,
    instructions: 'Сайт и материалы для кофейни. Тон тёплый, без канцелярита.',
    files: [],
    createdAt: now - 9 * D,
    updatedAt: now - 9 * D,
  },
  {
    id: 'p-diploma',
    name: 'Диплом',
    description: '',
    folder: DIPLOMA,
    instructions: 'Выпускная работа: нейросети для диагностики ретинопатии. Научный стиль, ГОСТ.',
    files: [],
    createdAt: now - 20 * D,
    updatedAt: now - 20 * D,
  },
  {
    id: 'p-bot',
    name: 'Telegram-бот',
    description: '',
    folder: BOT,
    instructions: '',
    files: [],
    createdAt: now - 30 * D,
    updatedAt: now - 30 * D,
  },
];

export const SEED_CHATS: StoredChat[] = [
  // ---- Кофейня: 3 чата ----
  {
    id: 'cafe-site',
    title: 'Лендинг для кофейни',
    titleSource: 'auto',
    projectId: 'p-cafe',
    folder: CAFE,
    createdAt: now - 40 * M,
    updatedAt: now - 38 * M,
    messages: [
      user('m1', 'Сделай одностраничный сайт для кофейни: меню с ценами, адрес и часы работы. Стили вынеси в отдельный файл.', now - 40 * M),
      assistant(
        'm2',
        `Готово, сайт из двух файлов:

- **index.html**: первый экран с чашкой, меню с ценами, сорта недели, адрес и часы работы.
- **style.css**: тёплая кофейная палитра, карточки меню перестраиваются под ширину экрана.

Чашка и напитки нарисованы кодом. Если пришлёте фотографии зала, добавлю галерею.`,
        'Папка почти пустая, значит делаю с нуля. Нужны три блока: первый экран, меню, контакты. Стили отдельным файлом, как просили.',
        now - 38 * M,
        {
          steps: [
            {
              content: 'Посмотрю, что уже лежит в папке.',
              reasoning: 'Сначала проверю папку проекта, чтобы не затереть чужие файлы.',
              reasoningMs: 900,
              calls: [call('c1', 'list_files', { path: '.' }, { entries: 2 }, 'logo.svg\nphotos/')],
            },
            {
              content: 'Папка почти пустая. Пишу страницу и стили.',
              calls: [
                call('c2', 'write_file', { path: 'index.html', content: CAFE_HTML }, { lines: lines(CAFE_HTML), created: true }, 'Записал index.html'),
                call('c3', 'write_file', { path: 'style.css', content: CAFE_CSS }, { lines: lines(CAFE_CSS), created: true }, 'Записал style.css'),
              ],
            },
          ],
        },
      ),
      user('m3', 'Сделай шапку темнее, а кнопку «Смотреть меню» плавной при наведении', now - 30 * M),
      assistant(
        'm4',
        'Готово: шапка стала темнее, кнопка плавно светлеет при наведении, а меню прокручивается к нужному разделу без рывка.',
        'Нужно поправить градиент шапки, добавить transition кнопке и плавную прокрутку.',
        now - 29 * M,
        {
          steps: [
            {
              content: 'Посмотрю текущие стили и разметку.',
              calls: [
                call('d1', 'read_file', { path: 'style.css' }, { lines: lines(CAFE_CSS) }, CAFE_CSS),
                call('d2', 'read_file', { path: 'index.html' }, { lines: lines(CAFE_HTML) }, CAFE_HTML),
              ],
            },
            {
              content: '',
              calls: [
                ...CAFE_EDITS.map(([old_text, new_text], i) => call('d' + (i + 3), 'edit_file', { path: 'style.css', old_text, new_text }, { replaced: 1 }, 'Изменил style.css')),
              ],
            },
          ],
        },
      ),
    ],
  },
  {
    id: 'cafe-menu',
    title: 'Меню и себестоимость в Excel',
    titleSource: 'auto',
    projectId: 'p-cafe',
    folder: CAFE,
    createdAt: now - D - 2 * H,
    updatedAt: now - D - 2 * H,
    messages: [
      user('m1', 'Собери таблицу: напитки, объём, цена и себестоимость, и посчитай маржу формулой.', now - D - 2 * H),
      assistant(
        'm2',
        'Таблица готова: на листе «Напитки» маржа считается формулой, поэтому при смене цены она пересчитается сама. Десерты вынес на отдельный лист.',
        'Два листа: напитки с формулой маржи и десерты. Маржа = цена минус себестоимость.',
        now - D - 2 * H,
        {
          steps: [
            {
              content: '',
              calls: [
                call('c1', 'make_spreadsheet', SPREADSHEET, { file: SPREADSHEET.path, folder: CAFE, created: true }, `Создал таблицу ${SPREADSHEET.path} (2 листа).`),
              ],
            },
          ],
        },
      ),
    ],
  },
  {
    id: 'cafe-posts',
    title: 'Посты про осеннее меню',
    titleSource: 'auto',
    projectId: 'p-cafe',
    folder: CAFE,
    createdAt: now - 3 * D,
    updatedAt: now - 3 * D,
    messages: [
      user('m1', 'Напиши три поста для соцсетей про запуск осеннего меню', now - 3 * D),
      assistant('m2', SOCIAL_REPLY, 'Три разных формата: анонс, история продукта и вопрос подписчикам. Тон тёплый, как просили в проекте.', now - 3 * D),
    ],
  },
  // ---- Диплом: 2 чата ----
  {
    id: 'diploma-slides',
    title: 'Презентация к защите',
    titleSource: 'auto',
    projectId: 'p-diploma',
    folder: DIPLOMA,
    createdAt: now - 2 * H,
    updatedAt: now - 2 * H,
    messages: [
      user('m1', 'Сделай презентацию к защите диплома по главам работы, слайдов на 7, тёмная тема', now - 2 * H),
      assistant(
        'm2',
        `Презентация готова: **7 слайдов** в тёмной теме.

1. Титульный
2. Актуальность
3. Цель и задачи
4. Данные
5. Сравнение моделей (таблица)
6. Результаты
7. Выводы

Файл лежит в папке проекта, его можно открыть в PowerPoint. На защиту обычно дают 7–10 минут: это примерно по минуте на слайд.`,
        'Структура по главам: актуальность, цель, данные, сравнение, результаты, выводы. Сравнение моделей лучше показать таблицей.',
        now - 2 * H,
        {
          steps: [
            {
              content: '',
              calls: [
                call(
                  'c1',
                  'make_presentation',
                  PRESENTATION,
                  { file: PRESENTATION.path, folder: DIPLOMA, created: true },
                  `Создал презентацию ${PRESENTATION.path} (7 слайдов).`,
                ),
              ],
            },
          ],
        },
      ),
    ],
  },
  {
    id: 'diploma-intro',
    title: 'Введение и актуальность',
    titleSource: 'auto',
    projectId: 'p-diploma',
    folder: DIPLOMA,
    createdAt: now - 2 * D,
    updatedAt: now - 2 * D,
    messages: [
      user('m1', 'Напиши введение к диплому: актуальность, цель, задачи, объект и предмет. Сохрани в Word.', now - 2 * D),
      assistant(
        'm2',
        'Введение сохранено в Word. В нём четыре части: актуальность, цель и задачи, объект и предмет исследования. Задачи совпадают с главами работы, их удобно переносить в заключение.',
        'Стандартная структура введения по ГОСТ. Задачи сформулирую так, чтобы они совпадали с главами.',
        now - 2 * D,
        {
          steps: [
            {
              content: '',
              calls: [call('c1', 'make_document', DOCUMENT, { file: DOCUMENT.path, folder: DIPLOMA, created: true }, `Создал документ ${DOCUMENT.path} (8 блоков).`)],
            },
          ],
        },
      ),
    ],
  },
  // ---- Telegram-бот: 1 чат ----
  {
    id: 'bot-remind',
    title: 'Напоминания по расписанию',
    titleSource: 'auto',
    projectId: 'p-bot',
    folder: BOT,
    createdAt: now - 5 * D,
    updatedAt: now - 5 * D,
    messages: [
      user('m1', 'Как сделать, чтобы бот напоминал о делах каждый день в заданное время?', now - 5 * D),
      assistant('m2', BOT_REPLY, 'Нужен планировщик. APScheduler работает с asyncio и умеет cron-расписание: это проще, чем свой цикл.', now - 5 * D),
    ],
  },
  // ---- Чаты без проекта ----
  {
    id: 'seed-moon',
    title: 'Календарь фаз Луны',
    titleSource: 'auto',
    createdAt: now - 12 * M,
    updatedAt: now - 12 * M,
    messages: [
      user('m1', 'Сделай календарь фаз Луны: большая Луна на выбранный день, а под ней весь месяц', now - 12 * M),
      assistant('m2', REPLY_MOON.content, REPLY_MOON.reasoning, now - 12 * M),
    ],
  },
  {
    id: 'seed-2',
    title: 'Какое квантование выбрать',
    titleSource: 'auto',
    createdAt: now - 5 * H,
    updatedAt: now - 5 * H,
    messages: [
      user('m1', 'Сравни форматы квантования таблицей', now - 5 * H),
      assistant('m2', REPLY_TABLE.content, REPLY_TABLE.reasoning, now - 5 * H),
    ],
  },
  {
    id: 'seed-1',
    title: 'Частота слов на Python',
    titleSource: 'auto',
    createdAt: now - D - 6 * H,
    updatedAt: now - D - 6 * H,
    messages: [
      user('m1', 'Напиши код, который считает частоту слов в тексте', now - D - 6 * H),
      assistant('m2', REPLY_CODE.content, REPLY_CODE.reasoning, now - D - 6 * H),
    ],
  },
  {
    id: 'seed-0',
    title: 'Секундомер с кругами',
    titleSource: 'auto',
    createdAt: now - 3 * D,
    updatedAt: now - 3 * D,
    messages: [
      user('m1', 'Сделай секундомер с кругами', now - 3 * D),
      assistant('m2', REPLY_ARTIFACT.content, REPLY_ARTIFACT.reasoning, now - 3 * D),
    ],
  },
  {
    id: 'seed-3',
    title: 'Локальные модели против облачных',
    titleSource: 'auto',
    createdAt: now - 6 * D,
    updatedAt: now - 6 * D,
    messages: [
      user('m1', 'Чем локальная модель лучше облачной?', now - 6 * D),
      assistant('m2', REPLIES_GENERAL[0].content, REPLIES_GENERAL[0].reasoning, now - 6 * D),
    ],
  },
  {
    id: 'seed-4',
    title: 'План изучения английского',
    titleSource: 'auto',
    createdAt: now - 12 * D,
    updatedAt: now - 12 * D,
    messages: [
      user('m1', 'Помоги составить план изучения английского на три месяца', now - 12 * D),
      assistant('m2', REPLIES_GENERAL[2].content, REPLIES_GENERAL[2].reasoning, now - 12 * D),
    ],
  },
];

const PARSER_REPLY = `Час уходит на ожидание: пока сайт отвечает, парсер стоит. Запросы можно держать в воздухе сразу по несколько, а частоту ограничить, чтобы сайт не посчитал это атакой.

\`\`\`python
import asyncio
import random

import aiohttp

LIMIT = asyncio.Semaphore(8)


async def fetch(session, url, tries=4):
    for attempt in range(tries):
        async with LIMIT:
            async with session.get(url) as r:
                if r.status == 200:
                    return await r.text()
        # 429 и 503: ждём дольше с каждой попыткой
        await asyncio.sleep(2 ** attempt + random.random())
    return None


async def main(urls):
    timeout = aiohttp.ClientTimeout(total=20)
    async with aiohttp.ClientSession(timeout=timeout) as session:
        return await asyncio.gather(*(fetch(session, u) for u in urls))
\`\`\`

| Запросов сразу | 4000 страниц | Риск блокировки |
| --- | --- | --- |
| 1 | около часа | нет |
| 8 | 7–8 минут | низкий |
| 32 | около 2 минут | высокий |

Начните с восьми. Если в журнале появятся ответы 429, уменьшите до четырёх. Страницы, которые не менялись, лучше не скачивать повторно: сохраните заголовок \`ETag\` и отправляйте его в \`If-None-Match\`.`;

const LETTER_REPLY = `**Тема:** Задержка поставки по договору № 118

Здравствуйте, Андрей Викторович!

По договору № 118 партия зерна должна была прийти 18 декабря. Сегодня она ещё не отгружена, а запаса на складе хватит на четыре дня.

Прошу до конца дня сообщить точную дату отгрузки. Если её нет, предлагаю отправить 60 кг сейчас, а остаток до 10 января: так мы не остановим работу, а вы сохраните заказ целиком.

С уважением,
Марина Орлова

В письме есть срок, последствия и готовый выход, поэтому на него проще ответить сразу. Если нужен более жёсткий вариант, добавлю пункт договора о неустойке.`;

/** Чаты режима «API»: добавляются с ?cloud. */
export const SEED_CLOUD_CHATS: StoredChat[] = [
  {
    id: 'api-parser',
    title: 'Ускорение парсера цен',
    titleSource: 'auto',
    createdAt: now - 3 * H,
    updatedAt: now - 3 * H,
    messages: [
      user('m1', 'Парсер обходит 4000 страниц по одной, уходит час. Как ускорить, чтобы сайт не заблокировал?', now - 3 * H),
      assistant('m2', PARSER_REPLY, 'Узкое место в ожидании сети, значит нужна асинхронность. Важно ограничить число запросов и повторять при 429.', now - 3 * H),
    ],
  },
  {
    id: 'api-letter',
    title: 'Письмо поставщику о задержке',
    titleSource: 'auto',
    createdAt: now - D - 4 * H,
    updatedAt: now - D - 4 * H,
    messages: [
      user('m1', 'Напиши письмо поставщику: зерно должно было прийти 18 декабря, его нет, запаса на 4 дня. Вежливо, но твёрдо.', now - D - 4 * H),
      assistant('m2', LETTER_REPLY, 'Нужны факты, срок ответа и предложение частичной отгрузки. Без угроз, но с последствиями.', now - D - 4 * H),
    ],
  },
];
