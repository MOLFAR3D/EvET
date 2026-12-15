import { useEffect, useMemo, type ReactNode } from 'react';
import { sumIsk } from '../../core/finance';
import { GASES, ORES, priceIds } from '../../core/mining';
import { OPERATION_LABELS, operationResult, summarizeOperations } from '../../core/operations';
import { summarizePortfolio, viewOrder } from '../../core/portfolio';
import { basketTotals } from '../../core/basket';
import { DEFAULT_SETTINGS } from '../../core/settings';
import { fmtAge, fmtDateTime, fmtPct, fmtQty, plural } from '../../core/format';
import { summarizeJournal } from '../../core/journal';
import {
  apiStatus, basketStore, checkApi, clock, discovery, discoveryRunning, go, journalStore, marketStore, operationStore, queueStore, recentStore, sde, tradeSettingsStore, budgetStore, showCached, snapshotInfo, startDiscovery, useAnalyses, useOpportunities,
} from '../../state/app';
import { accountsStore, activeStore, characterStore, omegaStore } from '../../state/capsuleer';
import { localStore, useStore } from '../../state/store';
import { resourceRows } from './Mining';
import { Empty, FreshBadge, Isk, ItemLink, Panel, RiskBadge, ScoreBar, Stat, RoiTerm } from '../components';
import { ActionButtons } from '../ResultsTable';

const SECTIONS = [
  ['pilot', 'Пілот'], ['orders', 'Мої ордери'], ['omega', 'Ціль Omega'], ['capital', 'Капітал і план'], ['best', 'Ринкові можливості'],
  ['mining', 'Руда й газ'], ['industry', 'Промисловість'], ['operations', 'Журнал операцій'], ['recent', 'Нещодавні предмети'], ['data', 'Дані'],
] as const;
type SectionId = (typeof SECTIONS)[number][0];
const IDS = SECTIONS.map(([id]) => id) as readonly string[];
/** Sections the player switched off. Anything unknown in storage is dropped. */
const hiddenStore = localStore<SectionId[]>('nexora.dashboard', (v) => (Array.isArray(v) ? v.filter((x): x is SectionId => IDS.includes(x as string)) : []));
const toggleSection = (id: SectionId) => hiddenStore.set((h) => (h.includes(id) ? h.filter((x) => x !== id) : [...h, id]));

/** Time of the last snapshot saved for Neural Link, read from its settings and checked. */
function lastSnapshot(): number | null {
  try {
    const v = JSON.parse(localStorage.getItem('nexora.neural') ?? 'null') as { lastExport?: unknown } | null;
    return typeof v?.lastExport === 'number' && Number.isFinite(v.lastExport) ? v.lastExport : null;
  } catch {
    return null;
  }
}

export function Overview() {
  const hidden = useStore(hiddenStore);
  const on = (id: SectionId) => !hidden.includes(id);
  return (
    <>
      <h1>Командний центр</h1>
      <QuickActions />
      <details className="facility dash-config">
        <summary>Розділи центру: показано {SECTIONS.length - hidden.length} з {SECTIONS.length}</summary>
        <div className="chips" role="group" aria-label="Розділи командного центру">
          {SECTIONS.map(([id, label]) => <button key={id} type="button" aria-pressed={on(id)} onClick={() => toggleSection(id)}>{label}</button>)}
        </div>
      </details>
      <Personal on={on} />
      <Market on={on} />
      <Activity on={on} />
    </>
  );
}

function QuickActions() {
  const d = useStore(discovery);
  const running = discoveryRunning(d);
  return (
    <div className="quick">
      <button type="button" className="btn primary" disabled={running} onClick={() => { go('discover'); void startDiscovery(); }}>{running ? 'Пошук триває' : 'Знайти можливості'}</button>
      <a className="btn" href="#/scanner">Сканувати ринок</a>
      <a className="btn" href="#/basket">Відкрити торговий кошик</a>
      <a className="btn" href="#/orders">Генерувати ордери</a>
    </div>
  );
}

function useCharacter() {
  const accounts = useStore(accountsStore);
  const active = useStore(activeStore);
  const all = useStore(characterStore);
  const acc = accounts.find((a) => a.characterId === active) ?? null;
  return { acc, data: acc ? all[acc.characterId] ?? null : null };
}

function Personal({ on }: { on: (id: SectionId) => boolean }) {
  const { acc, data } = useCharacter();
  const now = useStore(clock);
  const s = useStore(tradeSettingsStore);
  const goal = useStore(omegaStore);
  const views = useMemo(() => (data?.orders ? data.orders.value.map((o) => viewOrder(o, now, null, s.fees, null)) : null), [data?.orders, now, s.fees]);
  const port = views ? summarizePortfolio(views) : null;
  const expiring = views?.filter((v) => v.flags.includes('expiring')).length ?? 0;
  const panels: ReactNode[] = [];
  if (on('pilot')) panels.push(
    <Panel key="pilot" title="Пілот" side={<a className="link" href="#/pilot">Профіль</a>}>
      {!acc ? <Empty><p>Персонажа не підключено.</p><p><a href="#/pilot">Увійти через EVE SSO</a>, лише читання.</p></Empty> : (
        <dl className="stats">
          <Stat label="Персонаж" note={data?.info ? `синхр. ${fmtAge(now - data.info.fetchedAt)} тому` : 'ще не синхронізовано'}>{acc.name}</Stat>
          <Stat label="Гаманець" note={data?.balance ? `ESI, ${fmtAge(now - data.balance.fetchedAt)} тому` : 'немає дозволу або синхронізації'}><Isk v={data?.balance?.value ?? null} /></Stat>
          <Stat label="Гаманець + ордери" note="ескроу й ордери продажу за ціною ордера; майно на сторінці «Майно»"><Isk v={data?.balance && port ? sumIsk([data.balance.value, port.exposure]) : null} /></Stat>
          <Stat label="Очок навичок" note={acc.cloneState === 'unknown' ? 'стан клона не вказано' : `клон: ${acc.cloneState}, вказано вручну`}>{data?.skills ? fmtQty(data.skills.value.totalSp) : '—'}</Stat>
        </dl>
      )}
    </Panel>,
  );
  if (on('orders')) panels.push(
    <Panel key="orders" title="Мої ордери" side={<a className="link" href="#/portfolio">Порівняти з ринком</a>}>
      {!port ? <Empty>Ордери з'являться після синхронізації з дозволом на ринок.</Empty> : (
        <dl className="stats">
          <Stat label="Купівля / продаж">{port.buyOrders} / {port.sellOrders}</Stat>
          <Stat label="Капітал в ордерах"><Isk v={port.exposure} /></Stat>
          <Stat label="Закінчуються за 48 год" tone={expiring ? 'neg' : undefined}>{expiring}</Stat>
        </dl>
      )}
    </Panel>,
  );
  if (on('omega')) panels.push(
    <Panel key="omega" title="Ціль Omega" side={<a className="link" href="#/omega">Відкрити</a>}>
      {goal.plexNeeded === null ? <Empty>Ціль не задано. Скільки PLEX коштує пакет, видно в магазині NES у грі.</Empty> : (
        <dl className="stats">
          <Stat label="Потрібно PLEX" note={`уже є ${fmtQty(goal.plexOwned)}`}>{fmtQty(Math.max(0, goal.plexNeeded - goal.plexOwned))}</Stat>
          <Stat label="Відкладено" note={goal.useWallet ? 'разом з гаманцем' : 'без гаманця'}><Isk v={sumIsk([goal.saved, goal.useWallet ? data?.balance?.value ?? null : null])} /></Stat>
          <Stat label="Прогрес" note="ціну PLEX оновлює сторінка Omega">на сторінці Omega</Stat>
        </dl>
      )}
    </Panel>,
  );
  return panels.length ? <div className="split dash">{panels}</div> : null;
}

function Activity({ on }: { on: (id: SectionId) => boolean }) {
  const { data } = useCharacter();
  const now = useStore(clock);
  const ops = useStore(operationStore);
  const market = useStore(marketStore);
  const ids = useMemo(() => [...priceIds(ORES), ...priceIds(GASES)], []);
  // Only what is already cached on this device: the center never starts market requests by itself.
  useEffect(() => { if (on('mining')) void showCached(ids); }, [on('mining')]);
  const ores = useMemo(() => (on('mining') ? resourceRows(ORES, market, now).filter((r) => r.best !== null).slice(0, 3) : []), [market, now, on('mining')]);
  const gases = useMemo(() => (on('mining') ? resourceRows(GASES, market, now).filter((r) => r.best !== null).slice(0, 3) : []), [market, now, on('mining')]);
  const jobs = data?.jobs?.value ?? null;
  const running = jobs?.filter((j) => j.status === 'active' && j.end > now) ?? [];
  const ready = jobs?.filter((j) => j.status === 'ready' || (j.status === 'active' && j.end <= now)) ?? [];
  const next = running.reduce<number | null>((m, j) => (m === null || j.end < m ? j.end : m), null);
  const sum = useMemo(() => summarizeOperations(ops), [ops]);
  const last = [...ops].sort((a, b) => b.start - a.start).slice(0, 4);
  const panels: ReactNode[] = [];
  if (on('mining')) panels.push(
    <Panel key="mining" title="Руда й газ" side={<span><a className="link" href="#/ore">Руда</a> · <a className="link" href="#/gas/prices">Газ</a></span>}>
      {ores.length + gases.length === 0 ? <Empty>Збережених цін немає. Оновіть ціни на сторінці руди чи газу.</Empty> : (
        <ul className="recent">{[...ores, ...gases].map((r) => (
          <li key={r.r.id}><ItemLink id={r.r.id} name={r.r.name} /><span className="num">{fmtQty(Math.round(r.best!))} ISK/м³</span><small className="dim">{(r.bestForm === 'compressed' ? r.compressed : r.raw)?.freshness === 'stale' ? 'застарілі' : 'потенційно'}</small></li>
        ))}</ul>
      )}
    </Panel>,
  );
  if (on('industry')) panels.push(
    <Panel key="industry" title="Промисловість" side={<a className="link" href="#/industry-scan">Можливості виробництва</a>}>
      {!jobs ? <Empty><p>Роботи персонажа видно з дозволом «Виробництво».</p><p>Розрахунки працюють і без входу: <span><a href="#/manufacturing">виробництво</a>, <a href="#/refining">переробка</a>, <a href="#/planetary">PI</a></span>.</p></Empty> : (
        <dl className="stats">
          <Stat label="Триває робіт">{running.length}</Stat>
          <Stat label="Готово до видачі" tone={ready.length ? 'pos' : undefined}>{ready.length}</Stat>
          <Stat label="Найближче завершення" note={next ? fmtDateTime(next) : undefined}>{next ? fmtAge(next - now) : '—'}</Stat>
          <Stat label="Синхронізовано">{data?.jobs ? `${fmtAge(now - data.jobs.fetchedAt)} тому` : '—'}</Stat>
        </dl>
      )}
    </Panel>,
  );
  if (on('operations')) panels.push(
    <Panel key="operations" title="Журнал операцій" side={<a className="link" href="#/operations">Усі записи</a>}>
      {!last.length ? <Empty>Записів ще немає.</Empty> : (
        <>
          <dl className="stats"><Stat label="Чистий результат" note="завершені операції, фактичні суми"><Isk v={sum.total.net} signed /></Stat><Stat label="За годину"><Isk v={sum.total.netPerHour} signed /></Stat></dl>
          <ul className="recent">{last.map((o) => <li key={o.id}><span>{OPERATION_LABELS[o.kind]}{o.output ? `: ${o.output}` : ''}</span><Isk v={operationResult(o).net} signed /><small className="dim">{fmtDateTime(o.start)}</small></li>)}</ul>
        </>
      )}
    </Panel>,
  );
  return panels.length ? <div className="split dash">{panels}</div> : null;
}

function Market({ on }: { on: (id: SectionId) => boolean }) {
  const s = useStore(tradeSettingsStore);
  const basket = useStore(basketStore);
  const queue = useStore(queueStore);
  const journal = useStore(journalStore);
  const d = useStore(discovery);
  const info = useStore(snapshotInfo);
  const api = useStore(apiStatus);
  const now = useStore(clock);
  const recentIds = useStore(recentStore);
  const best = useOpportunities().filter((a) => a.rec.qty > 0).slice(0, 8);
  const recentShown = useMemo(() => recentIds.slice(0, 8), [recentIds]);
  const recent = useAnalyses(recentShown);
  const t = basketTotals(basket, s);
  const j = useMemo(() => summarizeJournal(journal), [journal]);
  const openOrders = queue.filter((o) => o.status === 'planned' || o.status === 'placed' || o.status === 'partial').length;
  const running = discoveryRunning(d);
  const { acc, data: cdata } = useCharacter();
  const snap = lastSnapshot();
  const b = useStore(budgetStore);
  const note = (k: 'totalCapital' | 'budget') => (s[k] === DEFAULT_SETTINGS[k] ? 'типове, введіть своє' : 'введено вручну');
  return (
    <>
      {on('capital') && <div className="split">
        <Panel title="Капітал" side={<a className="link" href="#/settings">Змінити</a>}>
          <dl className="stats">
            <Stat label="Загальний капітал" note={note('totalCapital')}><Isk v={s.totalCapital} /></Stat>
            <Stat label="Торговий бюджет" note={b.source === 'user' ? note('budget') : b.source === 'wallet' ? 'з гаманця персонажа' : 'гаманець невідомий, взято введене'}><Isk v={s.budget} /></Stat>
            <Stat label="Заплановано" note={fmtPct(s.budget ? (t.requiredCapital / s.budget) * 100 : 0, 0) + ' бюджету'}><Isk v={t.requiredCapital} /></Stat>
            <Stat label="Залишок бюджету" tone={t.remaining < 0 ? 'neg' : undefined}><Isk v={t.remaining} /></Stat>
          </dl>
          <p className="dim">{b.source === 'wallet' ? b.note : 'Загальний капітал ви вводите самі. Бюджет може рахуватися від гаманця персонажа: див. налаштування.'}</p>
        </Panel>
        <Panel title="План і результат">
          <dl className="stats">
            <Stat label="Предметів у кошику" note={<a href="#/basket">кошик</a>}>{basket.length}</Stat>
            <Stat label="Відкритих ордерів у черзі" note={<a href="#/orders">генератор</a>}>{openOrders}</Stat>
            <Stat label="Потенційний прибуток" note={`ROI портфеля ${fmtPct(t.roi)}`}><Isk v={t.netProfit} signed /></Stat>
            <Stat label="Реалізований прибуток" note={j.roi === null ? 'угод ще немає' : `ROI ${fmtPct(j.roi)}, з журналу`}><Isk v={j.realized} signed /></Stat>
          </dl>
        </Panel>
      </div>}
      {on('best') && <Panel title="Найкращі можливості" side={<a className="link" href="#/discover">Усі</a>}>
        {best.length ? (
          <div className="table-scroll">
            <table className="grid">
              <thead><tr><th>Предмет</th><th>Оцінка</th><th><RoiTerm /></th><th>Прибуток</th><th>Капітал</th><th>Ризик</th><th>Дані</th><th /></tr></thead>
              <tbody>{best.map((a) => (
                <tr key={a.typeId}>
                  <td><ItemLink id={a.typeId} name={sde().name(a.typeId)} /></td><td><ScoreBar v={a.score.total} /></td><td className="pos">{fmtPct(a.rec.trade!.netRoi)}</td>
                  <td><Isk v={a.rec.trade!.netProfit} signed /></td><td><Isk v={a.rec.trade!.requiredCapital} /></td><td><RiskBadge v={a.risk} /></td><td><FreshBadge a={a} now={now} /></td><td><ActionButtons a={a} /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <Empty>{running ? 'Пошук триває, результати з\'являться тут.' : 'Результатів ще немає. Запустіть пошук можливостей.'}</Empty>}
      </Panel>}
      <div className="split">
        {on('recent') && <Panel title="Нещодавно проаналізовані">
          {recent.size ? <ul className="recent">{[...recent.values()].map((a) => <li key={a.typeId}><ItemLink id={a.typeId} name={sde().name(a.typeId)} /><span className={(a.rec.trade?.netRoi ?? 0) > 0 ? 'pos num' : 'neg num'}>{fmtPct(a.rec.trade?.netRoi)}</span><ScoreBar v={a.score.total} /></li>)}</ul> : <Empty>Тут з'являться предмети зі сканера та детального аналізу.</Empty>}
        </Panel>}
        {on('data') && <Panel title="Дані" side={<button type="button" className="link" onClick={() => void checkApi()}>Перевірити ESI</button>}>
          <dl className="lines">
            <div><dt>ESI</dt><dd className={api.state === 'online' ? 'pos' : api.state === 'offline' ? 'neg' : ''}>{api.text}</dd></div>
            <div><dt>Знімок ринку</dt><dd>{info ? `${fmtQty(info.orders)} ордерів, ${fmtAge(now - info.lastModified)}` : 'ще не завантажено'}</dd></div>
            {info && <div><dt>Створено ESI</dt><dd>{fmtDateTime(info.lastModified)}</dd></div>}
            <div><dt>Журнал</dt><dd>{j.counts.active} {plural(j.counts.active, 'активна угода', 'активні угоди', 'активних угод')}, {j.counts.completed} завершено</dd></div>
            <div><dt>Довідник предметів</dt><dd>{fmtQty(sde().types.size)} предметів, {fmtDateTime(Date.parse(sde().builtAt))}</dd></div>
            <div><dt>Персонаж</dt><dd>{acc ? (cdata?.info ? `${acc.name}, синхронізовано ${fmtAge(now - cdata.info.fetchedAt)} тому` : `${acc.name}, ще не синхронізовано`) : 'не підключено'}</dd></div>
            <div><dt>Neural Link</dt><dd>{snap ? `знімок збережено ${fmtAge(now - snap)} тому` : 'знімок не зберігався'}. Чи працює сервер, браузер не бачить: він на вашому комп'ютері.</dd></div>
            <div><dt>Мережа</dt><dd className={navigator.onLine ? undefined : 'neg'}>{navigator.onLine ? 'є' : 'немає: показано збережені дані з їхнім віком'}</dd></div>
          </dl>
        </Panel>}
      </div>
    </>
  );
}
