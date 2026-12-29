/*
 * Страница «Расходы» в режиме «API»: сколько ушло денег, запросов и токенов по дням, моделям и чатам,
 * и что осталось на ключе OpenRouter и на счёте DeepSeek.
 */
import { useEffect, useState, type ReactNode } from 'react';
import * as I from '../icons';
import { RefreshButton } from './Artifact';
import { api, type CloudBalance, type CloudChatCost, type CloudKeyInfo, type CloudService, type CloudState, type CloudUsageDay, type CloudUsageRow } from '../api';
import { plural } from '../agent';
import { usd } from '../utils';
import { CloudLogo } from './ModelLogo';
import { DayChart, Figure, PeriodSwitch, Share, inPeriod, tokensText } from './Usage';

const requestsText = (n: number) => `${n.toLocaleString('ru-RU')} ${plural(n, 'запрос', 'запроса', 'запросов').split(' ')[1]}`;
/** Сумма; ≈ — часть посчитана по ценам моделей. */
const costText = (r: { cost?: number; approx?: boolean }) => (r.cost === undefined ? 'неизвестно' : (r.approx && r.cost ? '≈ ' : '') + usd(r.cost));

/** Одна строка на модель за все дни периода. */
function sumByModel(days: CloudUsageDay[]): CloudUsageRow[] {
  const out = new Map<string, CloudUsageRow>();
  for (const d of days)
    for (const m of d.models) {
      const r = out.get(m.id);
      if (!r) out.set(m.id, { ...m });
      else {
        r.requests += m.requests;
        r.tokensIn += m.tokensIn;
        r.tokensOut += m.tokensOut;
        if (m.cost !== undefined) r.cost = (r.cost ?? 0) + m.cost;
        if (m.approx) r.approx = true;
      }
    }
  return [...out.values()].sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0) || b.requests - a.requests);
}
function total(rows: CloudUsageRow[]) {
  const t = { cost: 0, approx: false, requests: 0, tokensIn: 0, tokensOut: 0 };
  for (const r of rows) {
    t.cost += r.cost ?? 0;
    t.approx ||= !!r.approx;
    t.requests += r.requests;
    t.tokensIn += r.tokensIn;
    t.tokensOut += r.tokensOut;
  }
  return t;
}
/** Самые дорогие чаты срока. */
function sumByChat(list: CloudChatCost[]): CloudChatCost[] {
  const out = new Map<string, CloudChatCost>();
  for (const c of list) {
    const r = out.get(c.id);
    if (!r) out.set(c.id, { ...c });
    else {
      r.answers += c.answers;
      r.cost += c.cost;
    }
  }
  return [...out.values()].sort((a, b) => b.cost - a.cost || b.answers - a.answers).slice(0, 5);
}

/** «−18%» рядом с суммой, в подсказке — с чем сравнили. Сравнить не с чем — ничего. */
function Compared({ now, before, period }: { now: number; before: number; period: number }) {
  const diff = before && now ? Math.round((now / before - 1) * 100) : 0;
  if (!diff) return null;
  const than = period === 1 ? 'вчера' : `за прошлые ${period} дней`;
  return (
    <span className="spend-diff" role="img" aria-label={`На ${Math.abs(diff)}% ${diff > 0 ? 'больше' : 'меньше'}, чем ${than}`} data-tip="">
      {diff > 0 ? '+' : '−'}
      {Math.abs(diff)}%
    </span>
  );
}

const RESET = { daily: ' на сегодня', weekly: ' на неделю', monthly: ' на месяц' };

function Meter({ label, value, part }: { label: string; value: string; part?: number }) {
  return (
    <div className="spend-meter">
      <span>{label}</span>
      <b>{value}</b>
      {part !== undefined && (
        <span className="spend-share">
          <i style={{ width: `${Math.min(1, Math.max(0, part)) * 100}%` }} />
        </span>
      )}
    </div>
  );
}

/** Карточка сервиса. Место занято сразу: его ответ страницу не сдвигает. */
function ServiceCard({ title, site, lines, silent, children }: { title: string; site: string; lines: number; silent?: string; children: ReactNode }) {
  return (
    <section className="spend">
      <div className="spend-title">
        <h2>{title}</h2>
        <button className="btn small" onClick={() => window.open(site, '_blank', 'noopener')}>
          Баланс на сайте
        </button>
      </div>
      {silent ? (
        <p className="spend-none">{silent}</p>
      ) : children ? (
        <div className="spend-meters">{children}</div>
      ) : (
        <div className="spend-meters loading" style={{ height: lines * 34 + 26 }} aria-label="Загрузка">
          {Array.from({ length: lines }, (_, i) => (
            <i key={i} />
          ))}
        </div>
      )}
    </section>
  );
}

function BalanceCard({ info, spent }: { info: CloudBalance | null | undefined; spent: string }) {
  return (
    <ServiceCard title="Счёт DeepSeek" site="https://platform.deepseek.com/usage" lines={2} silent={info === null ? 'DeepSeek не ответил' : undefined}>
      {info && (
        <>
          <Meter label="Остаток на счёте" value={[(info.usd || !info.cny) && usd(info.usd), info.cny && `${info.cny.toFixed(2).replace('.', ',')} ¥`].filter(Boolean).join(' и ')} />
          <Meter label="Потрачено через Synapane" value={spent} />
        </>
      )}
    </ServiceCard>
  );
}

function KeyCard({ info }: { info: CloudKeyInfo | null | undefined }) {
  return (
    <ServiceCard title="Ключ OpenRouter" site="https://openrouter.ai/settings/credits" lines={3} silent={info === null ? 'OpenRouter не ответил' : undefined}>
      {info && (
        <>
          {info.left !== undefined && !!info.limit && (
            <Meter label={`Потрачено из лимита ключа${info.reset ? RESET[info.reset] : ''}`} value={`${usd(Math.min(info.limit, Math.max(0, info.limit - info.left)))} из ${usd(info.limit)}`} part={1 - info.left / info.limit} />
          )}
          {!!info.freeLimit && <Meter label="Бесплатные запросы сегодня" value={`${Math.min(info.freeUsed ?? 0, info.freeLimit)} из ${info.freeLimit}`} part={(info.freeUsed ?? 0) / info.freeLimit} />}
          <Meter label="Потрачено за всё время" value={usd(info.total)} />
        </>
      )}
    </ServiceCard>
  );
}

/** Прошлый ответ: при возврате на страницу всё на месте сразу, свежее подменяет его молча. */
const last: { usage?: CloudUsageDay[]; chats?: CloudChatCost[]; key?: CloudKeyInfo | null; balance?: CloudBalance | null } = {};

const SERVICES: Record<string, string> = { openrouter: 'OpenRouter', openai: 'OpenAI', custom: 'Другой адрес' };
const serviceOf = (id: string) => id.split(':')[0];

export function SpendingPage({
  connections,
  current,
  onOpenChat,
  onConnect,
}: {
  connections: CloudState['connections'];
  /** Сервис включённой модели: его карточка первая. */
  current?: CloudService;
  onOpenChat: (id: string) => void;
  /** Ни один сервис не подключён: ведёт на страницу «Модели». */
  onConnect?: () => void;
}) {
  const [data, setData] = useState({ ...last });
  const [period, setPeriod] = useState(30);
  /** Сколько раз нажали «Обновить». */
  const [again, setAgain] = useState(0);
  const [busy, setBusy] = useState(false);
  const openRouter = connections.some((c) => c.service === 'openrouter');
  const deepseek = connections.some((c) => c.name === 'DeepSeek');
  useEffect(() => {
    let gone = false;
    const put = (patch: typeof last) => {
      Object.assign(last, patch);
      if (!gone) setData({ ...last });
    };
    const wait: Promise<unknown>[] = [
      Promise.all([api.getCloudUsage().catch(() => last.usage ?? []), api.getCloudChatCosts().catch(() => last.chats ?? [])]).then(([usage, chats]) => put({ usage, chats })),
    ];
    // Сервис может ответить не сразу — остальное его не ждёт
    if (openRouter) wait.push(api.getCloudKey().then((key) => put({ key }), () => put({ key: null })));
    if (deepseek) wait.push(api.getCloudBalance().then((balance) => put({ balance }), () => put({ balance: null })));
    // Страница на миг бледнеет: видно, что обновилось, даже если цифры те же
    if (again) {
      setBusy(true);
      void Promise.all([...wait, new Promise((r) => setTimeout(r, 300))]).then(() => !gone && setBusy(false));
    }
    return () => {
      gone = true;
    };
  }, [openRouter, deepseek, again]);
  const { usage, chats } = data;
  if (!usage || !chats) return <div className="page" />;

  const some = usage.length > 0;
  const rows = sumByModel(inPeriod(usage, period));
  const t = total(rows);
  const before = total(sumByModel(inPeriod(usage, period, 1)));
  const chatsNow = inPeriod(chats, period);
  const byChat = sumByChat(chatsNow.filter((c) => !c.deleted));
  const goneCost = chatsNow.reduce((n, c) => n + (c.deleted ? c.cost : 0), 0);
  // Работали только бесплатные модели — показываем запросы: по деньгам все дни пустые
  const paid = usage.some((d) => d.models.some((m) => m.cost));
  const days = usage.map((d) => {
    const s = total(d.models);
    return { date: d.date, value: paid ? s.cost : s.requests, text: `${costText(s)}, ${requestsText(s.requests)}` };
  });
  // Одна и та же модель бывает у разных сервисов: подписываем, чей счёт тратился
  const mixed = new Set(usage.flatMap((d) => d.models.map((m) => serviceOf(m.id)))).size > 1;
  const via = (id: string) => connections.find((c) => c.service === serviceOf(id))?.name ?? SERVICES[serviceOf(id)];
  const cards = [
    openRouter && <KeyCard key="openrouter" info={data.key} />,
    deepseek && <BalanceCard key="custom" info={data.balance} spent={costText(total(sumByModel(usage).filter((r) => serviceOf(r.id) === 'custom')))} />,
  ].filter((c) => !!c);
  cards.sort((a, b) => Number(b.key === current) - Number(a.key === current));
  const share = (r: CloudUsageRow) => (t.cost ? (r.cost ?? 0) / t.cost : t.requests ? r.requests / t.requests : 0);
  return (
    <div className="page">
      <div className={'page-inner spending' + (busy ? ' busy' : '')}>
        <div className="page-header">
          <h1>Расходы</h1>
          {(some || cards.length > 0) && (
            <div className="cloud-tools">
              <RefreshButton large busy={busy} onClick={() => setAgain((n) => n + 1)} />
              {some && <PeriodSwitch value={period} onChange={setPeriod} />}
            </div>
          )}
        </div>
        {!some && !cards.length && (
          <div className="page-empty">
            <I.Spending size={32} />
            <p>Запросов ещё не было</p>
            {onConnect && (
              <button className="btn small" onClick={onConnect}>
                <I.Plus size={14} /> Подключить сервис
              </button>
            )}
          </div>
        )}
        {some && (
          <section className="spend">
            <div className="spend-figures">
              <Figure big value={costText(t)} label="Потрачено" note={<Compared now={t.cost} before={before.cost} period={period} />} />
              <Figure value={t.requests.toLocaleString('ru-RU')} label="Запросов" />
              <Figure value={usd(t.requests ? t.cost / t.requests : 0)} label="В среднем за запрос" />
              <Figure value={tokensText(t.tokensIn)} label="Токенов отправлено" />
              <Figure value={tokensText(t.tokensOut)} label="Токенов получено" />
            </div>
            <DayChart days={days} period={period} title={paid ? 'Расход по дням' : 'Запросы по дням'} top={paid ? usd : requestsText} />
          </section>
        )}
        {some && (
          <section className="spend">
            <div className="spend-title">
              <h2>По моделям</h2>
            </div>
            {rows.length ? (
              <table className="spend-table">
                <thead>
                  <tr>
                    <th>Модель</th>
                    <th>Запросы</th>
                    <th>Отправлено</th>
                    <th>Получено</th>
                    <th>Доля</th>
                    <th>Потрачено</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <span className="spend-model">
                          <CloudLogo id={r.id} size={16} />
                          <span>
                            {r.name}
                            {mixed && <span className="spend-via"> {via(r.id)}</span>}
                          </span>
                        </span>
                      </td>
                      <td>{r.requests.toLocaleString('ru-RU')}</td>
                      <td>{tokensText(r.tokensIn)}</td>
                      <td>{tokensText(r.tokensOut)}</td>
                      <td>
                        <Share part={share(r)} />
                      </td>
                      <td>{costText(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="spend-none">За этот срок запросов не было</p>
            )}
          </section>
        )}
        <div className="spend-pair">
          {some && (
            <section className="spend">
              <div className="spend-title">
                <h2>По чатам</h2>
              </div>
              {byChat.length || goneCost ? (
                <div className="spend-chats">
                  {byChat.map((c) => (
                    <button key={c.id} onClick={() => onOpenChat(c.id)}>
                      <span>{c.title}</span>
                      <b>{usd(c.cost)}</b>
                    </button>
                  ))}
                  {goneCost > 0 && <Meter label="Удалённые чаты" value={usd(goneCost)} />}
                </div>
              ) : (
                <p className="spend-none">За этот срок ответов не было</p>
              )}
            </section>
          )}
          {cards.length > 0 && <div className="spend-side">{cards}</div>}
        </div>
      </div>
    </div>
  );
}
