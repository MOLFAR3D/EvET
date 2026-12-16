import { useMemo, useState } from 'react';
import { optimize, type Allocation } from '../../core/allocate';
import { basketNotices, basketTotals, itemBreakEven, itemNotices, itemResult, type BasketItem } from '../../core/basket';
import { fmtPct, fmtPrice, fmtQty } from '../../core/format';
import { experimentFromBasket } from '../../core/journal';
import { basketStore, batch, cancelBatch, clock, go, journalStore, runBatch, tradeSettingsStore, toast, useAnalyses } from '../../state/app';
import { useStore } from '../../state/store';
import { Confirm, Dialog, Empty, FlagList, FreshBadge, Isk, ItemLink, NumberInput, Panel, Progress, Stat, RoiTerm, PageHeader } from '../components';
import { legacySpec, planSource } from '../ExportDialog';
import { usePageExport } from '../AiExport';
import { FeeFields, MainFields, ModeFields } from '../TradeFields';

function OptimizerDialog({ proposal, items, onClose }: { proposal: Allocation; items: BasketItem[]; onClose: () => void }) {
  const s = useStore(tradeSettingsStore);
  const [qty, setQty] = useState(() => new Map(proposal.lines.map((l) => [l.typeId, l.qty])));
  const [removeZero, setRemoveZero] = useState(true);
  const next = items.map((i) => ({ ...i, qty: qty.get(i.typeId) ?? i.qty }));
  // Exactly what the button will save, so the totals below never differ from the result.
  const applied = removeZero ? next.filter((i) => i.qty > 0) : next.map((i, n) => (i.qty > 0 ? i : items[n]!));
  const t = basketTotals(applied, s);
  const zero = next.filter((i) => i.qty === 0).length;
  const over = t.remaining < -0.005;
  return (
    <Dialog wide title="Пропозиція розподілу бюджету" onClose={onClose} footer={
      <>
        <button type="button" className="btn" onClick={onClose}>Відхилити</button>
        <button type="button" className="btn primary" disabled={over || zero === next.length} onClick={() => {
          basketStore.set(applied);
          toast('Розподіл застосовано');
          onClose();
        }}>Застосувати до кошика</button>
      </>
    }>
      <p className="dim">Розподіл враховує ROI, оцінку, ризик, обсяг регіону, ліміт на предмет і слоти. Кошик не зміниться, поки ви не підтвердите. Кількості можна виправити.</p>
      <div className="table-scroll">
        <table className="grid">
          <thead><tr><th>Предмет</th><th>Було</th><th>Пропозиція</th><th>Капітал</th><th>Прибуток</th><th>Пояснення</th></tr></thead>
          <tbody>
            {proposal.lines.map((l, i) => {
              const r = itemResult(next[i]!, s);
              return (
                <tr key={l.typeId}>
                  <th>{l.name}</th><td>{fmtQty(l.currentQty)}</td>
                  <td><NumberInput ariaLabel={`Кількість: ${l.name}`} whole min={0} max={1e12} value={qty.get(l.typeId)!} onChange={(v) => setQty((m) => new Map(m).set(l.typeId, v))} /></td>
                  <td><Isk v={r.requiredCapital} /></td><td><Isk v={r.netProfit} signed /></td><td className="wrap-cell">{l.reason}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <dl className="stats compact">
        <Stat label="Капітал"><Isk v={t.requiredCapital} /></Stat>
        <Stat label="Залишок" tone={over ? 'neg' : undefined}><Isk v={t.remaining} /></Stat>
        <Stat label="Потенційний прибуток"><Isk v={t.netProfit} signed /></Stat>
        <Stat label={<RoiTerm />}>{fmtPct(t.roi)}</Stat>
      </dl>
      {over && <p className="notice danger">Кількості перевищують бюджет. Зменште їх, щоб застосувати.</p>}
      {zero > 0 && <label className="check"><input type="checkbox" checked={removeZero} onChange={(e) => setRemoveZero(e.target.checked)} /> Прибрати з кошика предмети з нульовою часткою ({zero}). Без позначки вони лишаться зі старою кількістю.</label>}
    </Dialog>
  );
}

export function Basket() {
  const items = useStore(basketStore);
  const s = useStore(tradeSettingsStore);
  const b = useStore(batch);
  const now = useStore(clock);
  const ids = useMemo(() => items.map((i) => i.typeId), [items]);
  const analyses = useAnalyses(ids);
  usePageExport(items.length ? legacySpec(planSource(items), { id: 'basket', title: 'Торговий кошик і оптимізатор бюджету' }, "Проаналізуй цей торговий план NEXORA. Перевір розподіл капіталу, комісії, перевиставлення й потенційний прибуток кожної позиції, знайди надмірну концентрацію, неліквідні позиції й кращий розподіл бюджету.") : null);
  const [open, setOpen] = useState<number | null>(null);
  const [proposal, setProposal] = useState<Allocation | null>(null);
  const [clear, setClear] = useState(false);
  const t = basketTotals(items, s);
  const running = b.running && b.owner === 'basket';
  const update = (id: number, p: Partial<BasketItem>) => basketStore.set((l) => l.map((i) => (i.typeId === id ? { ...i, ...p } : i)));
  const saveToJournal = () => {
    const e = experimentFromBasket(items, s, '', Date.now());
    journalStore.set((l) => [e, ...l]);
    toast('Кошик збережено в журналі');
    go('journal', e.id);
  };

  const head = <PageHeader icon="basket" title="Торговий кошик" lead="Ваш план закупівлі: що, скільки і за якою ціною, в межах бюджету." />;
  if (!items.length) return <>{head}<Panel><Empty icon="basket" title="Кошик порожній" action={<><a className="btn primary" href="#/discover">Знайти можливості</a><a className="btn" href="#/scanner">Сканер ринку</a></>}><p>Додайте предмети з пошуку можливостей або сканера. Тут NEXORA порахує капітал, комісії й потенційний прибуток плану.</p></Empty></Panel></>;
  return (
    <>
      {head}
      <Panel icon="basket" title="Підсумок плану">
        <dl className="stats">
          <Stat label="Потрібний капітал" note={`${fmtPct(s.budget ? (t.requiredCapital / s.budget) * 100 : 0, 0)} бюджету`}><Isk v={t.requiredCapital} /></Stat>
          <Stat label="Залишок бюджету" tone={t.remaining < 0 ? 'neg' : undefined}><Isk v={t.remaining} /></Stat>
          <Stat label="Потенційний прибуток" note={`ROI портфеля ${fmtPct(t.roi)}`}><Isk v={t.netProfit} signed /></Stat>
          <Stat label="Чиста виручка" note={<>до комісій <Isk v={t.grossRevenue} /></>}><Isk v={t.netRevenue} /></Stat>
          <Stat label="Комісії брокера" note={<>податок <Isk v={t.salesTax} /></>}><Isk v={t.brokerFees} /></Stat>
          <Stat label="Вартість купівлі" note="з комісією купівлі"><Isk v={t.acquisitionCost} /></Stat>
          <Stat label="Ордери" note={`купівля ${t.buyOrders}, продаж ${t.sellOrders}, слотів ${s.orderSlots}`}>{t.items} {t.items === 1 ? 'предмет' : 'предм.'}</Stat>
          <Stat label="Найбільша позиція" note="частка плану">{fmtPct(t.concentration, 0)}</Stat>
        </dl>
        <div className="alloc" role="img" aria-label="Частка бюджету за предметами">
          {items.map((i) => {
            const share = s.budget ? (itemResult(i, s).requiredCapital / Math.max(s.budget, t.requiredCapital)) * 100 : 0;
            return <i key={i.typeId} style={{ width: `${share}%` }} title={`${i.name}: ${fmtPct(share)}`}>{share > 9 && <span>{i.name}</span>}</i>;
          })}
        </div>
        {basketNotices(items, s).length > 0 && <FlagList flags={basketNotices(items, s)} />}
        {running && <Progress done={b.done} total={b.total} label={`Оновлено ${b.done} з ${b.total}`} />}
        <div className="row wrap">
          <a className="btn primary" href="#/orders">Генерувати ордери</a>
          <button type="button" className="btn" onClick={() => setProposal(optimize(items, analyses, s))}>Оптимізувати бюджет</button>
          <button type="button" className="btn" onClick={() => (running ? cancelBatch() : void runBatch(ids, 'basket'))}>{running ? 'Зупинити' : 'Оновити ринок'}</button>
          <button type="button" className="btn" onClick={saveToJournal}>Зберегти в журнал</button>
          <button type="button" className="btn ghost" onClick={() => setClear(true)}>Очистити кошик</button>
        </div>
      </Panel>
      <ul className="trades">
        {items.map((i) => {
          const r = itemResult(i, s);
          const a = analyses.get(i.typeId) ?? null;
          const notices = itemNotices(i, s, a);
          return (
            <li key={i.typeId} className="panel trade">
              <div className="trade-head">
                <ItemLink id={i.typeId} name={i.name} />
                {a && <FreshBadge a={a} now={now} />}
                <span className="grow" />
                <button type="button" className="btn small" aria-expanded={open === i.typeId} onClick={() => setOpen(open === i.typeId ? null : i.typeId)}>Комісії</button>
                <a className="btn small" href={`#/builder/${i.typeId}`}>Конструктор</a>
                <button type="button" className="btn small" aria-label={`Прибрати з кошика: ${i.name}`} onClick={() => basketStore.set((l) => l.filter((x) => x.typeId !== i.typeId))}>✕</button>
              </div>
              <div className="trade-body">
                <div className="fields five"><MainFields item={i} onChange={(p) => update(i.typeId, p)} /><ModeFields item={i} onChange={(p) => update(i.typeId, p)} /></div>
                <dl className="trade-result">
                  <Stat label="Капітал" note={`${fmtPct(s.budget ? (r.requiredCapital / s.budget) * 100 : 0)} бюджету`}><Isk v={r.requiredCapital} /></Stat>
                  <Stat label="Прибуток" note={`беззбитк. ${fmtPrice(itemBreakEven(i, s))}`}><Isk v={r.netProfit} signed /></Stat>
                  <Stat label={<RoiTerm />} tone={r.netRoi < 0 ? 'neg' : 'pos'}>{fmtPct(r.netRoi)}</Stat>
                </dl>
              </div>
              {open === i.typeId && <div className="fields"><FeeFields item={i} onChange={(p) => update(i.typeId, p)} /></div>}
              {notices.length > 0 && <FlagList flags={notices} />}
            </li>
          );
        })}
      </ul>
      {proposal && <OptimizerDialog proposal={proposal} items={items} onClose={() => setProposal(null)} />}
      {clear && <Confirm title="Очистити кошик?" confirm="Очистити" danger onClose={() => setClear(false)} onConfirm={() => basketStore.set([])}><p>З кошика зникнуть усі предмети ({items.length}). Журнал і черга ордерів не зміняться.</p></Confirm>}
    </>
  );
}
