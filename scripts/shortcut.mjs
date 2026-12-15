// Создаёт ярлык «Synapane» на рабочем столе и значки (public/synapane.ico, public/icon-*.png) из public/logo.svg.
// Запуск: npm run shortcut
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const ICO = path.join(ROOT, 'public', 'synapane.ico');

function findEdge() {
  return [
    path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
  ].find((p) => fs.existsSync(p));
}

/** Рисуем логотип в PNG нужного размера через Edge без окна. */
function renderPng(edge, dir, size) {
  const html = path.join(dir, `logo-${size}.html`);
  const png = path.join(dir, `logo-${size}.png`);
  fs.writeFileSync(
    html,
    `<html><body style="margin:0;background:transparent"><img src="logo.svg" width="${size}" height="${size}" style="display:block"></body></html>`,
  );
  execFileSync(edge, [
    '--headless=new',
    `--user-data-dir=${path.join(dir, 'profile')}`,
    '--disable-gpu',
    '--hide-scrollbars',
    '--default-background-color=00000000',
    `--window-size=${size},${size}`,
    `--screenshot=${png}`,
    'file:///' + html.replace(/\\/g, '/'),
  ], { stdio: 'ignore' });
  // Edge возвращает управление сразу, а картинку дописывает чуть позже — ждём файл
  const until = Date.now() + 30_000;
  let last = -1;
  while (Date.now() < until) {
    const size = fs.existsSync(png) ? fs.statSync(png).size : -1;
    if (size > 0 && size === last) return fs.readFileSync(png);
    last = size;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
  }
  throw new Error('Edge не нарисовал значок');
}

/** ICO-файл с PNG внутри (так умеет Windows начиная с Vista). */
function buildIco(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  const entries = [];
  let offset = 6 + 16 * pngs.length;
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)]);
}

const edge = findEdge();
if (edge) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'synapane-icon-'));
  fs.copyFileSync(path.join(ROOT, 'public', 'logo.svg'), path.join(tmp, 'logo.svg'));

  const pngs = [512, 256, 192, 64, 48, 32, 16].map((size) => ({ size, data: renderPng(edge, tmp, size) }));
  fs.writeFileSync(ICO, buildIco(pngs.filter((p) => p.size <= 256 && p.size !== 192)));
  // PNG для favicon и для описания приложения (manifest): Windows берёт оттуда большой значок
  for (const { size, data } of pngs) if (size >= 32) fs.writeFileSync(path.join(ROOT, 'public', `icon-${size}.png`), data);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Значок:', ICO);
}

// Ярлыки запускают Synapane.vbs через wscript — так не появляется консольное окно.
//   «Synapane» — как выбрано в настройках (по умолчанию своё окно-приложение);
//   «Synapane в браузере» — всегда вкладкой в браузере по умолчанию, как чат llama.cpp.
const ps = `
$desktop = [Environment]::GetFolderPath('Desktop')
$wsh = New-Object -ComObject WScript.Shell
function Make($name, $extra, $desc) {
  $lnk = $wsh.CreateShortcut((Join-Path $desktop ($name + '.lnk')))
  $lnk.TargetPath = Join-Path $env:SystemRoot 'System32\\wscript.exe'
  $lnk.Arguments = ('"' + $env:SYN_VBS + '" ' + $extra).Trim()
  $lnk.WorkingDirectory = $env:SYN_ROOT
  if (Test-Path $env:SYN_ICO) { $lnk.IconLocation = $env:SYN_ICO }
  $lnk.Description = $desc
  $lnk.Save()
  Write-Output (Join-Path $desktop ($name + '.lnk'))
}
Make 'Synapane' '' 'Synapane — локальный чат с моделью'
Make 'Synapane в браузере' '--browser' 'Synapane во вкладке браузера (127.0.0.1:3210)'
`;
const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], {
  env: { ...process.env, SYN_ROOT: ROOT, SYN_VBS: path.join(ROOT, 'Synapane.vbs'), SYN_ICO: ICO },
  encoding: 'utf8',
});
console.log('Ярлыки:\n' + out.trim());
