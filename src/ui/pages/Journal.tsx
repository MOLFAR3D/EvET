import { useMemo, useState } from 'react';
import { fmtDateTime, fmtDuration, fmtPct, fmtPrice, fmtQty } from '../../core/format';
import {
  canRemoveFill, experimentFromBasket, fillError, newId, suggestedFees, summarizeJournal, summarizeTrade, TRADE_STATUS_LABELS,
  type Experiment, type Fill, type FillKind, type Trade, type TradeStatus,
} from '../../core/journal';
import { basketStore, go, journalStore, settingsStore, toast } from '../../state/app';
import { useStore } from '../../state/store';
import { accountsStore, activeStore, characterStore } from '../../state/capsuleer';
import { useLedger } from '../../state/ledger';
import { CONFIDENCE_LABELS, TRADE_STATUS_HINTS, TRADE_STATUS_LABELS as LIFE_LABELS, tradeKey } from '../../core/ledger';
import { lineValue, perUnit, sumIsk } from '../../core/finance';
import type { TradeCycle } from '../../core/ledger';
import { Badge, Confirm, Dialog, Empty, Isk, ItemLink, NumberInput, Panel, Segmented, Select, Stat, PageHeader } from '../components';
import { journalSource, legacySpec } from '../ExportDialog';
import { usePageExport } from '../AiExport';

const TONE: Record<TradeStatus, 'dim' | 'info' | 'ok' | 'bad'> = { planned: 'dim', active: 'info', completed: 'ok', cancelled: 'bad' };
const KIND: [FillKind, string][] = [['buy', 'Купівля'], ['sell', 'Продаж'], ['cost', 'Витрати']];
const KIND_LABEL = Object.fromEntries(KIND) as Record<FillKind, string>;
const cents = (n: number) => Math.round(n * 100) / 100;

const localTime = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

const editExperiment = (id: string, f: (e: Experiment) => Experiment) => journalStore.set((l) => l.map((e) => (e.id === id ? f(e) : e)));
const editTrade = (exp: string, id: string, p: Partial<Trade>) => editExperiment(exp, (e) => ({ ...e, trades: e.trades.map((t) => (t.id === id ? { ...t, ...p } : t)) }));

function FillDialog({ exp, trade, fill, onClose }: { exp: string; trade: Trade; fill: Fill | null; onClose: () => void }) {
  const sum = summarizeTrade(trade);
  const nextKind: FillKind = sum.boughtQty >= trade.plannedQty || trade.closed ? 'sell' : 'buy';
  const start = (kind: FillKind) => {
    if (kind === 'cost') return { qty: 0, price: 0, fees: 0 };
    const qty = Math.max(1, kind === 'buy' ? trade.plannedQty - sum.boughtQty : sum.inventory);
    const price = kind === 'buy' ? trade.plannedBuy : trade.plannedSell;
    return { qty, price, fees: suggestedFees(trade, kind, qty, price) };
  };
  const [f, setF] = useState<Omit<Fill, 'id'>>(() => fill ?? { kind: nextKind, at: Date.now(), ...start(nextKind) });
  // Once the player types the fee it is theirs, the estimate stops replacing it.
  const [ownFees, setOwnFees] = useState(!!fill);
  const change = (p: Partial<Omit<Fill, 'id'>>) => setF((x) => {
    const n = { ...x, ...p };
    return ownFees || n.kind === 'cost' || 'fees' in p ? n : { ...n, fees: suggestedFees(trade, n.kind, n.qty, n.price) };
  });
  const error = fillError(trade, f, fill?.id);
  const save = () => {
    const saved: Fill = { ...f, id: fill?.id ?? newId() };
    editTrade(exp, trade.id, { fills: fill ? trade.fills.map((x) => (x.id === fill.id ? saved : x)) : [...trade.fills, saved] });
    onClose();
  };
  return (
    <Dialog title={`${fill ? 'Змінити запис' : 'Новий запис'}: ${trade.name}`} onClose={onClose} footer={
      <>
        <button type="button" className="btn" onClick={onClose}>Відмінити</button>
        <button type="button" className="btn primary" disabled={!!error} onClick={save}>Зберегти</button>
      </>
    }>
      <p className="dim">Запишіть те, що справді сталося у грі. Часткове виконання записуйте окремими рядками.</p>
      <Segmented label="Вид запису" value={f.kind} options={KIND} onChange={(kind) => { setOwnFees(false); setF((x) => ({ at: x.at, kind, ...start(kind) })); }} />
      <div className="fields">
        {f.kind !== 'cost' && (
          <>
            <NumberInput label="Кількість" suffix="од." whole min={1} max={1e12} value={f.qty} onChange={(qty) => change({ qty })} />
            <NumberInput label="Фактична ціна за одиницю" suffix="ISK" min={0.01} price value={f.price} onChange={(price) => change({ price })} />
          </>
        )}
        <NumberInput label={f.kind === 'buy' ? 'Комісія брокера' : f.kind === 'sell' ? 'Комісія та податок' : 'Сума витрат'} suffix="ISK" value={f.fees} onChange={(fees) => { setOwnFees(true); change({ fees }); }} />
        <div className="field"><label htmlFor="fill-at">Дата й час</label><span className="input"><input id="fill-at" type="datetime-local" value={Number.isFinite(f.at) ? localTime(f.at) : ''} onChange={(e) => change({ at: Date.parse(e.target.value) })} /></span></div>
      </div>
      {f.kind !== 'cost' && !ownFees && <p className="dim">Комісії розраховано за ставками угоди. Звірте їх із гаманцем у грі.</p>}
      {error && <p className="notice warn" role="alert">{error}</p>}
    </Dialog>
  );
}

function PlanDialog({ exp, trade, onClose }: { exp: string; trade: Trade; onClose: () => void }) {
  const [t, setT] = useState(trade);
  return (
    <Dialog title={`План і нотатки: ${trade.name}`} onClose={onClose} footer={
      <>
        <button type="button" className="btn" onClick={onClose}>Відмінити</button>
        <button type="button" className="btn primary" onClick={() => {
          // The planned profit follows the edited plan with the fees of this trade.
          const buyFee = suggestedFees(t, 'buy', t.plannedQty, t.plannedBuy);
          const sellFee = suggestedFees(t, 'sell', t.plannedQty, t.plannedSell);
          const same = t.plannedBuy === trade.plannedBuy && t.plannedSell === trade.plannedSell && t.plannedQty === trade.plannedQty;
          const plannedProfit = same ? trade.plannedProfit : cents((t.plannedSell - t.plannedBuy) * t.plannedQty - buyFee - sellFee);
          editTrade(exp, trade.id, { plannedBuy: t.plannedBuy, plannedSell: t.plannedSell, plannedQty: t.plannedQty, plannedProfit, notes: t.notes });
          onClose();
        }}>Зберегти</button>
      </>
    }>
      <div className="fields">
        <NumberInput label="Планова купівля" suffix="ISK" price min={0.01} value={t.plannedBuy} onChange={(plannedBuy) => setT({ ...t, plannedBuy })} />
        <NumberInput label="Плановий продаж" suffix="ISK" price min={0.01} value={t.plannedSell} onChange={(plannedSell) => setT({ ...t, plannedSell })} />
        <NumberInput label="Планова кількість" suffix="од." whole min={1} max={1e12} value={t.plannedQty} onChange={(plannedQty) => setT({ ...t, plannedQty })} />
      </div>
      <div className="field"><label htmlFor="trade-notes">Нотатки</label><textarea id="trade-notes" rows={4} maxLength={2000} value={t.notes} onChange={(e) => setT({ ...t, notes: e.target.value })} /></div>
    </Dialog>
  );
}

/** Links wallet transactions of the active character to a trade, so the finance engine counts them here and only here. */
/** Status and wallet result of a trade from the financial engine, for the active character. */
function useLife(exp: string, trade: Trade) {
  const accounts = useStore(accountsStore);
  const active = useStore(activeStore);
  const chars = useStore(characterStore);
  const acc = accounts.find((a) => a.characterId === active) ?? null;
  const built = useLedger(acc ? chars[acc.characterId] : null);
  if (!built) return null;
  const t = built.ledger.trades.find((x) => x.key === tradeKey(exp, trade.id)) ?? null;
  const c = t?.cycleKey ? built.ledger.cycles.find((x) => x.key === t.cycleKey) ?? null : null;
  return { t, c };
}

/** Wallet cycles of registered trades for the active character, by trade key (one engine for every page). */
function useWalletCycles(): Map<string, TradeCycle> | null {
  const accounts = useStore(accountsStore);
  const active = useStore(activeStore);
  const chars = useStore(characterStore);
  const acc = accounts.find((a) => a.characterId === active) ?? null;
  const built = useLedger(acc ? chars[acc.characterId] : null);
  return useMemo(() => {
    if (!built) return null;
    const m = new Map<string, TradeCycle>();
    for (const c of built.ledger.cycles) if (c.experiment) m.set(tradeKey(c.experiment.id, c.experiment.tradeId), c);
    return m;
  }, [built]);
}

/** Realized result of experiments from the wallet: only trades without manual records, so nothing counts twice. */
function walletRealized(list: Experiment[], cycles: Map<string, TradeCycle> | null) {
  if (!cycles) return null;
  const parts = list.flatMap((e) => e.trades.filter((t) => t.fills.length === 0).map((t) => cycles.get(tradeKey(e.id, t.id))).filter((c): c is TradeCycle => !!c && c.matchedQty > 0));
  return parts.length ? { net: sumIsk(parts.map((c) => c.realizedNet)), count: parts.length, estimated: parts.some((c) => c.confidence !== 'confirmed') } : null;
}

function LinkDialog({ exp, trade, onClose }: { exp: string; trade: Trade; onClose: () => void }) {
  const life = useLife(exp, trade);
  const accounts = useStore(accountsStore);
  const active = useStore(activeStore);
  const chars = useStore(characterStore);
  const all = useStore(journalStore);
  const acc = accounts.find((a) => a.characterId === active) ?? null;
  const txs = (acc ? chars[acc.characterId]?.transactions?.value ?? [] : []).filter((t) => t.typeId === trade.typeId && t.isPersonal).sort((a, b) => b.date - a.date);
  const elsewhere = new Map<number, string>();
  for (const e of all) for (const t of e.trades) if (!(e.id === exp && t.id === trade.id)) for (const id of t.txIds) elsewhere.set(id, `${e.name} / ${t.name}`);
  const auto = trade.txIds.length === 0 && life?.c ? [...life.c.buyTransactionIds, ...life.c.sellTransactionIds] : [];
  const [picked, setPicked] = useState<Set<number>>(() => new Set(trade.txIds.length ? trade.txIds : auto));
  const toggle = (id: number) => setPicked((p) => {
    const n = new Set(p);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const save = () => {
    editTrade(exp, trade.id, { txIds: [...picked] });
    onClose();
  };
  const missing = trade.txIds.filter((id) => !txs.some((t) => t.id === id)).length;
  return (
    <Dialog wide title={`Угоди з гаманця: ${trade.name}`} onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Скасувати</button><button type="button" className="btn primary" onClick={save}>Зберегти</button></>}>
      <p className="dim">{trade.txIds.length
        ? 'Ви прив\'язали угоди вручну: рахуються рівно вони. Зніміть усі позначки й збережіть, щоб NEXORA знову зіставляла сама.'
        : `NEXORA зіставляє угоди сама за предметом, часом і кількістю${auto.length ? `: зараз ${auto.length}, вони позначені` : ''}. Нічого робити не треба. Якщо збережете тут, рахуватимуться рівно позначені угоди, а нові вже не додаватимуться самі.`} Одна угода гаманця належить лише одній торговій угоді.</p>
      {!acc && <Empty>Підключіть персонажа на сторінці <a href="#/pilot">Пілот</a>.</Empty>}
      {missing > 0 && <p className="warn">{missing} прив'язаних угод немає в гаманці активного персонажа (інший персонаж або старші за 30 днів). Вони лишаться прив'язаними.</p>}
      {acc && (txs.length ? (
        <div className="table-scroll tall"><table className="grid">
          <thead><tr><th /><th>Коли</th><th>Дія</th><th>Кількість</th><th>Ціна</th><th>Сума</th></tr></thead>
          <tbody>{txs.map((t) => {
            const other = elsewhere.get(t.id);
            return (
              <tr key={t.id}>
                <td><input type="checkbox" aria-label={`Угода ${t.id}`} checked={picked.has(t.id)} disabled={!!other} title={other ? `Вже в «${other}»` : undefined} onChange={() => toggle(t.id)} /></td>
                <td>{fmtDateTime(t.date)}{other && <small className="dim"><br />в «{other}»</small>}</td>
                <td>{t.isBuy ? 'Купівля' : 'Продаж'}</td><td className="num">{fmtQty(t.qty)}</td><td className="num">{fmtPrice(t.unitPrice)}</td><td><Isk v={lineValue(t.unitPrice, t.qty)} /></td>
              </tr>
            );
          })}</tbody>
        </table></div>
      ) : <Empty>У гаманці {acc.name} немає угод з цим предметом. Синхронізуйте гаманець на сторінці «Пілот».</Empty>)}
    </Dialog>
  );
}

function TradeCard({ exp, trade }: { exp: string; trade: Trade }) {
  const [dialog, setDialog] = useState<'plan' | 'new' | 'link' | Fill | null>(null);
  const [remove, setRemove] = useState(false);
  const s = summarizeTrade(trade);
  const life = useLife(exp, trade);
  const set = (p: Partial<Trade>) => editTrade(exp, trade.id, p);
  // Without manual records the facts come from the wallet (the same engine as the Finance page).
  const w = trade.fills.length === 0 && life?.c ? life.c : null;
  return (
    <li className="panel trade">
      <div className="trade-head">
        <ItemLink id={trade.typeId} name={trade.name} />
        {!(w && life?.t) && <Badge tone={TONE[s.status]}>{TRADE_STATUS_LABELS[s.status]}</Badge>}
        {!w && s.status === 'active' && <span className="dim">куплено {fmtQty(s.boughtQty)} з {fmtQty(trade.plannedQty)}, продано {fmtQty(s.soldQty)}</span>}
        {life?.t && <Badge tone={life.t.status === 'attention' ? 'bad' : life.t.status === 'completed' ? 'ok' : 'info'} title={`З гаманця ESI: ${TRADE_STATUS_HINTS[life.t.status]}`}>{LIFE_LABELS[life.t.status]}</Badge>}
      </div>
      {life?.t && (life.t.boughtQty > 0 || life.t.attention.length > 0) && (
        <p className="dim">
          З гаманця{life.t.link === 'auto' ? ' (зіставлено автоматично)' : ''}: куплено {fmtQty(life.t.boughtQty)} з {fmtQty(life.t.plannedQty)}, продано {fmtQty(life.t.soldQty)}
          {life.c && life.c.matchedQty > 0 && <>, реалізовано <Isk v={life.c.realizedNet} signed /> ({CONFIDENCE_LABELS[life.c.confidence]})</>}.
          {life.t.attention.length > 0 && <span className="warn"> {life.t.attention.join(' ')}</span>} Деталі на сторінці <a href="#/trading">Фінанси</a>.
        </p>
      )}
      <div className="table-scroll">
        <table className="grid">
          <thead><tr><th /><th>Купівля</th><th>Продаж</th><th>Кількість</th><th>Комісії</th><th>Прибуток</th></tr></thead>
          <tbody>
            <tr><th>План</th><td>{fmtPrice(trade.plannedBuy)}</td><td>{fmtPrice(trade.plannedSell)}</td><td>{fmtQty(trade.plannedQty)}</td><td><Isk v={cents(suggestedFees(trade, 'buy', trade.plannedQty, trade.plannedBuy) + suggestedFees(trade, 'sell', trade.plannedQty, trade.plannedSell))} /></td><td className="dim"><Isk v={trade.plannedProfit} /></td></tr>
            {w ? (
              <tr><th title="З гаманця ESI">Факт, гаманець</th><td>{fmtPrice(w.boughtQty ? perUnit(w.acquisitionCost, w.boughtQty) : null)}</td><td>{fmtPrice(w.soldQty ? perUnit(w.grossRevenue, w.soldQty) : null)}</td><td>{fmtQty(w.boughtQty)} / {fmtQty(w.soldQty)}</td><td><Isk v={sumIsk([w.salesTax.recorded, w.salesTax.estimated, w.brokerFees.buy, w.brokerFees.sell, w.brokerFees.allocated])} /></td><td><Isk v={w.realizedNet} signed /></td></tr>
            ) : <tr><th>Факт</th><td>{fmtPrice(s.avgBuy === null ? null : cents(s.avgBuy))}</td><td>{fmtPrice(s.avgSell === null ? null : cents(s.avgSell))}</td><td>{fmtQty(s.boughtQty)} / {fmtQty(s.soldQty)}</td><td><Isk v={s.totalFees} /></td><td><Isk v={s.realized} signed /></td></tr>}
          </tbody>
        </table>
      </div>
      {w ? (
        <p className="trade-sum">
          <span>Реалізовано <Isk v={w.realizedNet} signed />{w.roi !== null && ` (ROI ${fmtPct(w.roi)})`} <Badge tone={w.confidence === 'confirmed' ? 'ok' : 'warn'}>{CONFIDENCE_LABELS[w.confidence]}</Badge></span>
          {w.remainingQty > 0 && <span>Залишок {fmtQty(w.remainingQty)} од. на <Isk v={w.remainingCost} /></span>}
          {w.end !== null && <span>Тривалість {fmtDuration(w.durationMs)}</span>}
        </p>
      ) : (
      <p className="trade-sum">
        <span>Реалізовано <Isk v={s.realized} signed />{s.roi !== null && ` (ROI ${fmtPct(s.roi)})`}</span>
        {s.inventory > 0 && <span>Залишок {fmtQty(s.inventory)} од. на <Isk v={s.inventoryCost} /></span>}
        {s.inventory > 0 && <span title="Якщо продати залишок за плановою ціною. Це ще не дохід.">Нереалізовано ≈ <Isk v={s.unrealized} signed /></span>}
        {s.holdingMs !== null && <span>Утримання {fmtDuration(s.holdingMs)}</span>}
      </p>
      )}
      {trade.notes && <p className="note">{trade.notes}</p>}
      {trade.fills.length > 0 && (
        <details>
          <summary>Записи ({trade.fills.length})</summary>
          <ul className="fills">
            {[...trade.fills].sort((a, b) => a.at - b.at).map((f) => (
              <li key={f.id}>
                <span className={`side ${f.kind}`}>{KIND_LABEL[f.kind]}</span>
                <span className="dim">{fmtDateTime(f.at)}</span>
                <span className="num">{f.kind === 'cost' ? fmtPrice(f.fees) : `${fmtQty(f.qty)} × ${fmtPrice(f.price)}, комісії ${fmtPrice(f.fees)}`}</span>
                <button type="button" className="link" onClick={() => setDialog(f)}>Змінити</button>
                <button type="button" className="link" disabled={!canRemoveFill(trade, f.id)} title={canRemoveFill(trade, f.id) ? undefined : 'Спершу приберіть продажі цієї кількості'} onClick={() => set({ fills: trade.fills.filter((x) => x.id !== f.id) })}>Прибрати</button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="row wrap">
        <button type="button" className="btn small primary" onClick={() => setDialog('new')}>Додати запис</button>
        <button type="button" className="btn small" onClick={() => setDialog('plan')}>План і нотатки</button>
        <button type="button" className="btn small" title="Прив'язані угоди рахуються лише в цьому експерименті на сторінці «Фінанси»" onClick={() => setDialog('link')}>Угоди з гаманця{trade.txIds.length ? `: ${trade.txIds.length}` : life?.t?.link === 'auto' ? ': авто' : ''}</button>
        {s.boughtQty > 0 && s.boughtQty < trade.plannedQty && <button type="button" className="btn small" aria-pressed={trade.closed} onClick={() => set({ closed: !trade.closed })}>{trade.closed ? 'Продовжити купівлю' : 'Купівлю завершено'}</button>}
        {s.boughtQty === 0 && <button type="button" className="btn small" onClick={() => set({ cancelled: !trade.cancelled })}>{trade.cancelled ? 'Відновити' : 'Скасувати угоду'}</button>}
        <button type="button" className="btn small ghost" onClick={() => setRemove(true)}>Видалити</button>
      </div>
      {dialog === 'plan' && <PlanDialog exp={exp} trade={trade} onClose={() => setDialog(null)} />}
      {dialog === 'link' && <LinkDialog exp={exp} trade={trade} onClose={() => setDialog(null)} />}
      {dialog && dialog !== 'plan' && dialog !== 'link' && <FillDialog exp={exp} trade={trade} fill={dialog === 'new' ? null : dialog} onClose={() => setDialog(null)} />}
      {remove && <Confirm title="Видалити угоду?" confirm="Видалити" danger onClose={() => setRemove(false)} onConfirm={() => editExperiment(exp, (e) => ({ ...e, trades: e.trades.filter((t) => t.id !== trade.id) }))}><p>Угода «{trade.name}» і всі її записи ({trade.fills.length}) зникнуть із журналу.</p></Confirm>}
    </li>
  );
}

function Summary({ list }: { list: Experiment[] }) {
  const j = useMemo(() => summarizeJournal(list), [list]);
  const wr = walletRealized(list, useWalletCycles());
  return (
    <>
      <dl className="stats">
        {wr && <Stat label="Реалізовано з гаманця" note={`${wr.count} угод без ручних записів${wr.estimated ? ', є оцінки' : ''}; деталі на сторінці «Фінанси»`}><Isk v={wr.net} signed /></Stat>}
        <Stat label={wr ? 'Реалізовано за записами' : 'Реалізований прибуток'} note={j.roi === null ? 'ручних записів продажу немає' : `ROI ${fmtPct(j.roi)}`}><Isk v={j.realized} signed /></Stat>
        <Stat label="Нереалізований" note="залишок за плановою ціною, не дохід"><Isk v={j.unrealized} signed /></Stat>
        <Stat label="Вкладено"><Isk v={j.invested} /></Stat>
        <Stat label="Угоди" note={`${wr ? "за записами: " : ""}завершено ${j.counts.completed}, активних ${j.counts.active}`}>{j.counts.planned + j.counts.active + j.counts.completed}</Stat>
        <Stat label="Прибуткові / збиткові">{j.profitable} / {j.unprofitable}</Stat>
        <Stat label="Середнє утримання">{j.avgHoldingMs === null ? '—' : fmtDuration(j.avgHoldingMs)}</Stat>
      </dl>
      {j.best.length > 0 && <p className="dim">Найкращі предмети: {j.best.map((b) => `${b.name} (${fmtPct(b.roi)})`).join(', ')}.</p>}
    </>
  );
}

function ExperimentView({ e }: { e: Experiment }) {
  const [filter, setFilter] = useState<TradeStatus | 'all'>('all');
  const [remove, setRemove] = useState(false);
  const shown = e.trades.filter((t) => filter === 'all' || summarizeTrade(t).status === filter);
  return (
    <>
      <p><a href="#/journal">← Усі експерименти</a></p>
      <Panel title={e.name}>
        <Summary list={[e]} />
        <div className="fields">
          <div className="field"><label htmlFor="exp-name">Назва</label><span className="input"><input id="exp-name" maxLength={200} value={e.name} onChange={(ev) => editExperiment(e.id, (x) => ({ ...x, name: ev.target.value }))} /></span></div>
          <NumberInput label="Початковий капітал" suffix="ISK" value={e.startingCapital} onChange={(startingCapital) => editExperiment(e.id, (x) => ({ ...x, startingCapital }))} />
        </div>
        <div className="field"><label htmlFor="exp-notes">Нотатки</label><textarea id="exp-notes" rows={2} maxLength={2000} value={e.notes} onChange={(ev) => editExperiment(e.id, (x) => ({ ...x, notes: ev.target.value }))} /></div>
        <div className="row end">
          <Select label="Показати" value={filter} options={[['all', 'Усі угоди'], ...Object.entries(TRADE_STATUS_LABELS) as [TradeStatus, string][]]} onChange={setFilter} />
          <button type="button" className="btn ghost" onClick={() => setRemove(true)}>Видалити експеримент</button>
        </div>
      </Panel>
      <ul className="trades">{shown.map((t) => <TradeCard key={t.id} exp={e.id} trade={t} />)}</ul>
      {shown.length === 0 && <Panel><Empty>Угод із таким станом немає.</Empty></Panel>}
      {remove && <Confirm title="Видалити експеримент?" confirm="Видалити" danger onClose={() => setRemove(false)} onConfirm={() => { journalStore.set((l) => l.filter((x) => x.id !== e.id)); go('journal'); toast('Експеримент видалено'); }}><p>«{e.name}» і всі його угоди ({e.trades.length}) буде видалено назавжди. Якщо дані ще потрібні, спершу зробіть резервну копію в налаштуваннях.</p></Confirm>}
    </>
  );
}

export function Journal({ arg }: { arg: string }) {
  const list = useStore(journalStore);
  const basket = useStore(basketStore);
  const cycles = useWalletCycles();
  const s = useStore(settingsStore);
  const e = list.find((x) => x.id === arg);
  const shown = e ? [e] : list;
  usePageExport(shown.length ? legacySpec(journalSource(shown), { id: e ? 'journal-experiment' : 'journal', title: e ? `Торговий журнал: ${e.name}` : 'Торговий журнал' }, "Проаналізуй цей торговий журнал NEXORA. Порівняй план із фактичними угодами, знайди, де втрачено прибуток (комісії, перевиставлення, неліквідність), і запропонуй, що змінити в наступних експериментах. Відділи записане гравцем від розрахованого.") : null);
  if (e) return <><PageHeader icon="journal" title="Торговий журнал" lead={e.name} actions={<a className="btn small" href="#/journal">Усі експерименти</a>} /><ExperimentView key={e.id} e={e} /></>;
  const create = () => {
    const x = experimentFromBasket(basket, s, '', Date.now());
    journalStore.set((l) => [x, ...l]);
    go('journal', x.id);
  };
  return (
    <>
      <PageHeader icon="journal" title="Торговий журнал" lead="Ваші торгові експерименти: план, що реально куплено й продано, і результат." actions={<button type="button" className="btn primary" disabled={!basket.length} onClick={create}>Зберегти кошик як експеримент</button>} />
      {list.length > 0 && <Panel icon="income" title="Загальний результат"><Summary list={list} /></Panel>}
      <Panel icon="journal" title="Експерименти">
        {list.length === 0 ? <Empty icon="journal" title="Журнал порожній" action={<a className="btn" href="#/basket">Відкрити кошик</a>}><p>Збережіть кошик як експеримент і записуйте, що справді купили та продали. Угоди гаманця NEXORA прив'яже сама.</p></Empty> : (
          <ul className="experiments">
            {list.map((x) => {
              const j = summarizeJournal([x]);
              const wr = walletRealized([x], cycles);
              return (
                <li key={x.id}>
                  <a href={`#/journal/${x.id}`}>
                    <b>{x.name}</b><span className="dim">{fmtDateTime(x.createdAt)}, угод {x.trades.length}, активних {j.counts.active}</span>
                    <span>Реалізовано <Isk v={wr ? sumIsk([wr.net, j.realized]) : j.realized} signed />{wr && <small className="dim"> з гаманця</small>}</span><span className="dim">План <Isk v={x.trades.reduce((a, t) => a + t.plannedProfit, 0)} /></span>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </>
  );
}
