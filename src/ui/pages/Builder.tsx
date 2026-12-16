import { useEffect, useMemo, useState } from 'react';
import { basketTotals, itemFromAnalysis, itemNotices, tradeInput, type BasketItem } from '../../core/basket';
import { maxAffordableQty } from '../../core/finance';
import { fmtPrice, fmtQty } from '../../core/format';
import { plainNumber } from '../../core/orderGen';
import { basketStore, clock, go, loadItem, putInBasket, sde, tradeSettingsStore, toast, useAnalyses } from '../../state/app';
import { createStore, useStore } from '../../state/store';
import { CopyButton, Empty, FlagList, FreshBadge, ItemIcon, ItemLink, ItemSearch, Panel, PageHeader } from '../components';
import { FeeFields, MainFields, ModeFields, ResultLines } from '../TradeFields';
import { legacySpec, planSource } from '../ExportDialog';
import { usePageExport } from '../AiExport';

/** Unsaved work survives a visit to another page. */
const drafts = createStore<ReadonlyMap<number, BasketItem>>(new Map());

export function Builder({ arg }: { arg: string }) {
  const id = Number(arg);
  const type = sde().types.get(id);
  const ids = useMemo(() => [id], [id]);
  const a = useAnalyses(ids).get(id) ?? null;
  const s = useStore(tradeSettingsStore);
  const basket = useStore(basketStore);
  const now = useStore(clock);
  const draft = useStore(drafts).get(id);
  const saved = basket.find((i) => i.typeId === id);
  const [error, setError] = useState<string | null>(null);
  const [showFees, setShowFees] = useState(false);

  useEffect(() => {
    if (!type) return;
    const c = new AbortController();
    setError(null);
    loadItem(id, c.signal).catch((e: Error) => c.signal.aborted || setError(e.message));
    return () => c.abort();
  }, [id, type, s.stationId]);

  const item = draft ?? saved ?? (a && type ? itemFromAnalysis(a, type.name, s, 0) : null);
  const update = (p: Partial<BasketItem>) => item && drafts.set((m) => new Map(m).set(id, { ...item, ...p }));

  const others = basket.filter((i) => i.typeId !== id);
  const free = Math.max(0, s.budget - basketTotals(others, s).requiredCapital);
  const max = item ? maxAffordableQty(tradeInput(item, s), free) : 0;
  usePageExport(item ? legacySpec(planSource([item]), { id: 'order-builder', title: `Конструктор ордера: ${item.name}` }, 'Перевір цей ордер NEXORA: ціни купівлі й продажу, кількість, комісії, перевиставлення й потенційний прибуток. Скажи, чи розумні ціни відносно ринку й ліквідності, і що змінити. Ордер виставляє гравець вручну.', draft ? ['Чернетка ще не збережена в кошику.'] : []) : null);
  const invalid = item ? itemNotices(item, s, a).filter((n) => n.text.startsWith('Клієнт не прийме') || n.text.startsWith('Кількість')) : [];

  const save = () => {
    if (!item) return;
    putInBasket({ ...item, addedAt: saved?.addedAt || Date.now() });
    drafts.set((m) => {
      const next = new Map(m);
      next.delete(id);
      return next;
    });
    toast(saved ? `${item.name}: зміни збережено в кошику` : `${item.name} додано до кошика`);
  };

  return (
    <>
      <PageHeader icon="builder" title="Конструктор ордерів" lead="Підберіть ціну й кількість для кожного предмета кошика та скопіюйте ціну в гру." />
      <div className="split builder">
        <Panel title="Предмети">
          <ItemSearch placeholder="Вибрати предмет" onPick={(t) => go('builder', t.id)} />
          {basket.length > 0 ? <ul className="pick-list">{basket.map((i) => <li key={i.typeId} className={i.typeId === id ? 'current' : ''}><a href={`#/builder/${i.typeId}`}><ItemIcon id={i.typeId} /><span>{i.name}</span><span className="num dim">{fmtQty(i.qty)}</span></a></li>)}</ul>
            : <p className="dim">Кошик порожній. Знайдіть предмет за назвою або додайте його зі сканера.</p>}
        </Panel>
        {!type ? <Panel><Empty icon="builder" title="Виберіть предмет"><p>Виберіть предмет з кошика ліворуч або знайдіть його за назвою.</p></Empty></Panel> : !item ? <Panel><Empty>{error ?? 'Завантажуємо ринок.'}</Empty></Panel> : (
          <Panel title={<ItemLink id={id} name={type.name} />} side={a && <FreshBadge a={a} now={now} />}>
            {error && <p className="notice warn">{error}</p>}
            <div className="builder-cols">
              <div>
                <div className="fields"><MainFields item={item} onChange={update} /><ModeFields item={item} onChange={update} /></div>
                <div className="row wrap">
                  <button type="button" className="btn small" disabled={a?.rec.buyPrice == null || a.rec.sellPrice == null} onClick={() => update({ buyPrice: a!.rec.buyPrice!, sellPrice: a!.rec.sellPrice! })}>Рекомендована ціна</button>
                  <button type="button" className="btn small" disabled={max < 1} onClick={() => update({ qty: max })}>Максимальна кількість за бюджетом ({fmtQty(max)})</button>
                </div>
                <p className="dim">Рекомендовано: купівля {fmtPrice(a?.rec.buyPrice)}, продаж {fmtPrice(a?.rec.sellPrice)}, кількість {a?.rec.qty ? fmtQty(a.rec.qty) : 'не радимо'}. Найкраща купівля зараз {fmtPrice(a?.bestBuy)}, найдешевший продаж {fmtPrice(a?.bestSell)}.</p>
                <button type="button" className="link" aria-expanded={showFees} onClick={() => setShowFees(!showFees)}>{showFees ? 'Сховати комісії' : 'Комісії та додаткові витрати'}</button>
                {showFees && <div className="fields"><FeeFields item={item} onChange={update} /></div>}
                <FlagList flags={itemNotices(item, s, a)} />
              </div>
              <div>
                <ResultLines item={item} settings={s} />
                <div className="row wrap">
                  <button type="button" className="btn primary" disabled={invalid.length > 0} onClick={save}>{saved ? 'Зберегти в кошику' : 'До торгового кошика'}</button>
                  {(draft || saved) && <button type="button" className="btn ghost" disabled={!draft} onClick={() => drafts.set((m) => { const n = new Map(m); n.delete(id); return n; })}>Відкинути зміни</button>}
                </div>
                <h3>Буфер обміну</h3>
                <div className="row wrap">
                  <CopyButton className="small" text={item.name}>Копіювати назву</CopyButton>
                  <CopyButton className="small" text={String(item.qty)}>Копіювати кількість</CopyButton>
                  <CopyButton className="small" text={plainNumber(item.buyPrice)}>Копіювати ціну купівлі</CopyButton>
                  <CopyButton className="small" text={plainNumber(item.sellPrice)}>Копіювати ціну продажу</CopyButton>
                </div>
              </div>
            </div>
          </Panel>
        )}
      </div>
    </>
  );
}
