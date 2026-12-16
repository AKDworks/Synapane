/*
 * Режимы разрешений агента и проверка команд на опасность.
 *
 *  - «Спрашивать» (ask): каждое изменение файлов и каждая команда ждут «да»;
 *  - «Авто» (auto): сам читает, пишет, ставит пакеты в папку, запускает проект;
 *    спрашивает про удаление и переименование, опасные и «чужие» команды (см. ниже);
 *  - «Полный доступ» (full): всё сам, в том числе удаление; спрашивает только то,
 *    что может навредить самой Windows (диски, реестр, службы, антивирус, выключение).
 *
 * Команды распознаются по тексту. Это ловит обычные случаи, но не хитро спрятанную команду —
 * поэтому всё «спрятанное» (вложенный powershell, Invoke-Expression, base64) тоже считается опасным.
 */
import type { Settings } from './api/types';

export type AgentMode = Settings['agent']['mode'];

/** system — может навредить Windows (спрашиваем даже в «Полном доступе»); risky — спрашиваем в «Авто». */
export interface Risk {
  level: 'system' | 'risky';
  /** Коротко, почему спрашиваем: «удаляет файлы». */
  reason: string;
}

const W = (words: string) => new RegExp(`(^|[\\s;|&(){}'"\`])(${words})(?=$|[\\s;|&(){}'"\`.,:])`, 'i');

const SYSTEM: [RegExp, string][] = [
  [/format-volume|clear-disk|initialize-disk|\bdiskpart\b|\bformat\s+[a-z]:|\bcipher\s+\/w|\bbcdedit\b|\bvssadmin\b/i, 'трогает диски'],
  [/\b(reg(\.exe)?\s+(add|delete|import|load|restore)|set-itemproperty|new-itemproperty|remove-itemproperty)\b|hk(lm|cu|cr|u)\s*:|registry::/i, 'меняет реестр Windows'],
  [/\b(sc(\.exe)?\s+(stop|delete|config|create)|set-service|new-service|stop-service|remove-service)\b/i, 'меняет службы Windows'],
  [/\b(shutdown|restart-computer|stop-computer|logoff)\b/i, 'выключает или перезагружает компьютер'],
  [/\b(set-mppreference|add-mppreference|netsh|new-netfirewallrule|set-netfirewall|disable-netadapter)\b/i, 'меняет защиту или сеть Windows'],
  [/\b(schtasks|register-scheduledtask|set-executionpolicy|takeown|icacls|cacls|runas|net\s+user|net\s+localgroup)\b/i, 'меняет права или автозапуск'],
  [/\b(winget|choco|scoop|msiexec)\b/i, 'ставит программу в Windows'],
];

const RISKY: [RegExp, string][] = [
  [W('remove-item|rm|rmdir|rd|del|erase|ri|rimraf|clear-content|clc'), 'удаляет файлы'],
  [/\bgit\s+(clean|reset\s+--hard|checkout\s+--|restore|branch\s+-d|push|rebase|commit\s+--amend|stash\s+drop)/i, 'меняет историю git или отправляет код'],
  [W('move-item|mv|move|rename-item|ren|rni|mi'), 'переносит или переименовывает файлы'],
  [
    /\b(invoke-webrequest|iwr|invoke-restmethod|irm|curl|wget|start-bitstransfer|bitsadmin|certutil)\b|downloadfile|downloadstring|net\.webclient|system\.net\.http/i,
    'скачивает файлы из интернета',
  ],
  [/\b(stop-process|taskkill|kill)\b/i, 'останавливает программы'],
  [/\b(start-process|saps|invoke-item|ii)\b|\bstart\s+["']?[a-z]:|\.(exe|msi|bat|cmd|ps1|vbs|scr)\b/i, 'запускает программу или скрипт'],
  [/\b(invoke-expression|iex|add-type)\b|-enc(odedcommand)?\b|frombase64string|\|\s*(sh|bash|powershell|pwsh|cmd)\b|\b(powershell|pwsh)(\.exe)?\s|\bcmd(\.exe)?\s+\/c/i, 'выполняет спрятанную команду'],
  [/\bnpm\s+(i|install|add|uninstall|rm|update|link)\b[^;|&]*\s(-g|--global)\b|\bnpm\s+(link|publish|unpublish)\b|\bgit\s+config\s+--global/i, 'меняет что-то для всего компьютера'],
  // pip без виртуального окружения ставит пакет в общий Python компьютера
  [/\bpip3?(\.exe)?\s+install\b|\bpython3?(\.exe)?\s+-m\s+pip\s+install\b/i, 'ставит пакет Python для всего компьютера'],
  // Пути за пределами рабочей папки: C:\…, \\сервер, .., ~, переменные окружения пользователя
  [/(^|[\s"'=(])[a-z]:[\\/]|\\\\[^\s\\]+\\|\.\.[\\/]|(^|[\s"'])~[\\/]|\$env:|%(userprofile|appdata|localappdata|programfiles|windir|systemroot|temp|tmp)%|\$home\b/i, 'выходит за рабочую папку'],
];

/** Чем опасна команда; null — обычная (npm install, npm run dev, node, git status…). */
export function commandRisk(command: string): Risk | null {
  const c = command.replace(/\r/g, '');
  for (const [re, reason] of SYSTEM) if (re.test(c)) return { level: 'system', reason };
  for (const [re, reason] of RISKY) {
    if (!re.test(c)) continue;
    // pip внутри виртуального окружения проекта — это как npm install, не спрашиваем
    if (reason.startsWith('ставит пакет Python') && /(\.?venv|virtualenv)[\\/]/i.test(c)) continue;
    return { level: 'risky', reason };
  }
  return null;
}

/**
 * Нужно ли спросить человека перед этим действием агента. Возвращает причину (для карточки) или null.
 * name — инструмент, args — его аргументы.
 */
export function askReason(mode: AgentMode, name: string, args: Record<string, unknown>): string | null {
  const write = name === 'write_file' || name === 'edit_file' || name.startsWith('make_');
  const removeOrMove = name === 'delete_file' || name === 'move_file';
  const command = name === 'run_command';
  if (!write && !removeOrMove && !command) return null; // чтение, вывод, остановка — без вопросов
  if (mode === 'ask') return '';
  if (command) {
    const risk = commandRisk(String(args.command ?? ''));
    if (!risk) return null;
    if (mode === 'full' && risk.level !== 'system') return null;
    return risk.reason;
  }
  if (removeOrMove && mode === 'auto') return name === 'delete_file' ? 'удаляет файл' : 'переименовывает';
  return null;
}

export const MODE_LABEL: Record<AgentMode, string> = {
  ask: 'Спрашивать',
  auto: 'Авто',
  full: 'Полный доступ',
};

/** Что делает режим — одной фразой (настройки, меню под полем ввода). */
export const MODE_DESC: Record<AgentMode, string> = {
  ask: 'Каждое действие только с вашего согласия.',
  auto: 'Действует сам, но спросит перед удалением и опасными командами.',
  full: 'Делает всё сам, даже удаляет файлы. Включайте осторожно.',
};
