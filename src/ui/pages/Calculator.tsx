import { breakEvenSellPrice, computeTrade, maxAffordableQty, maxBuyPrice, sellPriceForRoi, type TradeInput } from '../../core/finance';
import { fmtPct, fmtPrice, fmtQty } from '../../core/format';
import { plainNumber } from '../../core/orderGen';
import { settingsStore } from '../../state/app';
import { createStore, useStore } from '../../state/store';
import { CopyButton, Isk, NumberInput, Panel, Select, RoiTerm } from '../components';
import { BUY_MODES, SELL_MODES } from '../TradeFields';

const draft = createStore<{ t: TradeInput & { additionalCosts: number; relist: NonNullable<TradeInput['relist']> }; target: number; budget: number } | null>(null);

export function Calculator() {
  const s = useStore(settingsStore);
  const d = useStore(draft) ?? {
    t: { buyPrice: 1_000_000, sellPrice: 1_200_000, qty: 10, buyMode: 'passive', sellMode: 'passive', fees: s.fees, additionalCosts: 0, relist: s.relist }, target: s.preferredRoi, budget: s.budget,
  };
  const { t } = d;
  const set = (p: Partial<typeof t>) => draft.set({ ...d, t: { ...t, ...p } });
  const r = computeTrade(t);
  const even = breakEvenSellPrice(t);
  const forRoi = sellPriceForRoi(t, d.target);
  const maxBuy = maxBuyPrice(t, d.target);
  const afford = maxAffordableQty(t, d.budget);
  return (
    <>
      <h1>Калькулятор</h1>
      <div className="split">
        <Panel title="Угода" side={<button type="button" className="link" onClick={() => draft.set(null)}>Скинути</button>}>
          <div className="fields">
            <NumberInput label="Ціна купівлі" suffix="ISK" price min={0.01} value={t.buyPrice} onChange={(buyPrice) => set({ buyPrice })} />
            <NumberInput label="Ціна продажу" suffix="ISK" price min={0.01} value={t.sellPrice} onChange={(sellPrice) => set({ sellPrice })} />
            <NumberInput label="Кількість" suffix="од." whole min={1} max={1e12} value={t.qty} onChange={(qty) => set({ qty })} />
            <Select label="Спосіб купівлі" value={t.buyMode} options={BUY_MODES} onChange={(buyMode) => set({ buyMode })} />
            <Select label="Спосіб продажу" value={t.sellMode} options={SELL_MODES} onChange={(sellMode) => set({ sellMode })} />
            <NumberInput label="Додаткові витрати" suffix="ISK" value={t.additionalCosts} onChange={(additionalCosts) => set({ additionalCosts })} />
          </div>
          <h3>Комісії</h3>
          <div className="fields">
            <NumberInput label="Брокер купівлі" suffix="%" max={50} value={t.fees.buyBroker} onChange={(buyBroker) => set({ fees: { ...t.fees, buyBroker } })} />
            <NumberInput label="Брокер продажу" suffix="%" max={50} value={t.fees.sellBroker} onChange={(sellBroker) => set({ fees: { ...t.fees, sellBroker } })} />
            <NumberInput label="Податок з продажу" suffix="%" max={50} value={t.fees.salesTax} onChange={(salesTax) => set({ fees: { ...t.fees, salesTax } })} />
            <NumberInput label="Змін ціни купівлі" whole max={100} value={t.relist.buyTimes} onChange={(buyTimes) => set({ relist: { ...t.relist, buyTimes } })} />
            <NumberInput label="Змін ціни продажу" whole max={100} value={t.relist.sellTimes} onChange={(sellTimes) => set({ relist: { ...t.relist, sellTimes } })} />
          </div>
          <p className="dim">Брокер бере комісію лише за виставлені ордери, щонайменше 100 ISK. Миттєві угоди комісії брокера не мають, а податок платить продавець завжди.</p>
        </Panel>
        <Panel title="Результат">
          <dl className="lines big" aria-live="polite">
            <div><dt>Купівля без комісії</dt><dd>{fmtPrice(r.grossPurchase)}</dd></div>
            <div><dt>Комісія брокера за купівлю</dt><dd>{fmtPrice(r.buyBrokerFee)}</dd></div>
            <div className="sum"><dt>Потрібний капітал</dt><dd>{fmtPrice(r.requiredCapital)}</dd></div>
            <div><dt>Виручка до комісій</dt><dd>{fmtPrice(r.grossRevenue)}</dd></div>
            <div><dt>Комісія брокера за продаж</dt><dd>{fmtPrice(r.sellBrokerFee)}</dd></div>
            <div><dt>Податок з продажу</dt><dd>{fmtPrice(r.salesTax)}</dd></div>
            {r.relistCost > 0 && <div><dt>Перевиставлення</dt><dd>{fmtPrice(r.relistCost)}</dd></div>}
            <div className="sum"><dt>Чиста виручка</dt><dd>{fmtPrice(r.netRevenue)}</dd></div>
            <div className="sum"><dt>Чистий прибуток</dt><dd><Isk v={r.netProfit} signed /></dd></div>
            <div><dt>За одиницю</dt><dd>{fmtPrice(Math.round(r.netProfitPerUnit * 100) / 100)}</dd></div>
            <div className="sum"><dt>Чистий <RoiTerm /></dt><dd className={r.netRoi < 0 ? 'neg' : 'pos'}>{fmtPct(r.netRoi, 2)}</dd></div>
          </dl>
        </Panel>
      </div>
      <Panel title="Зворотні розрахунки">
        <div className="fields">
          <NumberInput label="Цільовий ROI" suffix="%" max={1000} value={d.target} onChange={(target) => draft.set({ ...d, target })} />
          <NumberInput label="Бюджет" suffix="ISK" value={d.budget} onChange={(budget) => draft.set({ ...d, budget })} />
        </div>
        <dl className="lines">
          {([
            ['Беззбиткова ціна продажу', even, (v: number) => set({ sellPrice: v })],
            [`Ціна продажу для ROI ${fmtPct(d.target)}`, forRoi, (v: number) => set({ sellPrice: v })],
            [`Найвища ціна купівлі для ROI ${fmtPct(d.target)}`, maxBuy, (v: number) => set({ buyPrice: v })],
          ] as const).map(([label, p, use]) => (
            <div key={label}><dt>{label}</dt><dd>{p ? <>{fmtPrice(p.valid)} <CopyButton className="tiny" text={plainNumber(p.valid)}>копія</CopyButton> <button type="button" className="btn tiny" onClick={() => use(p.valid)}>підставити</button></> : 'неможливо'}</dd></div>
          ))}
          <div><dt>Найбільша кількість за бюджетом</dt><dd>{fmtQty(afford)} {afford > 0 && <button type="button" className="btn tiny" onClick={() => set({ qty: afford })}>підставити</button>}</dd></div>
        </dl>
        <p className="dim">Ціни вже округлено до кроку, який приймає ринок EVE (4 значущі цифри).</p>
      </Panel>
    </>
  );
}
