// The top of the Command Center: money today, Omega, activity, trades, notifications and quick actions.
// Every figure comes from the existing engines (core/ledger, core/omega); nothing here calculates money.

import { useMemo, type ReactNode } from 'react';
import { ACTIVITY_LABELS, CONFIDENCE_HINTS, CONFIDENCE_LABELS, TRADE_STATUS_LABELS, REVENUE_ONLY, resultsByActivity, type Confidence, type Ledger, type TradeStatus, type LedgerNotes, type PeriodResult } from '../../core/ledger';
import type { WalletEntry } from '../../core/capsuleer';
import { omegaProgress, plexInAssets } from '../../core/omega';
import { balanceSeries, periodRange } from '../../core/wallet';
import { fmtAge, fmtDateTime, fmtPct, fmtQty, plural } from '../../core/format';
import { budgetStore, clock, go, ledgerNotesStore } from '../../state/app';
import { accountsStore, activeStore, authProblem, characterStore, omegaStore, plexPriceStore } from '../../state/capsuleer';
import { cloneSettings } from '../../state/pilot';
import { useLedger } from '../../state/ledger';
import { localStore, useStore } from '../../state/store';
import { sumIsk } from '../../core/finance';
import { Badge, Isk } from '../components';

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
  const rank = { neg: 0, amber: 1, info: 2, pos: 3 } as const;
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}

// ---------- UI

export function Brief() {
  const { acc, data } = useActive();
  const now = useStore(clock);
  const notes = useStore(ledgerNotesStore);
  const built = useLedger(data);
  const today = useMemo(() => {
    if (!built || !data?.journal) return null;
    const { from, to } = periodRange('today', now);
    return resultsOf(built.ledger, data.journal.value, notes, from, to);
  }, [built, data?.journal, notes, Math.floor(now / 60_000)]);
  const week = useMemo(() => {
    if (!built || !data?.journal) return null;
    return resultsOf(built.ledger, data.journal.value, notes, now - 7 * DAY, now + 1);
  }, [built, data?.journal, notes, Math.floor(now / 60_000)]);
  return (
    <>
      <Notices ledger={built?.ledger ?? null} />
      <div className="brief">
        <Money acc={acc !== null} balance={data?.balance ?? null} today={today} now={now} />
        <OmegaCard />
      </div>
      <div className="brief">
        <WeekActivity week={week} connected={acc !== null} />
        <Trades ledger={built?.ledger ?? null} connected={acc !== null} />
      </div>
      <Quick />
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

function Money({ acc, balance, today, now }: { acc: boolean; balance: { value: number; fetchedAt: number } | null; today: PeriodResult | null; now: number }) {
  if (!acc) return (
    <section className="card hero">
      <h2>Гроші</h2>
      <p className="hero-empty">Персонажа не підключено. Гаманець, доходи й витрати з'являться після входу через EVE SSO, лише читання.</p>
      <a className="btn primary" href="#/pilot">Підключити персонажа</a>
    </section>
  );
  const income = today ? sumIsk(today.lines.map((l) => l.income)) : null;
  const expenses = today ? sumIsk(today.lines.map((l) => l.expenses)) : null;
  return (
    <section className="card hero">
      <header className="card-head"><h2>Гроші</h2><a className="link" href="#/wallet">Гаманець</a></header>
      <div className="hero-balance">
        <span className="label">Баланс</span>
        <Isk v={balance?.value ?? null} className="big" />
        <small className="dim">{balance ? `ESI, ${fmtAge(now - balance.fetchedAt)}` : 'немає дозволу на гаманець або синхронізації'}</small>
      </div>
      {today ? (
        <dl className="hero-today">
          <div><dt>Дохід сьогодні</dt><dd><Isk v={income} /></dd></div>
          <div><dt>Витрати сьогодні</dt><dd><Isk v={expenses} /></dd></div>
          <div><dt>Різниця</dt><dd><Isk v={today.net} signed /> <Conf c={today.confidence} /></dd></div>
        </dl>
      ) : <p className="dim">Доходи й витрати за сьогодні з'являться після синхронізації журналу гаманця.</p>}
      {today && <small className="dim">Сьогодні рахується від 00:00 за часом EVE (UTC). Різниця не є прибутком: продаж луту рахується без собівартості.{today.capitalMoves.count > 0 && <> Перекази окремо: +<Isk v={today.capitalMoves.in} /> / −<Isk v={today.capitalMoves.out} />.</>}{today.partial ? ' Журнал ESI неповний за цей період.' : ''}</small>}
    </section>
  );
}

function OmegaCard() {
  const { acc, data } = useActive();
  const goal = useStore(omegaStore);
  const now = useStore(clock);
  const budget = useStore(budgetStore);
  const { omegaUntil } = useStore(cloneSettings);
  const plex = useStore(plexPriceStore);
  const series = useMemo(() => (data?.journal ? balanceSeries(data.journal.value) : []), [data?.journal]);
  const p = omegaProgress(goal, { plexPrice: plex?.ask ?? null, balance: data?.balance?.value ?? null, tradingBudget: budget.budget, plexInAssets: plexInAssets(data?.assets?.value ?? null), omegaUntil }, series, now);
  const state = acc?.cloneState;
  const left = p.omegaLeft;
  return (
    <section className="card omega-card">
      <header className="card-head"><h2>Omega</h2><a className="link" href="#/omega">Деталі</a></header>
      <dl className="omega-lines">
        <div><dt>Клон</dt><dd>{!acc ? '—' : state === 'omega' ? 'Omega' : state === 'alpha' ? 'Alpha' : 'не вказано'}{acc && <small className="dim"> вказано вручну</small>}</dd></div>
        <div><dt>Залишилось</dt><dd>{left === null ? <span className="dim">дату кінця не вказано</span> : left <= 0 ? 'минуло' : `${Math.ceil(left / DAY)} ${plural(Math.ceil(left / DAY), 'день', 'дні', 'днів')}`}{omegaUntil !== null && <small className="dim"> до {fmtDateTime(omegaUntil)}, вручну</small>}</dd></div>
        <div><dt>PLEX докупити</dt><dd>{p.plexToBuy === null ? <span className="dim">ціль не задана</span> : fmtQty(p.plexToBuy)}</dd></div>
        <div><dt>ISK ще потрібно</dt><dd>{p.remaining !== null ? <Isk v={p.remaining} /> : <span className="dim">{plex === null ? 'немає ціни PLEX' : 'ціль не задана'}</span>}{plex && <small className="dim"> ціна PLEX {fmtAge(now - plex.at)}</small>}</dd></div>
      </dl>
      {p.share !== null && <div className="meter" role="progressbar" aria-label="Зібрано на Omega" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(1, p.share) * 100)}><span style={{ width: `${Math.min(1, p.share) * 100}%` }} /></div>}
      {p.share !== null && <small className="dim">Зібрано {fmtPct(Math.min(1, p.share) * 100, 0)}{p.daysLeft !== null ? `, за нинішнім темпом ще близько ${Math.ceil(p.daysLeft)} дн., оцінка` : ''}</small>}
    </section>
  );
}

function WeekActivity({ week, connected }: { week: PeriodResult | null; connected: boolean }) {
  const lines = week?.lines.filter((l) => l.income !== 0 || l.expenses !== 0) ?? [];
  return (
    <section className="card">
      <header className="card-head"><h2>Діяльність за 7 днів</h2><a className="link" href="#/wallet">Детально</a></header>
      {!connected ? <p className="dim">Після входу тут буде видно, звідки прийшли гроші й на що пішли.</p>
        : !week ? <p className="dim">Журнал гаманця ще не синхронізовано.</p>
        : !lines.length ? <p className="dim">За 7 днів у гаманці немає доходів і витрат за видами діяльності.</p> : (
        <ul className="act-lines">
          {lines.map((l) => (
            <li key={l.activity}>
              <span>{ACTIVITY_LABELS[l.activity]}</span>
              <Isk v={l.net} signed />
              <small className="dim">{l.isProfit ? 'реалізований прибуток' : REVENUE_ONLY.has(l.activity) ? 'виручка мінус податки й комісії, не прибуток' : l.income === 0 ? 'витрати' : 'дохід'}</small>
            </li>
          ))}
        </ul>
      )}
      {week && (week.capitalMoves.count > 0) && <small className="dim">Перекази й корпоративні виплати окремо: +<Isk v={week.capitalMoves.in} /> / −<Isk v={week.capitalMoves.out} />.</small>}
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
      <header className="card-head"><h2>Торгові цикли</h2><a className="link" href="#/journal">Усі угоди</a></header>
      {!list.length ? (
        <div className="dim"><p>{connected ? 'Зареєстрованих угод немає.' : 'Угоди можна вести й без входу.'} Звичайні продажі й купівлі NEXORA враховує сама, як лут і загальні витрати.</p></div>
      ) : (
        <ul className="trade-lines">
          {list.map((t) => {
            const c = cycleOf(t.cycleKey);
            const share = t.plannedQty > 0 ? Math.min(1, t.soldQty / t.plannedQty) : null;
            return (
              <li key={t.key}>
                <a href={`#/journal/${t.experimentId}`}>{t.tradeName}</a>
                <Badge tone={STATUS_TONE[t.status] ?? 'dim'}>{TRADE_STATUS_LABELS[t.status]}</Badge>
                <small className="dim">куплено {fmtQty(t.boughtQty)}{t.plannedQty ? ` з ${fmtQty(t.plannedQty)}` : ''}, продано {fmtQty(t.soldQty)}</small>
                {c ? <span><Isk v={c.realizedNet} signed /> {c.roi !== null && <small className="dim">ROI {fmtPct(c.roi)}</small>}</span> : <span className="dim">ще без продажів</span>}
                {share !== null && <div className="meter thin"><span style={{ width: `${share * 100}%` }} /></div>}
                {t.attention[0] && <small className="neg">{t.attention[0]}</small>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Notices({ ledger }: { ledger: Ledger | null }) {
  const { acc } = useActive();
  const auth = useStore(authProblem);
  const now = useStore(clock);
  const { omegaUntil } = useStore(cloneSettings);
  const closed = useStore(dismissedStore);
  const list = notices({
    auth, omegaLeft: omegaUntil === null ? null : omegaUntil - now, cloneState: acc?.cloneState ?? null, ledger,
  }).filter((n) => !(n.key in closed));
  if (!list.length) return null;
  const shown = list.slice(0, 4);
  return (
    <section className="notices" aria-label="Сповіщення">
      {shown.map((n) => (
        <div key={n.key} className={`notice tone-${n.tone}`}>
          <span>{n.text}</span>
          {n.href && <a className="link" href={n.href}>{n.action ?? 'Відкрити'}</a>}
          <button type="button" className="link" aria-label="Закрити сповіщення" onClick={() => dismiss(n.key, now)}>×</button>
        </div>
      ))}
      {list.length > shown.length && <small className="dim">Ще {list.length - shown.length}: див. сторінку угод і гаманця.</small>}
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
    <section className="quick-wrap">
      <div className="quick">
        {chosen.map((id) => <button key={id} type="button" className="btn" onClick={() => run(id)}>{QUICK.find(([k]) => k === id)![1]}</button>)}
      </div>
      <details className="facility dash-config">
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
