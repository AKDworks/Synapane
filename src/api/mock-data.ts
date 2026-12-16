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

export const REPLY_POMODORO: MockReply = {
  reasoning:
    'Нужен таймер помодоро: 25 минут работы, 5 минут отдыха, каждый четвёртый перерыв длинный. Сделаю кольцо прогресса на SVG, крупные цифры и счётчик циклов. Всё в одном файле, без библиотек.',
  content: `Сделал таймер помодоро. Он уже открыт справа.

${fence}html
<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<title>Помодоро</title>
<style>
  :root { --work: #d97757; --rest: #6aa889; --bg: #1c1b19; --card: #262522; --text: #f0eee6; --muted: #9b998f; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg);
         color: var(--text); font-family: system-ui, sans-serif; }
  .card { width: 340px; padding: 32px 28px 28px; border-radius: 24px; background: var(--card); text-align: center;
          box-shadow: 0 20px 60px rgba(0,0,0,.35); }
  .tabs { display: inline-flex; gap: 4px; padding: 4px; border-radius: 12px; background: #1f1e1b; margin-bottom: 28px; }
  .tabs button { border: 0; background: none; color: var(--muted); font: inherit; font-size: 13px; padding: 7px 14px;
                 border-radius: 9px; cursor: pointer; }
  .tabs button.on { background: #34322e; color: var(--text); }
  .ring { position: relative; width: 240px; height: 240px; margin: 0 auto 28px; }
  .ring svg { transform: rotate(-90deg); }
  .ring circle { fill: none; stroke-width: 10; }
  .track { stroke: #34322e; }
  .bar { stroke: var(--accent, var(--work)); stroke-linecap: round; transition: stroke-dashoffset .4s linear; }
  .time { position: absolute; inset: 0; display: grid; place-content: center; }
  .time b { font-size: 58px; font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: 1px; }
  .time span { color: var(--muted); font-size: 14px; margin-top: 4px; }
  .row { display: flex; gap: 10px; justify-content: center; }
  .row button { font: inherit; font-size: 15px; padding: 11px 26px; border-radius: 12px; border: 1px solid #3a3834;
                background: #2e2d29; color: var(--text); cursor: pointer; }
  .row button.main { background: var(--accent, var(--work)); border-color: transparent; color: #fff; min-width: 120px; }
  .dots { display: flex; gap: 8px; justify-content: center; margin-top: 22px; }
  .dots i { width: 9px; height: 9px; border-radius: 50%; background: #3a3834; }
  .dots i.done { background: var(--accent, var(--work)); }
</style>
</head>
<body>
<div class="card">
  <div class="tabs">
    <button class="on" data-mode="work">Работа</button>
    <button data-mode="short">Перерыв</button>
    <button data-mode="long">Длинный</button>
  </div>
  <div class="ring">
    <svg width="240" height="240"><circle class="track" cx="120" cy="120" r="108"/><circle class="bar" id="bar" cx="120" cy="120" r="108"/></svg>
    <div class="time"><b id="t">25:00</b><span id="label">Фокус</span></div>
  </div>
  <div class="row"><button class="main" id="go">Старт</button><button id="skip">Дальше</button></div>
  <div class="dots" id="dots"><i class="done"></i><i class="done"></i><i></i><i></i></div>
</div>
<script>
  const MODES = { work: [25, 'Фокус', '#d97757'], short: [5, 'Короткий отдых', '#6aa889'], long: [15, 'Длинный отдых', '#6a8fd9'] };
  const C = 2 * Math.PI * 108, bar = document.getElementById('bar'), t = document.getElementById('t');
  bar.style.strokeDasharray = C;
  let mode = 'work', left = 25 * 60, total = left, timer = null, done = 2;
  const fmt = s => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  const draw = () => { t.textContent = fmt(left); bar.style.strokeDashoffset = C * (1 - left / total);
    document.querySelectorAll('#dots i').forEach((d, i) => d.classList.toggle('done', i < done)); };
  const set = m => { mode = m; const [min, label, color] = MODES[m]; total = left = min * 60;
    document.body.style.setProperty('--accent', color); document.getElementById('label').textContent = label;
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.mode === m)); stop(); draw(); };
  const stop = () => { clearInterval(timer); timer = null; go.textContent = 'Старт'; };
  const go = document.getElementById('go');
  go.onclick = () => { if (timer) return stop(); go.textContent = 'Пауза';
    timer = setInterval(() => { if (--left <= 0) next(); draw(); }, 1000); };
  const next = () => { if (mode === 'work') { done = (done + 1) % 5; set(done === 4 ? 'long' : 'short'); } else set('work'); };
  document.getElementById('skip').onclick = next;
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => set(b.dataset.mode));
  left = 18 * 60 + 42; draw();
</script>
</body>
</html>
${fence}

Как устроен:
- **Работа, перерыв, длинный перерыв.** 25, 5 и 15 минут, каждый четвёртый перерыв длинный.
- **Кольцо** показывает, сколько осталось, и меняет цвет вместе с режимом.
- **Точки внизу** считают завершённые циклы.

Могу добавить звук в конце отрезка или настройку длительности.`,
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
    <h1>Кофе, который<br>обжариваем сами</h1>
    <p>Свежая обжарка каждую пятницу. Зерно из Эфиопии, Колумбии и Бразилии.</p>
    <a class="cta" href="#menu">Смотреть меню</a>
  </header>
  <main>
    <section id="menu">
      <h2>Меню</h2>
      <div class="grid">
        <article><h3>Эспрессо</h3><p>Плотный, с нотами шоколада</p><b>150 ₽</b></article>
        <article><h3>Капучино</h3><p>Молоко 3,2% или овсяное</p><b>220 ₽</b></article>
        <article><h3>Раф лавандовый</h3><p>Сливки, ваниль, лаванда</p><b>280 ₽</b></article>
        <article><h3>Фильтр дня</h3><p>Спросите бариста о сорте</p><b>190 ₽</b></article>
      </div>
    </section>
    <section id="visit" class="visit">
      <div><h2>Как добраться</h2><p>ул. Садовая, 12 · 3 минуты от метро</p></div>
      <div><h2>Часы работы</h2><p>Пн–Пт 8:00–21:00<br>Сб–Вс 9:00–22:00</p></div>
    </section>
  </main>
  <footer>© Кофейня «Зерно»</footer>
</body>
</html>
`;
const CAFE_CSS = `:root { --bean: #3b2a20; --cream: #f6efe6; --accent: #c8763f; }
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; color: var(--bean); background: var(--cream); }
.hero { padding: 28px 40px 72px; color: #fff; background: radial-gradient(circle at 80% 20%, #6d4a33, var(--bean) 70%); }
nav { display: flex; gap: 24px; align-items: center; margin-bottom: 64px; }
nav a { color: #e8d9c8; text-decoration: none; font-size: 15px; }
.logo { font-weight: 800; font-size: 22px; letter-spacing: 1px; margin-right: auto; }
h1 { font-size: 46px; line-height: 1.1; margin: 0 0 16px; }
.hero p { max-width: 440px; color: #e8d9c8; font-size: 17px; line-height: 1.5; }
.cta { display: inline-block; margin-top: 20px; padding: 13px 26px; border-radius: 999px; background: var(--accent);
       color: #fff; text-decoration: none; font-weight: 600; }
main { max-width: 880px; margin: 0 auto; padding: 48px 40px; }
h2 { font-size: 26px; margin: 0 0 20px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 16px; }
article { padding: 20px; border-radius: 16px; background: #fff; box-shadow: 0 6px 20px rgba(59, 42, 32, .08); }
article h3 { margin: 0 0 6px; font-size: 17px; }
article p { margin: 0 0 14px; color: #8a7565; font-size: 14px; }
article b { color: var(--accent); font-size: 18px; }
.visit { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 48px; padding: 28px;
         border-radius: 20px; background: #efe3d4; }
.visit h2 { font-size: 19px; margin-bottom: 8px; }
.visit p { margin: 0; line-height: 1.6; }
footer { padding: 28px; text-align: center; color: #a08c7c; font-size: 14px; }
`;

/** Файлы рабочих папок проектов: заглушка показывает их в просмотре сайта. */
export const SEED_FILES: Record<string, Record<string, string>> = {
  [CAFE]: { 'index.html': CAFE_HTML, 'style.css': CAFE_CSS },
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

const assistant = (id: string, content: string, reasoning: string, t: number, extra: object = {}) => ({
  id,
  role: 'assistant' as const,
  content,
  reasoning,
  reasoningMs: 1800 + (content.length % 3000),
  stats: { tokens: Math.round(content.length / 3.4), tokensPerSecond: 48.6 },
  createdAt: t,
  ...extra,
});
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

- **index.html**: первый экран с призывом, меню из четырёх позиций, блок с адресом и часами работы.
- **style.css**: тёплая кофейная палитра, карточки меню перестраиваются под ширину экрана.

Страница уже открыта справа. Если пришлёте фотографии зала, добавлю галерею.`,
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
                call('d1', 'read_file', { path: 'style.css' }, { lines: 540, from: 1, to: 300 }, 'style.css — строки 1–300 из 540'),
                call('d2', 'read_file', { path: 'style.css', offset: 301 }, { lines: 540, from: 301, to: 540 }, 'style.css — строки 301–540 из 540'),
                call('d3', 'read_file', { path: 'script.js' }, { lines: 160 }, 'script.js (160 строк)'),
              ],
            },
            {
              content: '',
              calls: [
                call('d4', 'edit_file', { path: 'style.css', old_text: 'var(--bean) 70%', new_text: '#1c130d 70%' }, { replaced: 1 }, 'Изменил style.css'),
                call('d5', 'edit_file', { path: 'script.js', old_text: "behavior: 'auto'", new_text: "behavior: 'smooth'" }, { replaced: 1 }, 'Изменил script.js'),
                call('d6', 'edit_file', { path: 'style.css', old_text: '.cta {', new_text: '.cta {\n  transition: background .2s;' }, { replaced: 1 }, 'Изменил style.css'),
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
    id: 'seed-pomodoro',
    title: 'Таймер помодоро',
    titleSource: 'auto',
    createdAt: now - 12 * M,
    updatedAt: now - 12 * M,
    messages: [
      user('m1', 'Сделай таймер помодоро с кольцом прогресса', now - 12 * M),
      assistant('m2', REPLY_POMODORO.content, REPLY_POMODORO.reasoning, now - 12 * M),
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
