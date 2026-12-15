import { ROI } from './hints';
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DEPTH_PERCENT, type Analysis } from '../core/analyze';
import { fmtDateTime, fmtPct, fmtPrice, fmtQty, fmtSigned, plural } from '../core/format';
import { PERIODS } from '../core/stats';
import { addToBasket, basketStore, clock, marketStore, sde, settingsStore, toggleWatch, watchStore } from '../state/app';
import { useStore } from '../state/store';
import { cx, FlagList, FreshBadge, Isk, ItemLink, LiquidityBadge, RiskBadge, ScoreBar, RoiTerm } from './components';

export interface Column {
  id: string;
  label: string;
  title?: string;
  value: (a: Analysis) => number | string | null;
  render: (a: Analysis) => ReactNode;
}

const RISK_N = { low: 0, medium: 1, high: 2 };
const LIQ_N = { none: 0, low: 1, medium: 2, high: 3 };
const PAGE = 40;

const tone = (v: number | null | undefined) => (v === null || v === undefined ? '' : v > 0 ? 'pos' : v < 0 ? 'neg' : '');

export function ActionButtons({ a, full, here }: { a: Analysis; full?: boolean; here?: boolean }) {
  const inBasket = useStore(basketStore).some((i) => i.typeId === a.typeId);
  const watched = useStore(watchStore).some((w) => w.typeId === a.typeId);
  const name = sde().name(a.typeId);
  return (
    <div className="actions">
      <button type="button" className={cx('btn', full && 'primary', 'small')} disabled={inBasket} aria-label={`До торгового кошика: ${name}`} onClick={() => addToBasket(a)}>
        {inBasket ? 'У кошику' : full ? 'До торгового кошика' : '+ Кошик'}
      </button>
      {full && !here && <a className="btn small" href={`#/item/${a.typeId}`}>Детальний аналіз</a>}
      <button type="button" className={cx('btn small', watched && 'on')} aria-pressed={watched} aria-label={`До списку спостереження: ${name}`} title="До списку спостереження" onClick={() => toggleWatch(a.typeId)}>
        {full ? (watched ? 'У списку спостереження' : 'До списку спостереження') : watched ? '★' : '☆'}
      </button>
    </div>
  );
}

/** Everything the directive lists for one item, grouped. */
export function ItemDetails({ a }: { a: Analysis }) {
  const problem = useStore(marketStore).get(a.typeId)?.problem;
  const now = useStore(clock);
  const b = a.book.book;
  const t = a.rec.trade;
  return (
    <div className="details">
      {problem && <p className="notice warn">Показано раніше збережені дані. {problem}</p>}
      <div className="details-cols">
        <dl>
          <dt>Спред</dt><dd>{fmtPrice(a.spread)} ISK ({fmtPct(a.spreadPct)})</dd>
          <dt>Ордери купівлі / продажу</dt><dd>{fmtQty(b.buyOrders)} / {fmtQty(b.sellOrders)}</dd>
          <dt>Ті самі ордери по регіону</dt><dd>{fmtQty(b.regionBuyOrders)} / {fmtQty(b.regionSellOrders)}</dd>
          <dt>Глибина купівлі, {DEPTH_PERCENT}%</dt><dd>{fmtQty(a.buyDepth.volume)} од., <Isk v={a.buyDepth.value} /> ISK</dd>
          <dt>Глибина продажу, {DEPTH_PERCENT}%</dt><dd>{fmtQty(a.sellDepth.volume)} од., <Isk v={a.sellDepth.value} /> ISK</dd>
          <dt>Ліквідність входу</dt><dd><LiquidityBadge v={a.entry.level} /></dd>
          <dt>Ліквідність виходу</dt><dd><LiquidityBadge v={a.exit.level} /></dd>
          <dt>Оновлено</dt><dd>{fmtDateTime(a.book.lastModified)}</dd>
        </dl>
        <div className="table-scroll">
          <table className="grid mini">
            <thead><tr><th>Регіон</th>{PERIODS.map((p) => <th key={p}>{p} днів</th>)}</tr></thead>
            <tbody>
              {([
                ['Мінімум', (s) => fmtPrice(s.min)], ['Максимум', (s) => fmtPrice(s.max)], ['Середня', (s) => fmtPrice(Number(s.average.toPrecision(5)))],
                ['Обсяг на день', (s) => fmtQty(s.avgDailyVolume)], ['Тренд', (s) => fmtSigned(s.trend, fmtPct)], ['Коливання', (s) => fmtPct(s.volatility)],
              ] as [string, (s: NonNullable<Analysis['stats'][30]>) => string][]).map(([label, f]) => (
                <tr key={label}><th>{label}</th>{PERIODS.map((p) => <td key={p}>{a.stats[p] ? f(a.stats[p]) : '—'}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
        <dl>
          <dt>Рекомендована купівля</dt><dd>{fmtPrice(a.rec.buyPrice)}</dd>
          <dt>Рекомендований продаж</dt><dd>{fmtPrice(a.rec.sellPrice)}</dd>
          <dt>Беззбиткова ціна</dt><dd>{fmtPrice(a.rec.breakEven)}</dd>
          <dt>Прибуток за одиницю</dt><dd className={tone(t?.netProfitPerUnit)}>{fmtPrice(t?.netProfitPerUnit)}</dd>
          <dt>Капітал на {fmtQty(a.rec.tradeQty)} од.</dt><dd><Isk v={t?.requiredCapital} /></dd>
          <dt>Дані</dt><dd><FreshBadge a={a} now={now} /></dd>
        </dl>
      </div>
      <div className="details-cols two">
        <div><h3>Чому така рекомендація</h3><ul className="reasons">{a.rec.reasons.map((r) => <li key={r}>{r}</li>)}</ul></div>
        <div><h3>Попередження</h3><FlagList flags={a.flags} /></div>
      </div>
      <ActionButtons a={a} full />
    </div>
  );
}

export function ResultsTable({ list, initialSort = 'score', extra }: { list: Analysis[]; initialSort?: string; extra?: Column[] }) {
  const settings = useStore(settingsStore);
  const now = useStore(clock);
  const [sort, setSort] = useState<{ id: string; desc: boolean }>({ id: initialSort, desc: true });
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<number | null>(null);

  const columns = useMemo((): Column[] => {
    const s = (a: Analysis) => a.stats[settings.period];
    return [
      { id: 'name', label: 'Предмет', value: (a) => sde().name(a.typeId), render: (a) => <ItemLink id={a.typeId} name={sde().name(a.typeId)} /> },
      { id: 'score', label: 'Оцінка', value: (a) => a.score.total, render: (a) => <ScoreBar v={a.score.total} /> },
      { id: 'roi', label: 'Чистий ROI', value: (a) => a.rec.trade?.netRoi ?? null, render: (a) => <b className={tone(a.rec.trade?.netRoi)}>{fmtPct(a.rec.trade?.netRoi)}</b> },
      { id: 'profit', label: 'Прибуток', title: 'Потенційний, для рекомендованої кількості', value: (a) => (a.rec.qty ? a.rec.trade!.netProfit : null), render: (a) => (a.rec.qty ? <Isk v={a.rec.trade!.netProfit} signed /> : '—') },
      ...(extra ?? []),
      { id: 'buy', label: 'Купівля', title: 'Найкраща доступна ціна купівлі', value: (a) => a.bestBuy, render: (a) => fmtPrice(a.bestBuy) },
      { id: 'sell', label: 'Продаж', title: 'Найдешевший продаж на станції', value: (a) => a.bestSell, render: (a) => fmtPrice(a.bestSell) },
      { id: 'spread', label: 'Спред', value: (a) => a.spreadPct, render: (a) => fmtPct(a.spreadPct) },
      { id: 'recBuy', label: 'Рек. купівля', value: (a) => a.rec.buyPrice, render: (a) => <span className="accent">{fmtPrice(a.rec.buyPrice)}</span> },
      { id: 'recSell', label: 'Рек. продаж', value: (a) => a.rec.sellPrice, render: (a) => <span className="accent">{fmtPrice(a.rec.sellPrice)}</span> },
      { id: 'qty', label: 'К-сть', value: (a) => a.rec.qty, render: (a) => fmtQty(a.rec.qty) },
      { id: 'volume', label: 'Обсяг/день', title: 'Середній за день у всьому регіоні, не на станції', value: (a) => s(a)?.avgDailyVolume ?? null, render: (a) => fmtQty(s(a)?.avgDailyVolume) },
      { id: 'trend', label: 'Тренд', title: `За ${settings.period} днів`, value: (a) => s(a)?.trend ?? null, render: (a) => fmtSigned(s(a)?.trend, fmtPct) },
      { id: 'volatility', label: 'Коливання', title: 'Типова зміна ціни за день', value: (a) => s(a)?.volatility ?? null, render: (a) => fmtPct(s(a)?.volatility) },
      { id: 'liquidity', label: 'Ліквідність', value: (a) => LIQ_N[a.liquidity], render: (a) => <LiquidityBadge v={a.liquidity} /> },
      { id: 'entry', label: 'Вхід', title: 'Оцінка ліквідності з боку купівлі', value: (a) => LIQ_N[a.entry.level], render: (a) => <LiquidityBadge v={a.entry.level} /> },
      { id: 'exit', label: 'Вихід', title: 'Оцінка ліквідності з боку продажу', value: (a) => LIQ_N[a.exit.level], render: (a) => <LiquidityBadge v={a.exit.level} /> },
      { id: 'risk', label: 'Ризик', value: (a) => RISK_N[a.risk], render: (a) => <RiskBadge v={a.risk} /> },
      { id: 'fresh', label: 'Дані', value: (a) => a.book.lastModified, render: (a) => <FreshBadge a={a} now={now} /> },
    ];
  }, [settings.period, now, extra]);

  const sorted = useMemo(() => {
    const col = columns.find((c) => c.id === sort.id) ?? columns[1]!;
    const dir = sort.desc ? -1 : 1;
    return [...list].sort((x, y) => {
      const a = col.value(x);
      const b = col.value(y);
      // Unknown values stay at the end in both directions.
      if (a === null || b === null) return a === b ? x.typeId - y.typeId : a === null ? 1 : -1;
      const d = typeof a === 'string' ? a.localeCompare(b as string) : a - (b as number);
      return d * dir || x.typeId - y.typeId;
    });
  }, [list, columns, sort]);

  const pages = Math.max(1, Math.ceil(sorted.length / PAGE));
  useEffect(() => setPage((p) => Math.min(p, pages - 1)), [pages]);
  const shown = sorted.slice(page * PAGE, page * PAGE + PAGE);
  const choose = (id: string) => setSort((s) => ({ id, desc: s.id === id ? !s.desc : id !== 'name' }));
  const get = (id: string, a: Analysis) => columns.find((c) => c.id === id)!.render(a);

  return (
    <>
      <div className="mobile-only sort-row">
        <label>Сортувати <select value={sort.id} onChange={(e) => setSort({ id: e.target.value, desc: e.target.value !== 'name' })}>{columns.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
        <button type="button" className="btn small" onClick={() => setSort((s) => ({ ...s, desc: !s.desc }))} aria-label="Змінити напрям сортування">{sort.desc ? '↓' : '↑'}</button>
      </div>
      <div className="table-scroll results-box desktop-only">
        <table className="grid results">
          <thead>
            <tr>
              <th aria-label="Подробиці" />
              {columns.map((c) => (
                <th key={c.id} aria-sort={sort.id === c.id ? (sort.desc ? 'descending' : 'ascending') : undefined} title={c.title}>
                  <button type="button" onClick={() => choose(c.id)} title={c.id === 'roi' ? ROI : undefined}>{c.label}{sort.id === c.id && (sort.desc ? ' ↓' : ' ↑')}</button>
                </th>
              ))}
              <th>Дії</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((a) => (
              <Fragment key={a.typeId}>
                <tr className={cx(open === a.typeId && 'open')}>
                  <td><button type="button" className="expand" aria-expanded={open === a.typeId} aria-label={`Подробиці: ${sde().name(a.typeId)}`} onClick={() => setOpen(open === a.typeId ? null : a.typeId)}>{open === a.typeId ? '▾' : '▸'}</button></td>
                  {columns.map((c) => <td key={c.id}>{c.render(a)}</td>)}
                  <td><ActionButtons a={a} /></td>
                </tr>
                {open === a.typeId && <tr className="expanded"><td colSpan={columns.length + 2}><ItemDetails a={a} /></td></tr>}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="cards mobile-only">
        {shown.map((a) => (
          <li key={a.typeId} className="card">
            <div className="card-head">{get('name', a)}{get('score', a)}</div>
            <dl className="card-grid">
              <div><dt>Чистий <RoiTerm /></dt><dd>{get('roi', a)}</dd></div>
              <div><dt>Прибуток</dt><dd>{get('profit', a)}</dd></div>
              <div><dt>Кількість</dt><dd>{get('qty', a)}</dd></div>
              <div><dt>Рек. купівля</dt><dd>{get('recBuy', a)}</dd></div>
              <div><dt>Рек. продаж</dt><dd>{get('recSell', a)}</dd></div>
              <div><dt>Обсяг/день</dt><dd>{get('volume', a)}</dd></div>
            </dl>
            <div className="card-tags"><RiskBadge v={a.risk} named /><LiquidityBadge v={a.liquidity} named /><FreshBadge a={a} now={now} /></div>
            <div className="card-foot">
              <ActionButtons a={a} />
              <button type="button" className="btn small" aria-expanded={open === a.typeId} onClick={() => setOpen(open === a.typeId ? null : a.typeId)}>{open === a.typeId ? 'Згорнути' : 'Подробиці'}</button>
            </div>
            {open === a.typeId && <ItemDetails a={a} />}
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <nav className="pager" aria-label="Сторінки результатів">
          <button type="button" className="btn small" disabled={page === 0} onClick={() => setPage(page - 1)}>Назад</button>
          <span>{page + 1} з {pages}, усього {sorted.length} {plural(sorted.length, 'предмет', 'предмети', 'предметів')}</span>
          <button type="button" className="btn small" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Далі</button>
        </nav>
      )}
    </>
  );
}
