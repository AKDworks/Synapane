// Один раз «устанавливает» Synapane в Edge как приложение: своё имя и чёткий значок в панели задач.
// Synapane должен быть запущен. Скрипт открывает обычное окно Edge с профилем Synapane —
// нажми там значок «Установить приложение» в адресной строке (или меню … → Приложения → Установить).
// Скрипт сам заметит новое приложение и запишет его номер в data/edge-app.json.
// Запуск: npm run install-app
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = process.env.SYNAPANE_DATA ? path.resolve(process.env.SYNAPANE_DATA) : path.join(ROOT, 'data');
const PROFILE = path.join(DATA, 'edge-profile');
const APPS = path.join(PROFILE, 'Default', 'Web Applications', 'Manifest Resources');
const cfg = JSON.parse(fs.readFileSync(path.join(DATA, 'config.json'), 'utf8'));
const url = `http://127.0.0.1:${cfg.port ?? 3210}/`;

const edge = [
  path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
  path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
].find((p) => fs.existsSync(p));
if (!edge) throw new Error('Edge не найден');

const list = () => (fs.existsSync(APPS) ? fs.readdirSync(APPS) : []);
const before = new Set(list());

// --wait-only: окно уже открыто, только ждём установку
if (!process.argv.includes('--wait-only')) {
  spawn(edge, [`--user-data-dir=${PROFILE}`, '--profile-directory=Default', '--no-first-run', '--new-window', url], {
    detached: true,
    stdio: 'ignore',
  }).unref();
}
console.log('Открыл Edge. Нажмите «Установить приложение» в адресной строке и подтвердите. Жду до 5 минут…');

const until = Date.now() + 5 * 60_000;
while (Date.now() < until) {
  const added = list().filter((d) => !before.has(d));
  if (added.length) {
    fs.writeFileSync(path.join(DATA, 'edge-app.json'), JSON.stringify({ appId: added[0], url }, null, 2));
    console.log(`Готово: Synapane установлен (${added[0]}). Теперь ярлык открывает его как приложение.`);
    process.exit(0);
  }
  await new Promise((r) => setTimeout(r, 1000));
}
console.log('Установка не замечена за 5 минут — ничего не поменял.');
process.exit(1);
