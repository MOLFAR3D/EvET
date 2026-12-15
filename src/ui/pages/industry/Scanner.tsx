import { useMemo, useRef, useState } from 'react';
import { fmtAge, fmtPct, fmtQty } from '../../../core/format';
import { capitalEfficiency, CATEGORY_LABELS, demandDays, scanManufacturing, SCAN_SORT_LABELS, type Industry, type ScanRow, type ScanSort } from '../../../core/industry';
import { periodStats } from '../../../core/stats';
import type { TypeBook } from '../../../core/types';
import type { ScanProgress, Snapshot } from '../../../data/scan';
import { isAbort } from '../../../data/esi';
import { batch, cancelBatch, clock, ensureSnapshot, loadPrices, marketStore, sde, settingsStore } from '../../../state/app';
import { adjustedOf, adjustedStore, facilityOf, indicesStore, industryPrefs, materialPrice, productPrice, setIndustry, characterSkills } from '../../../state/industry';
import { activeStore, characterStore } from '../../../state/capsuleer';
import { useStore } from '../../../state/store';
import { Badge, Empty, Isk, NumberInput, Panel, Progress, Select, RoiTerm } from '../../components';
import { DataNote, durationText, FacilityFields, IndustryPage, Name } from './common';

const CATEGORIES = [6, 7, 8, 18, 87, 32, 4, 17, 20, 22, 23, 39, 65, 66];
const CHECK = 25;

function ScannerBody({ ind }: { ind: Industry }) {
  const prefs = useStore(industryPrefs);
  const settings = useStore(settingsStore);
  const data = useStore(marketStore);
  useStore(adjustedStore);
  const indices = useStore(indicesStore);
  const b = useStore(batch);
  const now = useStore(clock);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<ScanSort>('hour');
  const [showWeak, setShowWeak] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const books = useMemo(() => new Map<number, TypeBook>((snap?.books ?? []).map((x) => [x.typeId, x])), [snap]);
  const character = characterSkills();
  const chars = useStore(characterStore);
  const active = useStore(activeStore);
  const owned = chars[active ?? 0]?.blueprints;
  const ownedIds = new Set(owned?.value.map((x) => x.typeId) ?? []);
  const result = useMemo(() => {
    if (!snap) return null;
    const book = (id: number) => books.get(id) ?? null;
    return scanManufacturing(ind, {
      categories: new Set(prefs.scanCategories), me: prefs.me, te: prefs.te, runs: prefs.runs, facility: facilityOf(prefs.facility, 'manufacturing'),
      skills: character ? (id) => character.levels.get(id) ?? 0 : null, priceOf: materialPrice(prefs, book), productPrice: productPrice(prefs.sellMode, book),
      adjusted: adjustedOf, sellMode: prefs.sellMode, fees: settings.fees,
      // Both sides of the book must exist, else a price is a guess.
      tradable: (id) => { const x = books.get(id); return !!x && x.buyOrders >= 2 && x.sellOrders >= 2; },
      onMarket: (id) => sde().types.has(id),
    });
  }, [snap, books, prefs, settings, indices, ind]);
  const demand = (r: ScanRow) => {
    const h = data.get(r.product)?.history;
    const m = h ? periodStats(h.days, 30, h.lastModified) : null;
    return { avg: m?.avgDailyVolume ?? null, days: h ? demandDays(r.perRun * prefs.runs, m?.avgDailyVolume ?? 0) : null };
  };
  const key = (r: ScanRow): number => {
    switch (sort) {
      case 'profit': return r.profit;
      case 'roi': return r.roi;
      case 'hour': return r.profitPerHour;
      case 'capital': return capitalEfficiency(r.profit, r.totalCost) ?? -Infinity;
      case 'liquidity': return demand(r).avg ?? -1;
      case 'complexity': return -r.complexity;
    }
  };
  const positive = (result?.rows ?? []).filter((r) => r.profit > 0);
  const ranked = positive.sort((a, b2) => key(b2) - key(a));
  const weak = (r: ScanRow) => { const d = demand(r).days; return d !== null && d > prefs.maxDemandDays; };
  const hidden = (r: ScanRow) => weak(r) || r.abnormal || r.origin === 'other';
  const shown = ranked.filter((r) => showWeak || !hidden(r)).slice(0, 100);
  const hiddenCount = ranked.filter(hidden).length;
  const unchecked = ranked.filter((r) => (showWeak || !hidden(r)) && !data.get(r.product)?.history).slice(0, CHECK).map((r) => r.product);
  const running = b.running && b.owner === 'industry';
  const scan = async () => {
    abort.current?.abort();
    const c = new AbortController();
    abort.current = c;
    setError(null);
    try {
      setSnap(await ensureSnapshot(c.signal, setProgress));
    } catch (e) {
      if (!isAbort(e)) setError(e instanceof Error ? e.message : String(e));
    }
    setProgress(null);
  };
  return (
    <>
      <Panel title="Що шукати">
        <div className="chips" role="group" aria-label="Категорії">
          {CATEGORIES.map((c) => (
            <button key={c} type="button" aria-pressed={prefs.scanCategories.includes(c)}
              onClick={() => setIndustry({ scanCategories: prefs.scanCategories.includes(c) ? prefs.scanCategories.filter((x) => x !== c) : [...prefs.scanCategories, c] })}>{CATEGORY_LABELS[c] ?? c}</button>
          ))}
        </div>
        <div className="fields">
          <NumberInput label="ME креслень, %" whole min={0} max={10} value={prefs.me} onChange={(me) => setIndustry({ me })} />
          <NumberInput label="TE креслень, %" whole min={0} max={20} value={prefs.te} onChange={(te) => setIndustry({ te })} />
          <NumberInput label="Прогонів" whole min={1} max={10_000} value={prefs.runs} onChange={(runs) => setIndustry({ runs })} />
          <NumberInput label="Попит: не більше днів продажів регіону" min={0.1} max={365} value={prefs.maxDemandDays} onChange={(maxDemandDays) => setIndustry({ maxDemandDays })} />
          <Select label="Сортувати" value={sort} options={Object.entries(SCAN_SORT_LABELS) as [ScanSort, string][]} onChange={setSort} />
        </div>
        <FacilityFields ind={ind} value={prefs.facility} onChange={(facility) => setIndustry({ facility })} activity="manufacturing" kind="manufacturing" />
        <div className="toolbar">
          <button type="button" className="btn primary" disabled={!!progress} onClick={() => void scan()}>{snap ? 'Перерахувати' : 'Сканувати ринок'}</button>
          {snap && unchecked.length > 0 && (
            <button type="button" className="btn" onClick={() => (running ? cancelBatch() : void loadPrices(unchecked, 'industry'))}>{running ? 'Зупинити' : `Перевірити попит (${unchecked.length})`}</button>
          )}
          {progress && <button type="button" className="btn" onClick={() => abort.current?.abort()}>Зупинити</button>}
        </div>
        {progress && <Progress done={progress.done} total={progress.total} label={`Сторінки ордерів: ${progress.done} з ${progress.total || '…'}`} />}
        {running && <Progress done={b.done} total={b.total} label={`Історія: ${b.done} з ${b.total}`} />}
        {error && <p className="notice bad">{error}</p>}
        <p className="dim">
          Спершу ринок регіону (той самий знімок, що й у пошуку можливостей), потім історія для {CHECK} найкращих: без неї попит невідомий, і такі рядки позначено.
          {character ? ` Навички ${character.who} перевіряються.` : ' Навички не перевіряються: персонаж не підключений.'} {owned ? ` Креслення персонажа звірено (${owned.value.length}).` : ' Наявність креслень невідома: підключіть персонажа з дозволом «Промисловість».'}
        </p>
      </Panel>
      {!snap ? <Empty>Натисніть «Сканувати ринок». Перший раз це кілька сотень запитів ордерів, далі знімок береться з кешу, доки він свіжий.</Empty> : (
        <Panel title={`Потенційно прибуткові: ${positive.length}`} side={<span className="dim">ринок від {fmtAge(now - snap.fetchedAt)}</span>}>
          <p className="dim">
            Пропущено: інша категорія {result?.skipped.category}, мало ордерів {result?.skipped.noTrade}, немає цін {result?.skipped.noPrice}.
            {!adjustedStore.get() && ' Немає цін CCP: вартість роботи невідома, тому список порожній.'}
            {' '}<label><input type="checkbox" checked={showWeak} onChange={(e) => setShowWeak(e.target.checked)} /> Показати сховані ({hiddenCount}): малий попит, ROI понад 300%, креслення лише з подій чи лута</label>
          </p>
          <div className="table-scroll">
            <table className="grid">
              <thead><tr><th>Продукт</th><th>Капітал</th><th>Прибуток</th><th><RoiTerm /></th><th>За годину</th><th>Тривалість</th><th>Попит, од./день</th><th>Позначки</th></tr></thead>
              <tbody>
                {shown.map((r) => {
                  const d = demand(r);
                  return (
                    <tr key={r.blueprintId}>
                      <th scope="row"><a href="#/manufacturing" onClick={() => setIndustry({ blueprintId: r.blueprintId })}><Name id={r.product} /></a></th>
                      <td><Isk v={r.totalCost} /></td>
                      <td><Isk v={r.profit} signed /></td>
                      <td>{fmtPct(r.roi)}</td>
                      <td><Isk v={r.profitPerHour} /></td>
                      <td>{durationText(r.seconds)}</td>
                      <td>{d.avg === null ? <span className="dim">не перевірено</span> : fmtQty(d.avg)}</td>
                      <td>
                        {owned && (ownedIds.has(r.blueprintId) ? <Badge tone="ok">є креслення</Badge> : <Badge tone="dim">немає креслення</Badge>)} {weak(r) && <Badge tone="warn">малий попит</Badge>} {r.abnormal && <Badge tone="warn">аномальна маржа</Badge>} {r.origin === 'other' && <Badge tone="warn">креслення не продається</Badge>} {r.t2 && <Badge tone="info">T2, потрібен винахід</Badge>} {r.missingSkills > 0 && <Badge tone="warn">бракує навичок</Badge>} {r.omegaOnly && <Badge tone="dim">Omega</Badge>}
                        {r.complexity > 8 && <Badge tone="dim">{r.complexity} матеріалів</Badge>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="dim">Ціни з одного знімка ринку: матеріали за найкращим ордером продажу, продукт за обраним способом продажу. Обсяг поза першою ціною не враховано, тож великі партії вийдуть дорожчими. Це оцінки, а не результат.</p>
        </Panel>
      )}
      <DataNote sources={['sde', 'esi', 'manufacturing']} />
    </>
  );
}

export function IndustryScanner() {
  return (
    <IndustryPage page="industry-scan" title="Можливості виробництва" lead="Усі креслення за цінами ринку: прибуток, ROI, віддача за годину й капітал, з перевіркою попиту.">
      {(ind) => <ScannerBody ind={ind} />}
    </IndustryPage>
  );
}
