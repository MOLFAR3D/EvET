import { useMemo } from 'react';
import type { Liquidity, Risk } from '../../core/analyze';
import { DEFAULT_FILTERS, REJECT_LABELS, type DiscoverFilters, type RejectReason } from '../../core/discover';
import { fmtAge, fmtDateTime, fmtPct, fmtQty, plural } from '../../core/format';
import { OVERNIGHT, overnightCheck, overnightFilters } from '../../core/overnight';
import { BUDGET_MODES } from '../../core/capital';
import { CATEGORIES } from '../../core/sde';
import { cancelDiscovery, clock, continueDiscovery, discovery, discoveryRunning, filterStore, settingsStore, tradeSettingsStore, snapshotInfo, startDiscovery, useOpportunities } from '../../state/app';
import { useStore } from '../../state/store';
import { Empty, Isk, NumberInput, Panel, Progress, Segmented, Select, PageHeader } from '../components';
import { legacySpec, marketSource } from '../ExportDialog';
import { usePageExport } from '../AiExport';
import { ResultsTable, type Column } from '../ResultsTable';

const LIQUIDITY: [Liquidity, string][] = [['none', 'Будь-яка'], ['low', 'Від низької'], ['medium', 'Від середньої'], ['high', 'Лише висока']];
const RISK: [Risk, string][] = [['high', 'Будь-який'], ['medium', 'До середнього'], ['low', 'Лише низький']];

function Status() {
  const d = useStore(discovery);
  const info = useStore(snapshotInfo);
  const perMinute = useStore(settingsStore).historyPerMinute;
  const now = useStore(clock);
  return (
    <div className="stages">
      {d.phase === 'orders' && <Progress done={d.scan?.done ?? 0} total={d.scan?.total ?? 1} label={d.scan ? `Ордери регіону: сторінка ${d.scan.done} з ${d.scan.total}, ${fmtQty(d.scan.orders)} ордерів` : 'Запитуємо ордери регіону'} />}
      {d.phase === 'history' && (
        <>
          <Progress done={d.historyDone} total={d.historyTotal} label={`Історія кандидатів: ${d.historyDone} з ${d.historyTotal}`} />
          <p className="dim">Результати з'являються поступово. ESI дозволяє обмежену кількість запитів історії, тому програма надсилає до {perMinute} на хвилину. Збережена історія запитів не потребує.</p>
        </>
      )}
      {d.phase === 'error' && <p className="notice danger" role="alert">{d.error}</p>}
      {d.restored && d.phase === 'idle' && d.at && <p className="notice info">Показано результати минулого пошуку від {fmtDateTime(d.at)}. Запустіть пошук, щоб оновити ціни.</p>}
      {d.failed > 0 && <p className="notice warn">Не вдалося отримати історію для {d.failed} {plural(d.failed, 'предмета', 'предметів', 'предметів')}. Повторний пошук спробує ще раз.</p>}
      {info && (
        <p className="dim">
          Знімок ринку: {fmtQty(info.orders)} ордерів, {info.pages} сторінок, створено ESI {fmtDateTime(info.lastModified)} ({fmtAge(now - info.lastModified)}).
          {now > info.expires && ' ESI вже має новіші дані.'}
          {info.mixed && ' Під час сканування ESI оновив кеш, тому частина сторінок новіша.'}
        </p>
      )}
      {info && info.missing > 0 && <p className="notice warn">Не завантажилося сторінок: {info.missing}. Частини ордерів бракує, тож ціни можуть бути неповними.</p>}
      {d.pre && (
        <details>
          <summary>Відібрано {fmtQty(d.queue.length)} {plural(d.queue.length, 'кандидат', 'кандидати', 'кандидатів')} з {fmtQty(d.pre.scanned)} предметів, історію перевірено для {fmtQty(d.taken)}</summary>
          <ul className="rejects">{(Object.keys(REJECT_LABELS) as RejectReason[]).map((k) => <li key={k}><span>{REJECT_LABELS[k]}</span><b className="num">{fmtQty(d.pre!.rejected[k])}</b></li>)}</ul>
        </details>
      )}
    </div>
  );
}

export function Discover() {
  const f = useStore(filterStore);
  const d = useStore(discovery);
  const list = useOpportunities();
  usePageExport(list.length ? legacySpec(marketSource(list.slice(0, 100)), { id: 'market-discover', title: 'Пошук ринкових можливостей' }, "Проаналізуй ці ринкові можливості NEXORA. Перевір розрахунки прибутку й комісій, оціни ліквідність входу й виходу, ризики маніпуляцій і тонкого ринку, і скажи, які позиції варто брати з урахуванням капіталу, а які ні.", list.length > 100 ? [`Показано перші 100 з ${list.length} позицій у поточному порядку сортування.`] : []) : null);
  const set = <K extends keyof DiscoverFilters>(k: K) => (v: DiscoverFilters[K]) => filterStore.set((x) => ({ ...x, [k]: v }));
  const running = discoveryRunning(d);
  const left = d.queue.length - d.taken;
  const s = useStore(tradeSettingsStore);
  const raw = useStore(settingsStore);
  const extra = useMemo((): Column[] | undefined => f.overnight ? [
    { id: 'night', label: 'Обережний ROI', title: 'Продаж не дорожче звичного денного максимуму і ще одна зміна ціни кожного ордера', value: (a) => overnightCheck(a, s).trade?.netRoi ?? null, render: (a) => <b className="pos">{fmtPct(overnightCheck(a, s).trade?.netRoi)}</b> },
    { id: 'nightCapital', label: 'Капітал', value: (a) => a.rec.trade?.requiredCapital ?? null, render: (a) => <Isk v={a.rec.trade?.requiredCapital} /> },
  ] : undefined, [f.overnight, s]);
  return (
    <>
      <PageHeader icon="discover" title="Пошук можливостей" lead="NEXORA переглядає весь ринок станції і показує, що можна вигідно перепродати." actions={<Segmented label="Режим пошуку" value={f.overnight ? 'night' : 'day'} options={[['day', 'Звичайний'], ['night', 'На ніч, 8–12 год']] as const} onChange={(m) => filterStore.set((x) => (m === 'night' ? overnightFilters(x, s) : { ...DEFAULT_FILTERS, category: x.category }))} />} />
      {f.overnight && (
        <div className="notice info">
          <p>Відбір для ордерів, які лишаються без нагляду на ніч. Предмет проходить, якщо ліквідний загалом і з обох боків, ціна стабільна, конкурентів небагато, а черга разом з вашим ордером менша за оцінений обсяг за {OVERNIGHT.hours} годин.</p>
          <p>Це не обіцянка виконання: ESI не дає ймовірностей, а ринок за ніч може змінитися.</p>
        </div>
      )}
      <Panel title="Умови пошуку" side={<button type="button" className="link" onClick={() => filterStore.set({ ...DEFAULT_FILTERS })}>Скинути</button>}>
        <div className="chips" role="group" aria-label="Категорія">
          {CATEGORIES.map((c) => <button key={c.id} type="button" aria-pressed={f.category === c.id} onClick={() => set('category')(c.id)}>{c.label}</button>)}
        </div>
        <div className="filters">
          <NumberInput label="Мін. чистий ROI" suffix="%" value={f.minRoi} onChange={set('minRoi')} max={1000} />
          <NumberInput label="Мін. обсяг на день" suffix="од." value={f.minDailyVolume} onChange={set('minDailyVolume')} />
          <NumberInput label="Мін. ордерів з боку" value={f.minOrders} onChange={set('minOrders')} whole max={1000} />
          <NumberInput label="Макс. ціна за од. (0 = без)" suffix="ISK" value={f.maxUnitPrice} onChange={set('maxUnitPrice')} />
          <NumberInput label="Макс. капітал (0 = без)" suffix="ISK" value={f.maxCapital} onChange={set('maxCapital')} />
          <NumberInput label="Макс. коливання (0 = без)" suffix="%" value={f.maxVolatility} onChange={set('maxVolatility')} max={1000} />
          <NumberInput label="Мін. оцінка" value={f.minScore} onChange={set('minScore')} max={100} whole />
          {s.budgetMode === 'manual'
            ? <NumberInput label="Торговий бюджет" suffix="ISK" value={raw.budget} onChange={(budget) => settingsStore.set((x) => ({ ...x, budget }))} />
            : <div className="field-static"><span>Торговий бюджет</span><b className="num"><Isk v={s.budget} /></b><small className="dim">{BUDGET_MODES.find(([m]) => m === s.budgetMode)?.[1]}, змінити в <a href="#/settings">налаштуваннях</a></small></div>}
          <Select label="Ліквідність" value={f.liquidity} options={LIQUIDITY} onChange={set('liquidity')} />
          <Select label="Ризик" value={f.risk} options={RISK} onChange={set('risk')} />
        </div>
        <div className="row">
          <button type="button" className="btn primary" disabled={running} onClick={() => void startDiscovery()}>Знайти можливості</button>
          {running && <button type="button" className="btn" onClick={cancelDiscovery}>Зупинити</button>}
          {!running && left > 0 && d.taken > 0 && <button type="button" className="btn" onClick={() => void continueDiscovery()}>Аналізувати ще ({fmtQty(left)} у черзі)</button>}
        </div>
        <Status />
      </Panel>
      <Panel icon="discover" title={`Можливості${list.length ? ` (${list.length})` : ''}`}>
        {list.length > 0 && <p className="dim">Широкий спред сам по собі не робить угоду доброю: оцінка враховує обсяг, стабільність, конкуренцію та історію цін. Прибуток потенційний.</p>}
        {list.length ? <ResultsTable list={list} {...(extra ? { extra } : {})} /> : (
          <Empty icon="discover">{running ? 'Шукаємо, перші результати з\'являться за кілька секунд.' : d.ids.length ? 'Жоден перевірений предмет не відповідає умовам. Послабте фільтри або проаналізуйте більше кандидатів.' : 'Запустіть пошук: програма сама перегляне весь ринок станції.'}</Empty>
        )}
      </Panel>
    </>
  );
}
