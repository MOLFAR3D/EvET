import { itemBreakEven, itemResult, type BasketItem } from '../core/basket';
import { sumIsk, type Mode } from '../core/finance';
import { fmtPct, fmtPrice } from '../core/format';
import type { Settings } from '../core/settings';
import { Isk, NumberInput, Select, RoiTerm } from './components';

export const BUY_MODES: [Mode, string][] = [['passive', 'Ордер купівлі'], ['immediate', 'Миттєва купівля']];
export const SELL_MODES: [Mode, string][] = [['passive', 'Ордер продажу'], ['immediate', 'Миттєвий продаж']];

type Patch = (p: Partial<BasketItem>) => void;

export function MainFields({ item, onChange }: { item: BasketItem; onChange: Patch }) {
  return (
    <>
      <NumberInput label="Ціна купівлі" suffix="ISK" price min={0.01} value={item.buyPrice} onChange={(buyPrice) => onChange({ buyPrice })} />
      <NumberInput label="Ціна продажу" suffix="ISK" price min={0.01} value={item.sellPrice} onChange={(sellPrice) => onChange({ sellPrice })} />
      <NumberInput label="Кількість" suffix="од." whole min={1} max={1e12} value={item.qty} onChange={(qty) => onChange({ qty })} />
    </>
  );
}

export function ModeFields({ item, onChange }: { item: BasketItem; onChange: Patch }) {
  return (
    <>
      <Select label="Спосіб купівлі" value={item.buyMode} options={BUY_MODES} onChange={(buyMode) => onChange({ buyMode })} />
      <Select label="Спосіб продажу" value={item.sellMode} options={SELL_MODES} onChange={(sellMode) => onChange({ sellMode })} />
    </>
  );
}

export function FeeFields({ item, onChange }: { item: BasketItem; onChange: Patch }) {
  const fee = (k: keyof BasketItem['fees']) => (v: number) => onChange({ fees: { ...item.fees, [k]: v } });
  return (
    <>
      <NumberInput label="Брокер купівлі" suffix="%" max={50} value={item.fees.buyBroker} onChange={fee('buyBroker')} />
      <NumberInput label="Брокер продажу" suffix="%" max={50} value={item.fees.sellBroker} onChange={fee('sellBroker')} />
      <NumberInput label="Податок з продажу" suffix="%" max={50} value={item.fees.salesTax} onChange={fee('salesTax')} />
      <NumberInput label="Додаткові витрати" suffix="ISK" value={item.additionalCosts} onChange={(additionalCosts) => onChange({ additionalCosts })} />
    </>
  );
}

export function ResultLines({ item, settings }: { item: BasketItem; settings: Settings }) {
  const r = itemResult(item, settings);
  return (
    <dl className="lines big" aria-live="polite">
      <div><dt>Потрібний капітал</dt><dd><Isk v={r.requiredCapital} /></dd></div>
      <div><dt>Вартість купівлі з комісією</dt><dd><Isk v={r.acquisitionCost} /></dd></div>
      <div><dt>Виручка до комісій</dt><dd><Isk v={r.grossRevenue} /></dd></div>
      <div><dt>Чиста виручка</dt><dd><Isk v={r.netRevenue} /></dd></div>
      <div><dt>Комісії брокера</dt><dd><Isk v={sumIsk([r.buyBrokerFee, r.sellBrokerFee])} /></dd></div>
      <div><dt>Податок з продажу</dt><dd><Isk v={r.salesTax} /></dd></div>
      {r.relistCost > 0 && <div><dt>Перевиставлення</dt><dd><Isk v={r.relistCost} /></dd></div>}
      <div className="sum"><dt>Прибуток за одиницю</dt><dd className={r.netProfit < 0 ? 'neg' : 'pos'}>{fmtPrice(Math.round(r.netProfitPerUnit * 100) / 100)}</dd></div>
      <div className="sum"><dt>Потенційний чистий прибуток</dt><dd><Isk v={r.netProfit} signed /></dd></div>
      <div><dt>Чистий <RoiTerm /></dt><dd className={r.netRoi < 0 ? 'neg' : 'pos'}>{fmtPct(r.netRoi, 2)}</dd></div>
      <div><dt>Беззбиткова ціна продажу</dt><dd>{fmtPrice(itemBreakEven(item, settings))}</dd></div>
    </dl>
  );
}
