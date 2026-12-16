import { useMemo, useState } from 'react';
import { FILE_PREFIX } from '../../core/brand';
import { ASSUMPTIONS, LIMITATIONS, toCsv } from '../../core/exports';
import { fmtPct, fmtPrice, fmtQty } from '../../core/format';
import { watchStatus, type WatchItem } from '../../core/watch';
import { addToBasket, batch, cancelBatch, clock, currentHub, runBatch, settingsStore, toggleWatch, useAnalyses, watchStore } from '../../state/app';
import { useStore } from '../../state/store';
import { Badge, download, Empty, fileStamp, FreshBadge, ItemLink, ItemSearch, NumberInput, Panel, Progress, Select, RoiTerm, PageHeader } from '../components';
import { usePageExport } from '../AiExport';
import { fact } from '../../core/report';

type Sort = 'status' | 'name' | 'roi' | 'score' | 'added';
const SORTS: [Sort, string][] = [['status', 'Станом'], ['name', 'Назвою'], ['roi', 'ROI'], ['score', 'Оцінкою'], ['added', 'Датою додавання']];
const TONE = { 'no-data': 'dim', 'buy-now': 'ok', sell: 'ok', opportunity: 'info', 'buy-order': 'warn', wait: 'dim' } as const;

export function Watchlist() {
  const list = useStore(watchStore);
  const s = useStore(settingsStore);
  const b = useStore(batch);
  const now = useStore(clock);
  const [sort, setSort] = useState<Sort>('status');
  const [q, setQ] = useState('');
  const [only, setOnly] = useState(false);
  const ids = useMemo(() => list.map((w) => w.typeId), [list]);
  const analyses = useAnalyses(ids);
  const running = b.running && b.owner === 'watchlist';
  const update = (id: number, p: Partial<WatchItem>) => watchStore.set((l) => l.map((w) => (w.typeId === id ? { ...w, ...p } : w)));

  const rows = useMemo(() => {
    const all = list.map((w) => {
      const a = analyses.get(w.typeId) ?? null;
      return { w, a, st: watchStatus(w, a) };
    });
    const num = (x: (typeof all)[number]) => (sort === 'roi' ? x.a?.rec.trade?.netRoi : sort === 'score' ? x.a?.score.total : x.w.addedAt) ?? -Infinity;
    return all
      .filter((x) => x.w.name.toLowerCase().includes(q.trim().toLowerCase()) && (!only || x.st.rank <= 3))
      .sort((x, y) => (sort === 'name' ? 0 : sort === 'status' ? x.st.rank - y.st.rank : num(y) - num(x)) || x.w.name.localeCompare(y.w.name));
  }, [list, analyses, sort, q, only]);

  const exportRows = () => rows.map(({ w, a, st }) => ({
    typeId: w.typeId, name: w.name, targetBuy: w.targetBuy, targetSell: w.targetSell, note: w.note, status: st.label,
    bestBuy: a?.bestBuy ?? null, bestSell: a?.bestSell ?? null, recommendedBuy: a?.rec.buyPrice ?? null, recommendedSell: a?.rec.sellPrice ?? null,
    netRoi: a?.rec.trade?.netRoi ?? null, avgDailyVolume: a?.stats[s.period]?.avgDailyVolume ?? null, score: a?.score.total ?? null,
    dataFrom: a ? new Date(a.book.lastModified).toISOString() : null,
  }));
  usePageExport(rows.length ? {
    file: 'watchlist', csv: () => { const r = exportRows(); return toCsv(Object.keys(r[0]!), r.map((x) => Object.values(x))); },
    build: () => {
      const r = exportRows();
      const hub = currentHub();
      return {
        module: { id: 'watchlist', title: 'Список спостереження' },
        location: [fact('Ринок', `${hub.name} (${hub.region})`, 'user', undefined, 'історія стосується всього регіону')],
        parameters: [fact('Сортування', sort, 'user'), fact('Пошук', q || 'немає', 'user'), fact('Лише ті, що потребують уваги', only, 'user'), fact('Період статистики', s.period, 'user')],
        sections: [{ title: `Предмети: ${r.length}`, tables: [{ title: 'Список спостереження', origin: 'calculated' as const, note: 'Цілі й нотатки ввів гравець; ціни й оцінки з ринку ESI.',
          columns: Object.keys(r[0]!), rows: r.map((x) => Object.values(x) as (string | number | null)[]) }] }],
        sources: [{ name: 'ESI: ринкові ордери (кеш 5 хв) та історія регіону', url: 'https://esi.evetech.net', at: r.reduce((m, x) => Math.min(m, x.dataFrom ? Date.parse(x.dataFrom) : Infinity), Infinity) === Infinity ? null : r.reduce((m, x) => Math.min(m, x.dataFrom ? Date.parse(x.dataFrom) : Infinity), Infinity) }],
        missing: r.filter((x) => x.bestBuy === null && x.bestSell === null).map((x) => `${x.name}: ринок ще не оновлено.`),
        assumptions: ASSUMPTIONS, limitations: LIMITATIONS,
        request: 'Переглянь цей список спостереження NEXORA. Скажи, які предмети досягли цілей гравця, де ціни рухаються проти нього, і на що звернути увагу першим.',
      };
    },
  } : null);
  const saveCsv = () => {
    const r = exportRows();
    download(`${FILE_PREFIX}-watchlist-${fileStamp()}.csv`, toCsv(Object.keys(r[0]!), r.map((x) => Object.values(x))), 'text/csv');
  };

  return (
    <>
      <PageHeader icon="watchlist" title="Список спостереження" lead="Предмети, за якими ви стежите. Ціни оновлюються лише за вашою командою." />
      <Panel>
        <div className="toolbar">
          <ItemSearch placeholder="Додати предмет" onPick={(t) => { if (!list.some((w) => w.typeId === t.id)) toggleWatch(t.id); void runBatch([t.id], 'watchlist'); }} />
          <button type="button" className="btn primary" disabled={!list.length} onClick={() => (running ? cancelBatch() : void runBatch(ids, 'watchlist'))}>{running ? 'Зупинити' : 'Оновити ринок'}</button>
          <button type="button" className="btn" disabled={!rows.length} onClick={saveCsv}>CSV</button>
          <button type="button" className="btn" disabled={!rows.length} onClick={() => download(`${FILE_PREFIX}-watchlist-${fileStamp()}.json`, JSON.stringify(exportRows(), null, 2), 'application/json')}>JSON</button>
        </div>
        {running && <Progress done={b.done} total={b.total} label={`Оновлено ${b.done} з ${b.total}`} />}
        {list.length > 0 && (
          <div className="toolbar">
            <input type="search" aria-label="Фільтр за назвою" placeholder="Фільтр за назвою" value={q} onChange={(e) => setQ(e.target.value)} />
            <Select label="Сортувати за" value={sort} options={SORTS} onChange={setSort} />
            <label className="check"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Лише з нагодою</label>
          </div>
        )}
        {!list.length && <Empty icon="watchlist" title="Список порожній" action={<a className="btn" href="#/discover">Знайти можливості</a>}><p>Додайте предмет за назвою вище або зірочкою в результатах пошуку.</p></Empty>}
        {list.length > 0 && !rows.length && <Empty>Жоден предмет не пройшов фільтр.</Empty>}
      </Panel>
      <ul className="trades">
        {rows.map(({ w, a, st }) => (
          <li key={w.typeId} className="panel trade">
            <div className="trade-head">
              <ItemLink id={w.typeId} name={w.name} /><Badge tone={TONE[st.id]}>{st.label}</Badge>{a && <FreshBadge a={a} now={now} />}
              <span className="grow" />
              <button type="button" className="btn small" disabled={!a} onClick={() => a && addToBasket(a)}>+ Кошик</button>
              <button type="button" className="btn small" aria-label={`Прибрати зі списку: ${w.name}`} onClick={() => toggleWatch(w.typeId)}>✕</button>
            </div>
            <dl className="card-grid wide">
              <div><dt>Купівля зараз</dt><dd>{fmtPrice(a?.bestBuy)}</dd></div><div><dt>Продаж зараз</dt><dd>{fmtPrice(a?.bestSell)}</dd></div>
              <div><dt>Рек. купівля</dt><dd className="accent">{fmtPrice(a?.rec.buyPrice)}</dd></div><div><dt>Рек. продаж</dt><dd className="accent">{fmtPrice(a?.rec.sellPrice)}</dd></div>
              <div><dt>Чистий <RoiTerm /></dt><dd className={(a?.rec.trade?.netRoi ?? 0) > 0 ? 'pos' : 'neg'}>{fmtPct(a?.rec.trade?.netRoi)}</dd></div><div><dt>Обсяг/день</dt><dd>{fmtQty(a?.stats[s.period]?.avgDailyVolume)}</dd></div>
            </dl>
            <div className="fields">
              <NumberInput label="Моя ціль купівлі (0 = без)" suffix="ISK" price value={w.targetBuy ?? 0} onChange={(v) => update(w.typeId, { targetBuy: v || null })} />
              <NumberInput label="Моя ціль продажу (0 = без)" suffix="ISK" price value={w.targetSell ?? 0} onChange={(v) => update(w.typeId, { targetSell: v || null })} />
              <div className="field grow"><label htmlFor={`note-${w.typeId}`}>Нотатка</label><span className="input"><input id={`note-${w.typeId}`} maxLength={2000} value={w.note} onChange={(e) => update(w.typeId, { note: e.target.value })} /></span></div>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
