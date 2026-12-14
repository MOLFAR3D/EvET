import { useEffect, useMemo } from 'react';
import { fmtAge, fmtPrice, fmtQty } from '../../core/format';
import { totalLoot, valueLoot, type LootRow } from '../../core/loot';
import { parseItemList, type ParseResult } from '../../core/parseList';
import { batch, cancelBatch, clock, currentHub, loadPrices, lootText, marketStore, sde, settingsStore, showCached, toast, type MarketInput } from '../../state/app';
import { useStore } from '../../state/store';
import { Empty, FlagList, Isk, ItemLink, ItemSearch, LiquidityBadge, Panel, Progress, Stat } from '../components';
import { ParseReport } from './Scanner';

const MAX_ITEMS = 300;
/** A copied blueprint shares its name with the original, whose price would be wrong for the copy. */
const isBlueprint = (name: string) => / Blueprint$/.test(name);

export interface LootView {
  parsed: ParseResult;
  blueprints: string[];
  ids: number[];
  rows: LootRow[];
}

export function lootView(text: string, data: ReadonlyMap<number, MarketInput>, settings = settingsStore.get()): LootView {
  const parsed = parseItemList(text, (n) => sde().find(n));
  const items = parsed.items.filter((i) => !isBlueprint(i.type.name));
  const rows = items.map(({ type, qty }) => {
    const d = data.get(type.id);
    return valueLoot({ typeId: type.id, name: type.name, qty: qty ?? 1, volume: type.volume, book: d?.book ?? null, history: d?.history ?? null }, settings);
  }).sort((a, b) => (b.netNow ?? b.netOrder ?? -1) - (a.netNow ?? a.netOrder ?? -1));
  return { parsed, blueprints: parsed.items.filter((i) => isBlueprint(i.type.name)).map((i) => i.type.name), ids: items.map((i) => i.type.id), rows };
}

export function Loot() {
  const text = useStore(lootText);
  const data = useStore(marketStore);
  const settings = useStore(settingsStore);
  const b = useStore(batch);
  const now = useStore(clock);
  const { parsed, blueprints, ids, rows } = useMemo(() => lootView(text, data, settings), [text, data, settings]);
  const total = totalLoot(rows);
  const running = b.running && b.owner === 'loot';
  const key = ids.join();
  useEffect(() => void showCached(ids), [key]);
  const oldest = Math.min(...ids.map((id) => data.get(id)?.book.lastModified ?? Infinity));
  const load = () => {
    if (!ids.length) return toast('У списку немає відомих предметів', 'error');
    if (ids.length > MAX_ITEMS) return toast(`За раз можна оцінити до ${MAX_ITEMS} різних предметів, у списку ${ids.length}.`, 'error');
    void loadPrices(ids, 'loot');
  };
  return (
    <>
      <div className="split">
        <Panel title="Здобич" side={<button type="button" className="link" disabled={!text} onClick={() => lootText.set('')}>Очистити</button>}>
          <textarea className="scan-input" rows={8} spellCheck={false} aria-label="Здобич, по одному предмету в рядку" placeholder={'Intact Armor Plates 3\nPower Circuit\t12\n5x Tripped Power Circuit'} value={text} onChange={(e) => lootText.set(e.target.value)} />
          <div className="toolbar">
            <button type="button" className="btn primary" disabled={!ids.length && !running} onClick={() => (running ? cancelBatch() : load())}>{running ? 'Зупинити' : `Оцінити за ринком ${currentHub().short}`}</button>
            <ItemSearch placeholder="Додати предмет" onPick={(t) => lootText.set((x) => `${x.trimEnd()}${x.trim() ? '\n' : ''}${t.name} 1`)} />
          </div>
          {running && <Progress done={b.done} total={b.total} label={`Завантажено ${b.done} з ${b.total}`} />}
          <p className="dim">Виділіть вміст трюму в грі, Ctrl+C і вставте сюди. Список із російського клієнта теж розпізнається.</p>
          {text.trim() && <ParseReport parsed={parsed} />}
          {blueprints.length > 0 && <p className="notice info">Креслення не оцінено: {blueprints.join(', ')}. Копії продаються контрактами, а ринкова ціна стосується лише оригіналів.</p>}
        </Panel>
        <Panel title="Вартість" side={Number.isFinite(oldest) && <span className="dim">ордери {fmtAge(now - oldest)}</span>}>
          {rows.length === 0 || total.noData === rows.length ? <Empty>{rows.length ? 'Ціни ще не завантажено.' : 'Вставте список, щоб побачити вартість.'}</Empty> : (
            <>
              <dl className="stats">
                <Stat label="Чистими зараз" tone="accent" note={`до податку ${fmtPrice(total.grossNow)}`}><Isk v={total.netNow} /></Stat>
                <Stat label="Чистими через ордери" note={`до комісій ${fmtPrice(total.grossOrder)}`}><Isk v={total.netOrder} /></Stat>
                <Stat label="Об'єм" note={`${fmtPrice(total.volume > 0 ? total.netNow / total.volume : null)} ISK/м³`}>{fmtQty(total.volume)} м³</Stat>
              </dl>
              {(total.noData > 0 || total.noBuyers > 0 || total.noSellers > 0) && (
                <p className="notice warn">До суми не ввійшло: {[total.noData > 0 && `без даних ${total.noData}`, total.noBuyers > 0 && `без покупців ${total.noBuyers} (сума «зараз»)`, total.noSellers > 0 && `без ціни продажу ${total.noSellers} (сума «через ордери»)`].filter(Boolean).join(', ')}.</p>
              )}
              <p className="dim">«Зараз» це продаж у наявні ордери купівлі з урахуванням глибини та податку {settings.fees.salesTax}%. «Через ордери» це оцінка за поточною найкращою ціною продажу, без гарантії, що ордер виконається.</p>
            </>
          )}
        </Panel>
      </div>
      {rows.length > 0 && (
        <Panel title="Предмети">
          <div className="table-scroll">
            <table className="grid">
              <thead><tr><th>Предмет</th><th>Кількість</th><th>Чистими зараз</th><th>Через ордер</th><th>Беруть поруч із ціною</th><th>Ліквідність</th><th className="wrap-cell">Увага</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.typeId}>
                    <th scope="row"><ItemLink id={r.typeId} name={r.name} /></th><td>{fmtQty(r.qty)}</td><td><Isk v={r.netNow} /></td><td><Isk v={r.netOrder} /></td><td>{data.has(r.typeId) ? fmtQty(r.relevantUnits) : '—'}</td>
                    <td><LiquidityBadge v={r.liquidity} /></td><td className="wrap-cell">{r.warnings.length > 0 && <FlagList flags={r.warnings.map((t) => ({ severity: 'warn', text: t }))} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </>
  );
}
