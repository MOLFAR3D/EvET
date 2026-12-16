import { useEffect, useMemo, useState } from 'react';
import { DEPTH_PERCENT, type Analysis } from '../../core/analyze';
import { computeTrade, type Mode } from '../../core/finance';
import { fmtDateTime, fmtPct, fmtPrice, fmtQty, fmtShort, fmtSigned } from '../../core/format';
import { executionPrice } from '../../core/orderIndex';
import { daysInPeriod, PERIODS } from '../../core/stats';
import type { Level } from '../../core/types';
import { clock, currentHub, go, loadItem, marketStore, rememberItem, sde, settingsStore, useAnalyses } from '../../state/app';
import { useStore } from '../../state/store';
import { DepthChart, HistoryChart } from '../charts';
import { cx, Empty, ExpertOnly, ModeSwitch, FlagList, FreshBadge, Isk, ItemIcon, ItemSearch, LiquidityBadge, Panel, RiskBadge, ScoreBar, Segmented, Stat, RoiTerm, PageHeader } from '../components';
import { ActionButtons } from '../ResultsTable';
import { usePageExport } from '../AiExport';

const LEVEL_NOTES = { high: 'висока', medium: 'середня', low: 'низька', none: 'невідома' };

/** Three different questions that one word "liquidity" would mix up. */import { legacySpec, marketSource } from '../ExportDialog';

function LiquidityPanel({ a }: { a: Analysis }) {
  const { entry, exit, rec } = a;
  const b = a.book.book;
  const days = (l: Analysis['entry']) => (l.touched ? `${l.touched.days} з ${l.touched.of} торгових днів` : 'замало днів');
  const part = (v: number, total: number) => (total > 0 ? `${fmtQty(v)} од. (${fmtPct((v / total) * 100, 0)})` : '—');
  const row = (label: string, buy: React.ReactNode, sell: React.ReactNode, basis: string) => <tr><th>{label}</th><td>{buy}</td><td>{sell}</td><td className="dim">{basis}</td></tr>;
  return (
    <Panel title="Ліквідність" side={<span className="dim">ринок загалом {LEVEL_NOTES[a.liquidity]}: {fmtQty(a.stats[30]?.avgDailyTrades)} угод на день у регіоні</span>}>
      <div className="table-scroll">
        <table className="grid">
          <thead><tr><th /><th>Вхід (купівля)</th><th>Вихід (продаж)</th><th>Звідки</th></tr></thead>
          <tbody>
            {row('Рівень', <LiquidityBadge v={entry.level} />, <LiquidityBadge v={exit.level} />, 'висновок із рядків нижче')}
            {row('Ціна досягала поточної', days(entry), days(exit), 'спостереження, історія регіону')}
            {row('Обсяг цього боку на день', `≈ ${fmtQty(entry.dailyUnits)} од.`, `≈ ${fmtQty(exit.dailyUnits)} од.`, 'непряма оцінка за середньою ціною')}
            {row('Черга перед ордером', `${fmtQty(rec.buyAhead)} од.`, `${fmtQty(rec.sellAhead)} од.`, 'ордери станції зараз')}
            {row(`Значуща глибина, ${DEPTH_PERCENT}%`, part(a.buyDepth.volume, b.buyVolume), part(a.sellDepth.volume, b.sellVolume), 'частка від усього обсягу ордерів')}
            {row('Усього в ордерах', `${fmtQty(b.buyVolume)} од.`, `${fmtQty(b.sellVolume)} од.`, 'включно з далекими цінами')}
          </tbody>
        </table>
      </div>
      <p className="dim">ESI не показує, які саме ордери виконалися і з якою ймовірністю виконається ваш. Великий загальний обсяг часто стоїть за цінами, до яких ринок не дійде, тому рахунок спирається на значущу глибину.</p>
    </Panel>
  );
}

function Book({ title, levels, tone }: { title: string; levels: Level[]; tone: 'buy' | 'sell' }) {
  const top = levels.slice(0, 15);
  const max = Math.max(1, ...top.map((l) => l[1]));
  return (
    <table className={cx('grid book', tone)}>
      <caption>{title}</caption>
      <thead><tr><th>Ціна</th><th>Кількість</th><th>Ордерів</th></tr></thead>
      <tbody>
        {top.length === 0 && <tr><td colSpan={3} className="dim">Немає</td></tr>}
        {top.map(([p, v, n]) => (
          <tr key={p} style={{ '--fill': `${(v / max) * 100}%` } as React.CSSProperties}><td>{fmtPrice(p)}</td><td>{fmtQty(v)}</td><td>{n}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

const MODES: [Mode, Mode, string][] = [
  ['passive', 'passive', 'Ордер купівлі → ордер продажу'],
  ['passive', 'immediate', 'Ордер купівлі → миттєвий продаж'],
  ['immediate', 'passive', 'Миттєва купівля → ордер продажу'],
  ['immediate', 'immediate', 'Миттєва купівля → миттєвий продаж'],
];

function Scenarios({ a }: { a: Analysis }) {
  const s = useStore(settingsStore);
  const qty = a.rec.tradeQty;
  const rows = useMemo(() => {
    if (!qty || a.rec.buyPrice === null || a.rec.sellPrice === null) return [];
    const now = { buy: executionPrice(a.book.book.sells, qty), sell: executionPrice(a.book.book.buys, qty) };
    const cents = (n: number) => Math.round(n * 100) / 100;
    const base = { qty, fees: s.fees, relist: s.relist };
    const list = MODES.map(([buyMode, sellMode, label]) => {
      const buyPrice = buyMode === 'passive' ? a.rec.buyPrice : now.buy && cents(now.buy.average);
      const sellPrice = sellMode === 'passive' ? a.rec.sellPrice : now.sell && cents(now.sell.average);
      return { label, buyPrice, sellPrice, r: buyPrice && sellPrice ? computeTrade({ ...base, buyMode, sellMode, buyPrice, sellPrice }) : null };
    });
    const stats = a.stats[s.period];
    const passive = { ...base, buyMode: 'passive' as const, sellMode: 'passive' as const, buyPrice: a.rec.buyPrice };
    const drop = a.rec.sellPrice * 0.95;
    list.push({ label: 'Ціна продажу впаде на 5%', buyPrice: a.rec.buyPrice, sellPrice: cents(drop), r: computeTrade({ ...passive, sellPrice: cents(drop) }) });
    if (stats) list.push({ label: `Продаж за середньою ціною ${s.period} дн.`, buyPrice: a.rec.buyPrice, sellPrice: cents(stats.average), r: computeTrade({ ...passive, sellPrice: cents(stats.average) }) });
    return list;
  }, [a, qty, s]);
  if (!rows.length) return <Empty>Немає цін для розрахунку.</Empty>;
  return (
    <>
      <p className="dim">Розрахунок на {fmtQty(qty)} од. Миттєві варіанти рахуються за видимим стаканом, середньою ціною всієї кількості.</p>
      <div className="table-scroll">
        <table className="grid">
          <thead><tr><th>Сценарій</th><th>Купівля</th><th>Продаж</th><th>Витрати</th><th>Чистий прибуток</th><th><RoiTerm /></th></tr></thead>
          <tbody>
            {rows.map(({ label, buyPrice, sellPrice, r }) => (
              <tr key={label}>
                <th>{label}</th><td>{fmtPrice(buyPrice)}</td><td>{fmtPrice(sellPrice)}</td>
                {r ? <><td><Isk v={r.totalCosts} /></td><td><Isk v={r.netProfit} signed /></td><td className={r.netRoi >= 0 ? 'pos' : 'neg'}>{fmtPct(r.netRoi)}</td></> : <td colSpan={3} className="dim">у стакані бракує обсягу</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Costs({ a }: { a: Analysis }) {
  const s = useStore(settingsStore);
  const t = a.rec.trade;
  if (!t) return <Empty>Немає цін для розрахунку.</Empty>;
  return (
    <dl className="lines">
      <div><dt>Купівля {fmtQty(a.rec.tradeQty)} × {fmtPrice(a.rec.buyPrice)}</dt><dd><Isk v={t.grossPurchase} /></dd></div>
      <div><dt>Брокер купівлі {fmtPct(s.fees.buyBroker)}</dt><dd><Isk v={t.buyBrokerFee} /></dd></div>
      <div><dt>Брокер продажу {fmtPct(s.fees.sellBroker)}</dt><dd><Isk v={t.sellBrokerFee} /></dd></div>
      <div><dt>Податок {fmtPct(s.fees.salesTax)}</dt><dd><Isk v={t.salesTax} /></dd></div>
      {t.relistCost > 0 && <div><dt>Перевиставлення</dt><dd><Isk v={t.relistCost} /></dd></div>}
      <div className="sum"><dt>Усі витрати</dt><dd><Isk v={t.totalCosts} /></dd></div>
      <div className="sum"><dt>Чистий прибуток</dt><dd><Isk v={t.netProfit} signed /></dd></div>
      <div><dt>Беззбиткова ціна продажу</dt><dd>{fmtPrice(a.rec.breakEven)}</dd></div>
    </dl>
  );
}

export function Item({ arg }: { arg: string }) {
  const id = Number(arg);
  const type = sde().types.get(id);
  const ids = useMemo(() => [id], [id]);
  const a = useAnalyses(ids).get(id) ?? null;
  const input = useStore(marketStore).get(id);
  const settings = useStore(settingsStore);
  const now = useStore(clock);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [tries, setTries] = useState(0);
  usePageExport(a && type ? legacySpec(marketSource([a]), { id: 'item', title: `Аналіз предмета: ${type.name}` }, "Проаналізуй цей предмет за звітом NEXORA: ціни, глибину ринку, історію, ліквідність входу й виходу, ризики маніпуляцій і комісії. Скажи, чи варто торгувати ним зараз, з якою кількістю й цінами, і чого бракує для впевненого висновку.") : null);

  useEffect(() => {
    if (!type) return;
    const c = new AbortController();
    setState({ busy: true, error: null });
    loadItem(id, c.signal).then(
      () => {
        rememberItem(id);
        setState({ busy: false, error: null });
      },
      (e: Error) => c.signal.aborted || setState({ busy: false, error: e.message }),
    );
    return () => c.abort();
  }, [id, type, tries, settings.stationId]);

  const days = useMemo(() => (input?.history ? daysInPeriod(input.history.days, settings.period, input.history.lastModified) : []), [input, settings.period]);
  const search = <ItemSearch placeholder="Відкрити інший предмет" onPick={(t) => go('item', t.id)} />;
  if (!type) return <><PageHeader icon="search" title="Аналіз предмета" lead="Ціни, обсяги, ліквідність і рекомендація для одного предмета." actions={search} /><Panel><Empty icon="search" title="Знайдіть предмет"><p>Почніть вводити назву в полі вгорі.</p></Empty></Panel></>;
  const stats = a?.stats[settings.period];
  const recent = a ? a.book.book.recentBuys + a.book.book.recentSells : 0;

  return (
    <>
      <div className="item-title">
        <ItemIcon id={id} size={64} />
        <div><h1>{type.name}</h1><p className="dim">{sde().groupPath(id)}</p></div>
        <div className="item-tools"><ModeSwitch page="item" />{search}<button type="button" className="btn small" disabled={state.busy} onClick={() => setTries((n) => n + 1)}>{state.busy ? 'Оновлюємо' : 'Оновити'}</button></div>
      </div>
      {state.error && <p className="notice danger" role="alert">{state.error}</p>}
      {input?.problem && <p className="notice warn">Показано раніше збережені дані. {input.problem}</p>}
      {!a ? <Empty>{state.busy ? 'Завантажуємо ордери та історію.' : 'Даних немає.'}</Empty> : (
        <>
          <Panel>
            <dl className="stats">
              <Stat label="Найкраща купівля" note={`${fmtQty(a.book.book.buyOrders)} доступних ордерів`}>{fmtPrice(a.bestBuy)}</Stat>
              <Stat label="Найдешевший продаж" note={`${fmtQty(a.book.book.sellOrders)} на станції`}>{fmtPrice(a.bestSell)}</Stat>
              <Stat label="Спред" note={`${fmtPrice(a.spread)} ISK`}>{fmtPct(a.spreadPct)}</Stat>
              <Stat label="Чистий ROI" tone={(a.rec.trade?.netRoi ?? 0) >= 0 ? 'pos' : 'neg'} note={a.rec.worthwhile ? 'вище мінімуму' : 'нижче мінімуму'}>{fmtPct(a.rec.trade?.netRoi)}</Stat>
              <Stat label="Оцінка" note="не гарантія прибутку"><ScoreBar v={a.score.total} /></Stat>
              <Stat label="Обсяг на день" note={`весь регіон, ${settings.period} дн.`}>{fmtQty(stats?.avgDailyVolume)}</Stat>
            </dl>
            <div className="card-tags"><RiskBadge v={a.risk} named /><LiquidityBadge v={a.liquidity} named /><FreshBadge a={a} now={now} /></div>
            <div className="row"><ActionButtons a={a} full here /><a className="btn small" href={`#/builder/${id}`}>Відкрити в конструкторі</a></div>
          </Panel>

          <div className="split wide-left">
            <Panel title="Ціна та обсяг у регіоні" side={<Segmented label="Період" value={settings.period} options={PERIODS.map((p) => [p, `${p} дн.`] as const)} onChange={(period) => settingsStore.set((s) => ({ ...s, period }))} />}>
              <HistoryChart days={days} />
              {stats && (
                <dl className="stats compact">
                  <Stat label="Мін. / макс.">{fmtShort(stats.min)} / {fmtShort(stats.max)}</Stat>
                  <Stat label="Середня">{fmtShort(stats.average)}</Stat>
                  <Stat label="Тренд">{fmtSigned(stats.trend, fmtPct)}</Stat>
                  <Stat label="Коливання за день">{fmtPct(stats.volatility)}</Stat>
                  <Stat label="Угод на день">{fmtQty(stats.avgDailyTrades)}</Stat>
                  <Stat label="Днів із торгами">{stats.activeDays} з {stats.period}</Stat>
                </dl>
              )}
            </Panel>
            <Panel title="Рекомендація">
              <dl className="lines big">
                <div><dt>Купити по</dt><dd className="accent">{fmtPrice(a.rec.buyPrice)}</dd></div>
                <div><dt>Продати по</dt><dd className="accent">{fmtPrice(a.rec.sellPrice)}</dd></div>
                <div><dt>Кількість</dt><dd>{a.rec.qty ? fmtQty(a.rec.qty) : 'не радимо'}</dd></div>
              </dl>
              <ul className="reasons">{a.rec.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
              <FlagList flags={a.flags} />
            </Panel>
          </div>

          <LiquidityPanel a={a} />
          <ExpertOnly page="item" what="Глибина ринку, ордери станції, сценарії, витрати, складники оцінки">
          <div className="split">
            <Panel title="Глибина ринку станції"><DepthChart buys={a.book.book.buys} sells={a.book.book.sells} /></Panel>
            <Panel title="Ордери, доступні на станції">
              <div className="books"><Book title="Купівля" levels={a.book.book.buys} tone="buy" /><Book title="Продаж" levels={a.book.book.sells} tone="sell" /></div>
              <p className="dim">Купівля враховує дальність ордерів: показано лише ті, які можна закрити, стоячи на {currentHub().short}. Усього в регіоні {fmtQty(a.book.book.regionBuyOrders)} купівлі та {fmtQty(a.book.book.regionSellOrders)} продажу. Конкуренція: за добу виставлено або змінено {fmtQty(recent)} ордерів.</p>
            </Panel>
          </div>

          <div className="split">
            <Panel title="Сценарії прибутку"><Scenarios a={a} /></Panel>
            <Panel title="Витрати на угоду"><Costs a={a} /></Panel>
          </div>

          <div className="split">
            <Panel title="З чого складається оцінка">
              <table className="grid score-table">
                <thead><tr><th>Чинник</th><th>Бал</th><th>Вага</th><th>Внесок</th></tr></thead>
                <tbody>{a.score.parts.map((p) => <tr key={p.key}><th>{p.label}<small>{p.note}</small></th><td>{Math.round(p.value)}</td><td>{p.weight}</td><td>{p.points.toLocaleString('uk-UA', { maximumFractionDigits: 1 })}</td></tr>)}</tbody>
              </table>
              {a.score.caps.map((c) => <p key={c.reason} className="notice warn">Оцінку обмежено до {c.limit}: {c.reason}.</p>)}
            </Panel>
            <Panel title="Як читати ціни">
              <dl className="terms">
                <dt>Історична ціна</dt><dd>За скільки предмет справді купували в усьому регіоні в минулі дні.</dd>
                <dt>Ціна ордера купівлі</dt><dd>Скільки зараз готові заплатити. Це виручка за миттєвий продаж.</dd>
                <dt>Ціна ордера продажу</dt><dd>Скільки зараз просять. Це вартість миттєвої купівлі.</dd>
                <dt>Рекомендована ціна</dt><dd>Ціна для вашого ордера, яку пропонує програма. Вона не обіцяє виконання.</dd>
                <dt>Ціна виконання</dt><dd>Ціна, за якою угода справді відбудеться. Великий обсяг торгів у минулому не означає, що ваш ордер виконають.</dd>
              </dl>
              <p className="dim">Історію створено ESI {a.history ? fmtDateTime(a.history.lastModified) : '—'}. Джерело: EVE Swagger Interface.</p>
            </Panel>
          </div>
          </ExpertOnly>
        </>
      )}
    </>
  );
}
