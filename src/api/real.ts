/*
 * Настоящий «бэкенд»: помощник Synapane на этом же компьютере (server/index.ts).
 * Тот же интерфейс SynapaneApi, что и у заглушки, — остальной код разницы не замечает.
 */
import { DOC_FILE } from '../documents';
import type { GpuInfo, ModelStatus, NightState, SetupInfo, SynapaneApi } from './types';
import { withDefaults } from './types';
import { previewKey } from '../agent';

/** Помощник не отвечает вовсе (выключен) — говорим по-человечески. */
const OFFLINE = 'Synapane не отвечает. Если окно долго было закрыто — запустите ярлык Synapane заново.';

async function request(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new Error(OFFLINE);
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await request(url, init);
  if (!r.ok) {
    const body = await r.json().catch(() => null);
    throw new Error(body?.error ?? `Ошибка ${r.status}`);
  }
  return r.json();
}

const put = (url: string, data: unknown) =>
  call<void>(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
const post = <T,>(url: string, data: unknown) =>
  call<T>(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
const del = (url: string) => call<void>(url, { method: 'DELETE' });
const enc = encodeURIComponent;

export const realApi: SynapaneApi = {
  async getStatus(): Promise<ModelStatus> {
    try {
      return await call<ModelStatus>('/api/status');
    } catch {
      return { state: 'loading', message: 'Жду помощника Synapane…' };
    }
  },

  async chatCompletions(req, signal, opts) {
    const r = await request('/api/chat/completions' + (opts?.cloud ? `?cloud=${enc(opts.cloud)}` : opts?.answer ? '?answer' : ''), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
      signal,
    });
    if (!r.ok || !r.body) {
      const body = await r.json().catch(() => null);
      throw new Error(body?.error ?? `Ошибка ${r.status}`);
    }
    return r.body;
  },

  listChats: () => call('/api/chats'),
  getChat: (id, full) => call(`/api/chats/${enc(id)}${full ? '?full' : ''}`),
  keepImage: async (image) =>
    (await call<{ url: string }>('/api/chat-images', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image }) })).url,
  keepDoc: async (file) =>
    (await call<{ doc: string }>(`/api/chat-docs?type=${DOC_FILE.exec(file.name)?.[1].toLowerCase() ?? 'pdf'}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file })).doc,
  docUrl: (doc) => `/api/chat-docs/${enc(doc)}`,
  openDoc: (doc, name) => call('/api/chat-docs/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doc, name }) }),
  saveChat: (chat) => put(`/api/chats/${enc(chat.id)}`, chat),
  deleteChat: (id) => del(`/api/chats/${enc(id)}`),
  deleteAllChats: () => del('/api/chats'),
  searchChats: (q) => call(`/api/search?q=${enc(q)}`),
  listArtifacts: () => call('/api/artifacts'),

  listProjects: () => call('/api/projects'),
  getProject: (id) => call(`/api/projects/${enc(id)}`),
  saveProject: (p) => put(`/api/projects/${enc(p.id)}`, p),
  deleteProject: (id, space) => del(`/api/projects/${enc(id)}?space=${space}`),

  getAppInfo: () => call('/api/app'),

  async pickFolder() {
    const r = await call<{ path: string | null }>('/api/folders/pick', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    return r.path;
  },
  async newFolder(name) {
    const r = await call<{ path: string }>('/api/folders/new', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    return r.path;
  },
  listFolders: () => call('/api/folders'),
  setOpenFolder: (folder) =>
    call('/api/folders/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ folder }) }),
  getSetup: () => call<SetupInfo>('/api/setup'),
  pickSetupFile: (kind, start) =>
    call('/api/setup/pick', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, start }) }),
  finishSetup: (choice) =>
    call('/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(choice) }),
  startDownload: (id) =>
    call('/api/setup/download', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }),
  getDownloads: () => call('/api/setup/downloads'),
  switchModel: (model) =>
    call('/api/model/switch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }) }),
  getCloud: () => call('/api/cloud'),
  connectCloud: (service, key, url) => post('/api/cloud/connect', { service, key, url }),
  copyCloudKey: (service) => post('/api/cloud/copy-key', { service }),
  disconnectCloud: (service) => post('/api/cloud/disconnect', { service }),
  listCloudModels: (service) => call(`/api/cloud/models?service=${enc(service)}`),
  removeCloudModel: (id) => post('/api/cloud/remove', { id }),
  getCloudUsage: () => call('/api/cloud/usage'),
  shareUsage: () => call('/api/cloud/usage/share'),
  takeUsage: (share) => post('/api/cloud/usage/share', share),
  getCloudChatCosts: () => call('/api/cloud/chats'),
  getLocalUsage: () => call('/api/usage'),
  getCloudKey: () => call('/api/cloud/key'),
  getCloudBalance: () => call('/api/cloud/balance'),
  setLora: (on) =>
    call('/api/model/lora', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on }) }),
  getVoiceModels: () => call('/api/voice/models'),
  getTranslators: () => call('/api/translate/models'),
  translate: async (text) =>
    (await call<{ text: string }>('/api/translate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) })).text,
  getImageModels: () => call('/api/images/models'),
  hush: (on) => call('/api/voice/hush', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on }), keepalive: true }),
  drawImage: async (prompt, shape, label, edit) =>
    (await call<{ id: string }>('/api/images/draw', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, shape, label, edit }) })).id,
  getImageJob: (id) => call(`/api/images/jobs/${enc(id)}`),
  cancelImageJob: (id) => call(`/api/images/jobs/${enc(id)}/cancel`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
  listImages: () => call('/api/images'),
  deleteImage: (id) => call(`/api/images/${enc(id)}`, { method: 'DELETE', headers: { 'content-type': 'application/json' } }),
  imageUrl: (id) => `/api/images/file/${enc(id)}.png`,
  transcribe: async (samples) =>
    (
      await call<{ text: string }>('/api/voice/transcribe', {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: samples.slice().buffer,
      })
    ).text,
  deleteModel: (id) =>
    call('/api/model/delete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }),
  revealModel: (model) =>
    call('/api/model/reveal', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }) }),
  cancelDownload: (id) =>
    call('/api/setup/download/cancel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }),
  discardDownload: (id) =>
    call('/api/setup/download/discard', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }),
  retryStart: () => call('/api/retry', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
  getGpu: () => call<GpuInfo | null>('/api/gpu').catch(() => null),
  unloadModel: () =>
    call('/api/model/unload', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
  wakeModel: () => call('/api/model/wake', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
  openInBrowser: () =>
    call('/api/open-browser', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
  openFile: (folder, path, reveal) =>
    call('/api/files/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ folder, path, reveal }) }),
  getMemory: async () => (await call<{ facts: string[] }>('/api/memory')).facts,
  remember: (args) =>
    call('/api/memory', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) }),
  clearMemory: () => del('/api/memory'),

  docsFolder: async () =>
    (await call<{ path: string }>('/api/files/docs-folder', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).path,
  undoTurn: (turn) =>
    call('/api/tools/undo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ turn }) }),
  folderFiles: (folder) => post('/api/files/names', { folder }),
  listFolder: (folder, path) => post('/api/files/list', { folder, path }),
  readFile: (folder, path) => post('/api/files/read', { folder, path }),
  getChanges: (folder, turns) => post('/api/files/changes', { folder, turns }),
  revertChanges: (folder, turns, path) => post('/api/files/revert', { folder, turns, path }),
  previewUrl: (folder, path = 'index.html') => `/preview/${previewKey(folder)}/${path.split(/[\\/]/).map(encodeURIComponent).join('/')}`,
  runWebTool: (name, args, space, signal) =>
    call('/api/web', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, args, space }), signal }),
  runTool: (folder, name, args, opts) =>
    call('/api/tools', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ folder, name, args, turn: opts?.turn }),
      signal: opts?.signal,
    }),

  getEngine: () => call('/api/engine'),
  checkEngine: () => call('/api/engine/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
  updateEngine: () => call('/api/engine/update', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
  getNight: () => call('/api/night'),
  nightPrograms: () => call('/api/night/programs'),
  night: (q) => call('/api/night', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(q) }),
  checkUpdate: () => call('/api/update/check', { method: 'POST' }),
  startUpdate: () => call('/api/update', { method: 'POST' }),
  getUpdate: () => call('/api/update'),

  getSettings: async () => withDefaults(await call('/api/settings')),
  saveSettings: (s) => put('/api/settings', s),

  keepAlive(onChange, onSleep, onNight) {
    // EventSource держит соединение открытым и сам переподключается, если помощник перезапустили.
    // Таймеры Edge в фоне притормаживает, а открытое соединение — нет.
    // standalone=1 — мы в окне установленного приложения: помощник запомнит, что установка настоящая
    const standalone = window.matchMedia('(display-mode: standalone)').matches ? 1 : 0;
    const es = new EventSource(`/api/alive?standalone=${standalone}`);
    es.onopen = () => onChange(true);
    es.onerror = () => onChange(false);
    es.addEventListener('sleep', onSleep);
    es.addEventListener('night', (e) => onNight(JSON.parse((e as MessageEvent<string>).data) as NightState));
    return () => es.close();
  },
};
