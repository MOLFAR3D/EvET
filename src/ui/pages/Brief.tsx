// The top of the Command Center: money today, Omega, activity, trades, notifications and quick actions.
// Every figure comes from the existing engines (core/ledger, core/omega); nothing here calculates money.

import { useMemo, type ReactNode } from 'react';
import { ACTIVITY_LABELS, CONFIDENCE_HINTS, CONFIDENCE_LABELS, TRADE_STATUS_LABELS, REVENUE_ONLY, resultsByActivity, type Activity, type Confidence, type InventoryRow, type Ledger, type TradeStatus, type LedgerNotes, type PeriodResult } from '../../core/ledger';
import type { WalletEntry } from '../../core/capsuleer';
import { omegaProgress, plexInAssets } from '../../core/omega';
import { balanceSeries, periodRange } from '../../core/wallet';
import { fmtAge, fmtPct, fmtQty, fmtSigned, plural } from '../../core/format';
import { ENDING_HOURS } from '../../core/planetary';
import { budgetStore, clock, go, ledgerNotesStore, sde } from '../../state/app';
import { accountsStore, activeStore, authProblem, characterStore, omegaStore, plexPriceStore } from '../../state/capsuleer';
import { cloneSettings } from '../../state/pilot';
import { useLedger } from '../../state/ledger';
import { localStore, useStore } from '../../state/store';
import { sumIsk } from '../../core/finance';
import { Badge, Isk, Metric } from '../components';
import { NavIcon, type IconName } from '../icons';
import { usePageExport } from '../AiExport';
import { commandReport } from '../reports/command';

const DAY = 86_400_000;

// ---------- stores

const QUICK = [
  ['item', 'Аналіз предмета'], ['trade', 'Новий торговий цикл'], ['signature', 'Розшифрувати сигнатуру'], ['operation', 'Додати операцію'],
  ['discover', 'Знайти можливості'], ['scanner', 'Сканувати ринок'], ['orders', 'Черга виставлення'],
] as const;
type QuickId = (typeof QUICK)[number][0];
const QUICK_IDS = QUICK.map(([id]) => id) as readonly string[];
const DEFAULT_QUICK: QuickId[] = ['item', 'trade', 'signature', 'operation'];
/** Quick actions the player chose, in their order. Unknown ids in storage are dropped. */
export const quickStore = localStore<QuickId[]>('nexora.quick', (v) => (Array.isArray(v) ? v.filter((x, i): x is QuickId => QUICK_IDS.includes(x as string) && v.indexOf(x) === i) : DEFAULT_QUICK));

/** Notifications the player closed, by key with the time they were closed. Old ones are forgotten after 30 days. */
export const dismissedStore = localStore<Record<string, number>>('nexora.dismissed', (v) => {
  const out: Record<string, number> = {};
  if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, t] of Object.entries(v)) if (typeof t === 'number' && Number.isFinite(t)) out[k] = t;
  return out;
});
const dismiss = (key: string, now: number) => dismissedStore.set((d) => {
  const next: Record<string, number> = { [key]: now };
  for (const [k, t] of Object.entries(d)) if (now - t < 30 * DAY) next[k] = t;
  return next;
});

// ---------- data

function useActive() {
  const accounts = useStore(accountsStore);
  const active = useStore(activeStore);
  const all = useStore(characterStore);
  const acc = accounts.find((a) => a.characterId === active) ?? null;
  return { acc, data: acc ? all[acc.characterId] ?? null : null };
}

export interface Notice { key: string; tone: 'neg' | 'amber' | 'pos' | 'info'; text: ReactNode; href?: string; action?: string }

/** Notifications worth the player's attention, most urgent first. Pure: built from what is already known. */
export function notices(x: {
  auth: string | null; omegaLeft: number | null; cloneState: string | null; ledger: Ledger | null;
  phantom?: readonly { name: string; qty: number }[]; syncedAt?: number | null;
  /** Extraction programs of PI colonies: ms until each ends (negative: ended). */
  extractorsLeft?: readonly number[];
}): Notice[] {
  const out: Notice[] = [];
  if (x.auth) out.push({ key: `auth:${x.auth}`, tone: 'neg', text: `Вхід EVE потребує оновлення: ${x.auth}`, href: '#/pilot', action: 'Увійти знову' });
  if (x.omegaLeft !== null) {
    const days = Math.ceil(x.omegaLeft / DAY);
    if (x.omegaLeft <= 0) out.push({ key: 'omega:ended', tone: 'amber', text: 'Дата кінця Omega, яку ви вказали, минула. Перевірте стан клона в грі.', href: '#/clone', action: 'Навички й клон' });
    else if (days <= 7) out.push({ key: `omega:${days}`, tone: 'amber', text: `Omega закінчується через ${days} ${plural(days, 'день', 'дні', 'днів')}. Що стане недоступним на Alpha, видно в розділі клона й флоту.`, href: '#/fleet', action: 'Флот на Alpha' });
  }
  if (x.ledger) {
    if (x.ledger.ambiguous.length) out.push({ key: `ambiguous:${x.ledger.ambiguous.map((a) => a.transactionId).join(',')}`, tone: 'neg', text: `${x.ledger.ambiguous.length} ${plural(x.ledger.ambiguous.length, 'угода гаманця потребує', 'угоди гаманця потребують', 'угод гаманця потребують')} вашого вибору: вона може належати кільком торговим циклам.`, href: '#/wallet', action: 'Розібрати' });
    for (const t of x.ledger.trades) {
      if (t.status === 'attention') out.push({ key: `attention:${t.key}:${t.attention.join('|')}`, tone: 'neg', text: `${t.tradeName}: ${t.attention[0] ?? 'потрібне ваше рішення'}`, href: `#/journal/${t.experimentId}`, action: 'Відкрити' });
      else if (t.status === 'completed') out.push({ key: `completed:${t.key}`, tone: 'pos', text: `${t.tradeName}: цикл завершено, усе куплене продано.`, href: `#/journal/${t.experimentId}`, action: 'Результат' });
    }
  }
  const left = x.extractorsLeft ?? [];
  const stopped = left.filter((t) => t <= 0).length;
  const ending = left.filter((t) => t > 0 && t <= ENDING_HOURS * 3_600_000);
  if (stopped) out.push({ key: `pi:stopped:${stopped}`, tone: 'neg', text: `${stopped} ${plural(stopped, 'екстрактор PI зупинився', 'екстрактори PI зупинились', 'екстракторів PI зупинились')}: колонія нічого не видобуває, доки ви не перезапустите програму в грі.`, href: '#/planetary', action: 'Колонії' });
  else if (ending.length) out.push({ key: `pi:ending:${ending.length}`, tone: 'amber', text: `${ending.length} ${plural(ending.length, 'екстрактор PI зупиниться', 'екстрактори PI зупиняться', 'екстракторів PI зупиняться')} протягом ${Math.max(1, Math.ceil(Math.min(...ending) / 3_600_000))} год.`, href: '#/planetary', action: 'Колонії' });
  for (const p of x.phantom ?? []) out.push({ key: `phantom:${p.name}:${p.qty}`, tone: 'amber', text: `Не знайдено в майні: ${fmtQty(p.qty)} × ${p.name} (потребує пояснення)`, href: '#/wallet', action: 'Пояснити' });
  if (x.syncedAt) out.push({ key: `sync:${x.syncedAt}`, tone: 'pos', text: `Фінансова синхронізація завершена (ESI: ${new Date(x.syncedAt).toISOString().slice(11, 16)} EVE)` });
  const rank = { neg: 0, amber: 1, info: 2, pos: 3 } as const;
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}

// ---------- UI

const ACTIVITY_ICON: Partial<Record<Activity, IconName>> = {
  trading: 'trading', liquidation: 'loot', personal: 'expense', pve: 'bounty', missions: 'bounty', exploration: 'exploration', ore: 'ore', ice: 'ore', gas: 'gas',
  manufacturing: 'manufacturing', planetary: 'planetary', reactions: 'reactions', plex: 'omega', insurance: 'assets',
};
const QUICK_ICON: Record<QuickId, IconName> = { item: 'search', trade: 'basket', signature: 'exploration', operation: 'plus', discover: 'discover', scanner: 'scanner', orders: 'orders' };
const portrait = (id: number) => `https://images.evetech.net/characters/${id}/portrait?size=64`;

export function Brief() {
  const { acc, data } = useActive();
  const now = useStore(clock);
  const notes = useStore(ledgerNotesStore);
  const built = useLedger(data);
  const minute = Math.floor(now / 60_000);
  const today = useMemo(() => {
    if (!built || !data?.journal) return null;
    const { from, to } = periodRange('today', now);
    return resultsOf(built.ledger, data.journal.value, notes, from, to);
  }, [built, data?.journal, notes, minute]);
  const month = useMemo(() => {
    if (!built || !data?.journal) return null;
    return resultsOf(built.ledger, data.journal.value, notes, now - 30 * DAY, now + 1);
  }, [built, data?.journal, notes, minute]);
  const income = today ? sumIsk(today.lines.map((l) => l.income)) : null;
  const expenses = today ? sumIsk(today.lines.map((l) => l.expenses)) : null;
  const connected = acc !== null;
  const omega = useOmega();
  const noticeList = useNoticeList(built?.ledger ?? null, built?.inventory ?? null, data?.journal?.fetchedAt ?? null);
  usePageExport({ file: 'command', build: () => commandReport({
    balance: data?.balance ?? null, journalAt: data?.journal?.fetchedAt ?? null, today, month, income, expenses,
    omega: omega.p, omegaUntil: omega.omegaUntil, plex: omega.plex, cloneState: acc?.cloneState ?? null, ledger: built?.ledger ?? null,
    notices: noticeList.map((n) => (typeof n.text === 'string' ? n.text : '')).filter(Boolean),
  }) });
  return (
    <>
      <header className="cc-head">
        <div>
          <h1>Командний центр</h1>
          <p className="dim">Стислий огляд вашої діяльності в Новому Едемі</p>
        </div>
        <Pilot />
      </header>
      {!connected ? (
        <section className="card hero">
          <p className="hero-empty">Персонажа не підключено. Гаманець, доходи й витрати з'являться після входу через EVE SSO, лише читання.</p>
          <a className="btn primary" href="#/pilot">Підключити персонажа</a>
        </section>
      ) : (
        <div className="kpis">
          <Metric icon="wallet" label="Гаманець" note={data?.balance ? `ESI, ${fmtAge(now - data.balance.fetchedAt)}` : 'немає дозволу або синхронізації'}><Isk v={data?.balance?.value ?? null} /></Metric>
          <Metric icon="income" tone="pos" label="Дохід сьогодні" note={today ? 'з 00:00 EVE (UTC)' : 'журнал не синхронізовано'}><Isk v={income} signed /></Metric>
          <Metric icon="expense" tone="neg" label="Витрати сьогодні" note={today ? 'з 00:00 EVE (UTC)' : 'журнал не синхронізовано'}><Isk v={expenses === null ? null : -expenses} signed /></Metric>
          <Metric icon="net" tone="accent" label="Чистий результат" note={today ? <>не прибуток: лут без собівартості <Conf c={today.confidence} /></> : '—'}><Isk v={today?.net ?? null} signed /></Metric>
        </div>
      )}
      <div className="cc-grid">
        <div className="cc-col">
          <OmegaCard />
          <Trades ledger={built?.ledger ?? null} connected={connected} />
        </div>
        <MonthActivity month={month} connected={connected} />
      </div>
      <div className="cc-grid bottom">
        <Notices ledger={built?.ledger ?? null} inventory={built?.inventory ?? null} syncedAt={data?.journal?.fetchedAt ?? null} />
        <Quick />
      </div>
    </>
  );
}

function resultsOf(l: Ledger, journal: readonly WalletEntry[], notes: LedgerNotes, from: number, to: number): PeriodResult {
  const oldest = journal.reduce<number | null>((m, e) => (m === null || e.date < m ? e.date : m), null);
  return resultsByActivity(l, journal, notes, from, to, oldest);
}

const CONF_TONE: Record<Confidence, 'ok' | 'warn' | 'bad'> = { confirmed: 'ok', estimated: 'warn', incomplete: 'bad' };
const Conf = ({ c }: { c: Confidence }) => <Badge tone={CONF_TONE[c]} title={CONFIDENCE_HINTS[c]}>{CONFIDENCE_LABELS[c]}</Badge>;
const STATUS_TONE: Partial<Record<TradeStatus, 'ok' | 'warn' | 'bad' | 'info'>> = { completed: 'ok', attention: 'bad', buyActive: 'info', sellActive: 'info', partSold: 'info', partAcquired: 'info', acquired: 'warn', readyToSell: 'warn' };

function Pilot() {
  const { acc } = useActive();
  const { omegaUntil } = useStore(cloneSettings);
  const now = useStore(clock);
  if (!acc) return <a className="pilot-chip" href="#/pilot"><span className="pilot-empty"><NavIcon name="pilot" /></span><span>Підключити персонажа</span></a>;
  const days = omegaUntil === null ? null : Math.ceil((omegaUntil - now) / DAY);
  return (
    <a className="pilot-chip" href="#/pilot" title="Профіль капсулера">
      <img src={portrait(acc.characterId)} alt="" width={40} height={40} loading="lazy" />
      <span>
        <span className="pilot-line"><strong>{acc.name}</strong>
          {acc.cloneState !== 'unknown' && <span className={`clone-tag ${acc.cloneState}`} title="Вказано вручну: ESI стан клона не повідомляє">{acc.cloneState === 'omega' ? 'Omega' : 'Alpha'}</span>}</span>
        <small className="dim">{omegaUntil === null ? 'дату кінця Omega не вказано' : `Кінець: ${fmtDate(omegaUntil)} (${days !== null && days > 0 ? `${days} ${plural(days, 'день', 'дні', 'днів')}` : 'минуло'}), вручну`}</small>
      </span>
    </a>
  );
}
const fmtDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function useOmega() {
  const { data } = useActive();
  const goal = useStore(omegaStore);
  const now = useStore(clock);
  const budget = useStore(budgetStore);
  const { omegaUntil } = useStore(cloneSettings);
  const plex = useStore(plexPriceStore);
  const series = useMemo(() => (data?.journal ? balanceSeries(data.journal.value) : []), [data?.journal]);
  const p = omegaProgress(goal, { plexPrice: plex?.ask ?? null, balance: data?.balance?.value ?? null, tradingBudget: budget.budget, plexInAssets: plexInAssets(data?.assets?.value ?? null), omegaUntil }, series, now);
  return { p, goal, plex, omegaUntil, now };
}

function OmegaCard() {
  const { acc } = useActive();
  const { p, goal, plex, now } = useOmega();
  const left = p.omegaLeft;
  const days = left === null ? null : Math.ceil(left / DAY);
  const share = p.share === null ? null : Math.min(1, p.share);
  return (
    <section className="card omega-card">
      <div className="omega-top">
        <svg className="omega-mark" viewBox="0 0 48 48" aria-hidden="true"><path d="M24 3 42 13.5v21L24 45 6 34.5v-21z" /><path d="M16 32h5v-3a7 7 0 1 1 6 0v3h5" /></svg>
        <div>
          <h2>Omega</h2>
          <p className="omega-left">{days === null ? <span className="dim">{acc ? 'дату кінця не вказано' : 'персонажа не підключено'}</span> : days <= 0 ? 'дата кінця минула' : <><strong>{days} {plural(days, 'день', 'дні', 'днів')}</strong> до завершення</>}</p>
        </div>
      </div>
      {share !== null ? (
        <div className="omega-progress">
          <div className="meter big" role="progressbar" aria-label="Зібрано на Omega" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}><span style={{ width: `${share * 100}%` }} /></div>
          <span className="num">{fmtPct(share * 100, 0)}</span>
        </div>
      ) : <p className="dim">{goal.plexNeeded === null ? 'Ціль не задана: вкажіть ціну пакета в PLEX на сторінці Omega.' : 'Прогрес з\'явиться, коли буде ціна PLEX: вона завантажується сама щохвилини, поки ввімкнено автооновлення.'}</p>}
      <div className="omega-foot">
        <div><span className="dim">Потрібно</span><strong>{p.remaining !== null ? <><Isk v={p.remaining} /> ISK</> : '—'}</strong></div>
        <div><span className="dim">Або</span><strong>{p.plexToBuy === null ? '—' : `${fmtQty(p.plexToBuy)} PLEX`}</strong></div>
        <a className="btn" href="#/omega">Деталі →</a>
      </div>
      {plex && <small className="dim">Ціна PLEX {fmtAge(now - plex.at)}{p.daysLeft !== null ? `; за нинішнім темпом ще близько ${Math.ceil(p.daysLeft)} дн., оцінка` : ''}.</small>}
    </section>
  );
}

function MonthActivity({ month, connected }: { month: PeriodResult | null; connected: boolean }) {
  const lines = month?.lines.filter((l) => l.income !== 0 || l.expenses !== 0) ?? [];
  return (
    <section className="card">
      <header className="card-head"><h2>Капітал за діяльністю <span className="dim">(30 днів)</span></h2></header>
      {!connected ? <p className="dim">Після входу тут буде видно, звідки прийшли гроші й на що пішли.</p>
        : !month ? <p className="dim">Журнал гаманця ще не синхронізовано.</p>
        : !lines.length ? <p className="dim">За 30 днів у гаманці немає доходів і витрат за видами діяльності.</p> : (
        <ul className="act-lines">
          {lines.map((l) => (
            <li key={l.activity} title={l.isProfit ? 'Реалізований прибуток' : REVENUE_ONLY.has(l.activity) ? 'Виручка мінус податки й комісії, не прибуток' : undefined}>
              <span className="act-icon"><NavIcon name={ACTIVITY_ICON[l.activity] ?? 'wallet'} /></span>
              <span>{ACTIVITY_LABELS[l.activity]}{l.isProfit && <small className="dim"> прибуток</small>}</span>
              <Isk v={l.net} signed />
            </li>
          ))}
        </ul>
      )}
      {month && month.capitalMoves.count > 0 && <small className="dim">Перекази й корпоративні виплати окремо: +<Isk v={month.capitalMoves.in} /> / −<Isk v={month.capitalMoves.out} />.</small>}
      <a className="link card-more" href="#/wallet">Докладніше →</a>
    </section>
  );
}

function Trades({ ledger, connected }: { ledger: Ledger | null; connected: boolean }) {
  const list = useMemo(() => {
    if (!ledger) return [];
    const open = ledger.trades.filter((t) => t.status !== 'cancelled');
    const rank = (s: string) => (s === 'attention' ? 0 : s === 'completed' ? 2 : 1);
    return [...open].sort((a, b) => rank(a.status) - rank(b.status)).slice(0, 3);
  }, [ledger]);
  const cycleOf = (key: string | null) => (key && ledger ? ledger.cycles.find((c) => c.key === key) ?? null : null);
  return (
    <section className="card">
      <header className="card-head"><h2><NavIcon name="basket" /> Торгові операції</h2><a className="link" href="#/journal">Усі операції →</a></header>
      {!list.length ? (
        <p className="dim">{connected ? 'Зареєстрованих угод немає.' : 'Угоди можна вести й без входу.'} Звичайні продажі й купівлі NEXORA враховує сама, як лут і загальні витрати.</p>
      ) : (
        <ul className="trade-rows">
          {list.map((t) => {
            const c = cycleOf(t.cycleKey);
            return (
              <li key={t.key}>
                <img src={`https://images.evetech.net/types/${t.typeId}/icon?size=32`} alt="" width={32} height={32} loading="lazy" />
                <span className="trade-name"><a href={`#/journal/${t.experimentId}`}>{t.experimentName}</a><small className="dim">{t.tradeName}</small></span>
                <Badge tone={STATUS_TONE[t.status] ?? 'dim'}>{TRADE_STATUS_LABELS[t.status]}</Badge>
                <span className="num" title="Продано з купленого">{fmtQty(t.soldQty)} / {fmtQty(t.boughtQty || t.plannedQty)}</span>
                {c ? <Isk v={c.realizedNet} signed /> : <span className="dim">—</span>}
                <span className={`num ${c?.roi ? (c.roi > 0 ? 'pos' : 'neg') : 'dim'}`}>{c?.roi === null || c?.roi === undefined ? '—' : fmtSigned(c.roi, (v) => fmtPct(v))}</span>
                {t.attention[0] && <small className="neg trade-why">{t.attention[0]}</small>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const NOTICE_ICON: Record<Notice['tone'], IconName> = { neg: 'warn', amber: 'warn', info: 'info', pos: 'ok' };

function useNoticeList(ledger: Ledger | null, inventory: readonly InventoryRow[] | null, syncedAt: number | null): Notice[] {
  const { acc, data } = useActive();
  const auth = useStore(authProblem);
  const now = useStore(clock);
  const { omegaUntil } = useStore(cloneSettings);
  return notices({
    auth, omegaLeft: omegaUntil === null ? null : omegaUntil - now, cloneState: acc?.cloneState ?? null, ledger,
    phantom: (inventory ?? []).filter((r) => r.status === 'phantom' && (r.unexplainedQty ?? 0) > 0).map((r) => ({ name: sde().name(r.typeId), qty: r.unexplainedQty! })),
    syncedAt: acc ? syncedAt : null,
    extractorsLeft: (data?.colonyDetails?.value ?? []).flatMap((c) => c.extractors.flatMap((e) => (e.expiry === null ? [] : [e.expiry - now]))),
  });
}

function Notices({ ledger, inventory, syncedAt }: { ledger: Ledger | null; inventory: readonly InventoryRow[] | null; syncedAt: number | null }) {
  const now = useStore(clock);
  const closed = useStore(dismissedStore);
  const all = useNoticeList(ledger, inventory, syncedAt);
  const list = all.filter((n) => !(n.key in closed));
  const shown = list.slice(0, 5);
  return (
    <section className="card">
      <header className="card-head"><h2><NavIcon name="bell" /> Оперативні сповіщення</h2>{all.length > list.length && <button type="button" className="link" onClick={() => dismissedStore.set({})}>Показати закриті ({all.length - list.length})</button>}</header>
      {!shown.length ? <p className="dim">Нічого не потребує уваги.</p> : (
        <ul className="notice-list">
          {shown.map((n) => (
            <li key={n.key} className={`tone-${n.tone}`}>
              <span className="n-icon"><NavIcon name={NOTICE_ICON[n.tone]} /></span>
              <span className="n-text">{n.href ? <a href={n.href}>{n.text}</a> : n.text}</span>
              <button type="button" className="link" aria-label="Закрити сповіщення" title="Закрити" onClick={() => dismiss(n.key, now)}>×</button>
            </li>
          ))}
        </ul>
      )}
      {list.length > shown.length && <small className="dim">Ще {list.length - shown.length}: див. угоди й гаманець.</small>}
    </section>
  );
}

function Quick() {
  const chosen = useStore(quickStore);
  const run = (id: QuickId) => {
    if (id === 'item') {
      const el = document.querySelector<HTMLInputElement>('.top-search input, input[type="search"]');
      if (el) el.focus(); else go('item');
      return;
    }
    const to: Record<Exclude<QuickId, 'item'>, string> = { trade: 'journal', signature: 'exploration', operation: 'operations', discover: 'discover', scanner: 'scanner', orders: 'orders' };
    location.hash = `#/${to[id]}`;
  };
  return (
    <section className="card">
      <header className="card-head"><h2><NavIcon name="bolt" /> Швидкі дії</h2></header>
      <div className="quick-tiles">
        {chosen.map((id) => <button key={id} type="button" className="quick-tile" onClick={() => run(id)}><NavIcon name={QUICK_ICON[id]} /><span>{QUICK.find(([k]) => k === id)![1]}</span></button>)}
      </div>
      <details className="dash-config">
        <summary>Налаштувати швидкі дії</summary>
        <div className="chips" role="group" aria-label="Швидкі дії">
          {QUICK.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={chosen.includes(id)} onClick={() => quickStore.set((q) => (q.includes(id) ? q.filter((x) => x !== id) : [...q, id]))}>{label}</button>
          ))}
        </div>
      </details>
    </section>
  );
}
