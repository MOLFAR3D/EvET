// Finances (VERITAS): capital, results by activity, registered trades with their status, trade cycles,
// classified wallet operations and reconciliation of trading inventory with the real assets. One engine (core/ledger.ts through state/ledger.ts) feeds this page, the capital
// breakdown in settings, the AI export and Neural Link.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { buildAssetTree, totalOf } from '../../core/assets';
import { capitalBreakdown } from '../../core/capital';
import { FEE_LINK_LABELS } from '../../core/fees';
import { diffIsk, sumIsk } from '../../core/finance';
import { fmtDateTime, fmtPct, fmtQty } from '../../core/format';
import {
  ACTIVITIES, ACTIVITY_LABELS, ACTIVITY_NOTES, CONFIDENCE_HINTS, CONFIDENCE_LABELS, DISPOSITION_LABELS, ledgerCapital, MOVE_LABELS, NO_TRADE, PROVENANCE_LABELS, resultsByActivity,
  REVENUE_ONLY, TRADE_STATUS_HINTS, TRADE_STATUS_LABELS, type Activity, type Confidence, type DispositionKind, type InventoryRow, type TradeCycle, type TradeStatus,
} from '../../core/ledger';
import { emptyOperation } from '../../core/operations';
import { METHOD_LABELS } from '../../core/reconcile';
import { PERIOD_LABELS, periodRange, type PeriodId } from '../../core/wallet';
import { budgetStore, clock, ledgerNotesStore, marketStore, operationStore, sde, settingsStore, toast } from '../../state/app';
import { costMethodStore } from '../../state/capsuleer';
import { useLedger } from '../../state/ledger';
import { loadPilotData } from '../../state/pilot';
import { useStore } from '../../state/store';
import { RegisterExport } from '../AiExport';
import { Badge, Dialog, Empty, Isk, ItemLink, Metric, NumberInput, PageHeader, Panel, Segmented, Select, Stat, cx } from '../components';
import { financeReport } from '../reports/finance';
import { NeedCharacter, Source, SyncBar, useActive } from './Capsuleer';

const TONE: Record<Confidence, 'ok' | 'warn' | 'bad'> = { confirmed: 'ok', estimated: 'warn', incomplete: 'bad' };
export const ConfidenceBadge = ({ c }: { c: Confidence }) => <Badge tone={TONE[c]} title={CONFIDENCE_HINTS[c]}>{CONFIDENCE_LABELS[c]}</Badge>;
const ACT_OPTIONS = ACTIVITIES.map((a) => [a, ACTIVITY_LABELS[a]] as const);
const DAY = 86_400_000;
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);

export function Finance() {
  const { acc, data } = useActive();
  const now = useStore(clock);
  const method = useStore(costMethodStore);
  const notes = useStore(ledgerNotesStore);
  const budget = useStore(budgetStore);
  const s = useStore(settingsStore);
  const prices = useStore(marketStore);
  const ops = useStore(operationStore);
  const [period, setPeriod] = useState<Exclude<PeriodId, 'custom'> | 'custom'>('30d');
  const [custom, setCustom] = useState<{ from: string; to: string }>(() => ({ from: dayKey(Date.now() - 7 * DAY), to: dayKey(Date.now()) }));
  const [open, setOpen] = useState<string | null>(null);
  const [dispose, setDispose] = useState<InventoryRow | null>(null);
  const [actFilter, setActFilter] = useState<Activity | 'all'>('all');
  const [itemFilter, setItemFilter] = useState<number>(0);
  useEffect(() => { loadPilotData().catch(() => undefined); }, []);
  const built = useLedger(data);
  const range = period === 'custom' ? { from: Date.parse(`${custom.from}T00:00:00Z`) || 0, to: (Date.parse(`${custom.to}T00:00:00Z`) || now) + DAY } : periodRange(period, now);
  const oldest = useMemo(() => (data?.journal?.value.length ? Math.min(...data.journal.value.map((e) => e.date)) : null), [data?.journal]);
  const result = useMemo(() => (built && data?.journal ? resultsByActivity(built.ledger, data.journal.value, notes, range.from, range.to, oldest) : null), [built, data?.journal, notes, range.from, range.to, oldest]);
  const assetsValue = useMemo(() => {
    if (!data?.assets) return null;
    const places = buildAssetTree(data.assets.value, (id) => {
      const b = prices.get(id)?.book.book;
      return b ? { bid: b.buys[0]?.[0] ?? null, ask: b.sells[0]?.[0] ?? null } : null;
    }, s.fees);
    return totalOf(places);
  }, [data?.assets, prices, s.fees]);

  const head = (actions?: ReactNode) => <PageHeader icon="trading" title="Фінанси" lead="Скільки у вас капіталу і що реально заробили торгівля, PvE та інші справи." actions={actions} />;
  if (!acc || !data) return <>{head()}<NeedCharacter group="wallet" icon="trading" /></>;
  if (!built || !result) return <>{head(<SyncBar acc={acc} />)}<NeedCharacter group="wallet" icon="trading" /></>;
  const { ledger, inventory } = built;
  const cap = ledgerCapital(ledger, inventory, now);
  const capital = capitalBreakdown(budget.balance ?? data.balance?.value ?? null, data.orders?.value ?? [], budget, s.budgetReserve, cap);
  const setNotes = (f: (n: typeof notes) => typeof notes) => ledgerNotesStore.set(f);
  const classify = (c: TradeCycle, a: Activity | '', all: boolean) => setNotes((n) => {
    const key = all ? String(c.typeId) : c.key;
    const target = all ? { ...n.typeRules } : { ...n.cycles };
    if (a) target[key] = a;
    else delete target[key];
    return all ? { ...n, typeRules: target } : { ...n, cycles: target };
  });
  const periodLabel = period === 'custom' ? `${custom.from} – ${custom.to}` : PERIOD_LABELS[period];
  const phantom = inventory.filter((r) => r.status === 'phantom');
  const nodata = inventory.some((r) => r.status === 'nodata');

  // Finished trade cycles go to the operations journal once; days already recorded from the wallet are skipped.
  const keys = new Set(ops.map((o) => o.syncKey));
  const dayRecorded = (c: TradeCycle) => c.sales.some((x) => keys.has(`esi:${acc.characterId}:${dayKey(x.date)}`));
  const candidates = ledger.cycles.filter((c) => c.end !== null && c.matchedQty > 0 && c.classification.activity === 'trading' && c.source === 'history' && !keys.has(`cycle:${acc.characterId}:${c.key}`));
  const writable = candidates.filter((c) => !dayRecorded(c));
  const record = () => {
    operationStore.set((list) => [...list, ...writable.map((c) => ({
      ...emptyOperation('trading', c.start), end: c.end, grossRevenue: c.grossRevenue, expenses: c.matchedCost, marketFees: diffIsk(c.totalTradingCosts, 0), capital: c.investedCapital,
      notes: `Цикл ${sde().name(c.typeId)} з гаманця ${acc.name}: ${CONFIDENCE_LABELS[c.confidence]}. ${[...c.missing, ...c.estimates].join(' ')}`.trim(), syncKey: `cycle:${acc.characterId}:${c.key}`,
    }))]);
    toast(`Записано циклів у журнал операцій: ${writable.length}`);
  };

  const flowItems = [...new Set(ledger.flows.map((f) => f.typeId))].map((id) => [id, sde().name(id)] as const).sort((x, y) => x[1].localeCompare(y[1]));
  const shownFlows = ledger.flows.filter((f) => (actFilter === 'all' || f.classification.activity === actFilter) && (itemFilter === 0 || f.typeId === itemFilter));
  const attentionTrades = ledger.trades.filter((t) => t.status === 'attention');
  const needs = ledger.ambiguous.length + attentionTrades.length + ledger.conflicts.length;
  const assign = (txId: number, key: string) => setNotes((n) => ({ ...n, matches: { ...n.matches, [txId]: key } }));
  const setTx = (txId: number, a: Activity | '') => setNotes((n) => {
    const transactions = { ...n.transactions };
    if (a) transactions[txId] = a;
    else delete transactions[txId];
    return { ...n, transactions };
  });
  const setRule = (typeId: number, a: Activity | '') => setNotes((n) => {
    const typeRules = { ...n.typeRules };
    if (a) typeRules[typeId] = a;
    else delete typeRules[typeId];
    return { ...n, typeRules };
  });
  const otherFees = sumIsk(ledger.flowFees.filter((f) => f.activity === 'other').map((f) => f.amount));

  return (
    <>
      {head(<SyncBar acc={acc} />)}
      <RegisterExport spec={{ file: 'finance', build: () => financeReport(data, ledger, inventory, result, periodLabel, capital) }} />

      {needs > 0 && (
        <Panel icon="warn" className="attention" title={`Потребує рішення: ${needs}`}>
          <p className="dim">Лише те, що змінює результат торгівлі. Усе інше вже рознесено.</p>
          {ledger.ambiguous.length > 0 && (
            <div className="table-scroll"><table className="grid">
              <thead><tr><th>Угода гаманця</th><th>Чому питаємо</th><th>Куди віднести</th></tr></thead>
              <tbody>{ledger.ambiguous.map((m) => (
                <tr key={m.transactionId}>
                  <td><ItemLink id={m.typeId} name={sde().name(m.typeId)} /><br /><small className="dim">{fmtDateTime(m.date)}, {m.isBuy ? 'купівля' : 'продаж'} {fmtQty(m.qty)} × <Isk v={m.unitPrice} /></small></td>
                  <td>{m.reason}</td>
                  <td><div className="row">{m.candidates.map((c) => <button key={c.key} type="button" className="btn small" onClick={() => assign(m.transactionId, c.key)}>{c.label}</button>)}<button type="button" className="btn small" onClick={() => assign(m.transactionId, NO_TRADE)}>Не торгівля</button></div></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
          {attentionTrades.length > 0 && <ul>{attentionTrades.map((t) => <li key={t.key}><b>{t.experimentName} / {t.tradeName}</b> ({TRADE_STATUS_LABELS[t.stage]}): {t.attention.join(' ')}</li>)}</ul>}
          {ledger.conflicts.length > 0 && <p className="warn">{ledger.conflicts.length} угод прив'язано до кількох торгових угод: враховано перший зв'язок. Перевірте прив'язки в <a href="#/journal">торговому журналі</a>.</p>}
        </Panel>
      )}

      <div className="metrics">
        <Metric icon="wallet" label="Гаманець" note={<Source at={data.balance?.fetchedAt} />}><Isk v={data.balance?.value ?? null} /></Metric>
        <Metric icon="budget" tone="accent" label="Вільно для нових угод" note={capital.availableNote}><Isk v={capital.available} /></Metric>
        <Metric icon="basket" label="Торговий товар за собівартістю" note={cap.inventoryConfirmed ? 'лише зареєстрована торгівля, що є в майні ESI' : 'майно не синхронізовано: за обліком'}><Isk v={cap.inventoryAtCost} /></Metric>
        <Metric icon="net" label="Разом (оцінка)" note="гаманець + ескроу + ордери продажу + майно за ринком">{assetsValue?.immediate != null && capital.total !== null ? <Isk v={sumIsk([capital.total, assetsValue.immediate])} /> : '—'}</Metric>
      </div>
      <details className="fold">
        <summary><b>Капітал детально</b> <span className="dim">ескроу, ордери продажу, майно</span></summary>
        <dl className="stats">
            <Stat label="В ордерах купівлі (ескроу)"><Isk v={capital.escrow} /></Stat>
            <Stat label="Виставлено на продаж" note="за цінами ваших ордерів, до податку"><Isk v={capital.sellListed} /></Stat>
            {cap.phantomCost > 0 && <Stat label="Фантомний залишок" note="облік каже «є», майно каже «немає»" tone="neg"><Isk v={cap.phantomCost} /></Stat>}
            <Stat label="Оцінка всього майна" note={assetsValue ? `продати зараз, ${fmtQty(assetsValue.unpriced)} предм. без ціни; ціни завантажує сторінка «Майно»` : 'майно не синхронізовано'}><Isk v={assetsValue?.immediate ?? null} /></Stat>
        </dl>
          <p className="dim small">Історії капіталу немає: NEXORA не збирала знімків капіталу в минулому і не вигадує їх. Прогрес Omega на сторінці <a href="#/omega">Ціль Omega</a>.</p>
      </details>

      <Panel icon="income" title="Результат за діяльністю" side={<ConfidenceBadge c={result.confidence} />}>
        <div className="row">
          <Segmented label="Період" value={period} options={[['today', 'Сьогодні'], ['7d', '7 днів'], ['30d', '30 днів'], ['custom', 'Свій']]} onChange={setPeriod} />
          {period === 'custom' && <>
            <label className="field"><span>Від</span><input type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} /></label>
            <label className="field"><span>До</span><input type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} /></label>
          </>}
        </div>
        {result.partial && <p className="warn">Журнал гаманця ESI не сягає початку періоду (зберігається близько 30 днів): результат неповний.</p>}
        {result.lines.length ? (
          <div className="table-scroll"><table className="grid">
            <thead><tr><th>Діяльність</th><th>Надійшло</th><th>Витрати</th><th>Підсумок</th><th>Довіра</th></tr></thead>
            <tbody>{result.lines.map((l) => (
              <tr key={l.activity}>
                <td>{ACTIVITY_NOTES[l.activity] ? <abbr className="term" title={ACTIVITY_NOTES[l.activity]}>{ACTIVITY_LABELS[l.activity]}</abbr> : ACTIVITY_LABELS[l.activity]}{l.isProfit && <small className="dim"><br />реалізований прибуток</small>}{!l.isProfit && REVENUE_ONLY.has(l.activity) && l.income > 0 && <small className="dim"><br />виручка, не прибуток</small>}</td>
                <td><Isk v={l.income} /></td><td><Isk v={l.expenses} /></td><td><Isk v={l.net} signed /></td><td><ConfidenceBadge c={l.confidence} /></td>
              </tr>
            ))}</tbody>
            <tfoot><tr><th>Рух грошей разом</th><td /><td /><td><Isk v={result.net} signed /></td><td /></tr></tfoot>
          </table></div>
        ) : <Empty>За період немає доходів і витрат.</Empty>}
        <dl className="stats">
          <Stat label="Вкладено в торговий товар" note="купівлі зареєстрованої торгівлі: капітал, а не витрата"><Isk v={result.purchasesHeld} /></Stat>
          {result.capitalMoves.kinds.map((k) => <Stat key={k.kind} label={MOVE_LABELS[k.kind]} note="не дохід і не витрата"><Isk v={k.in} /> / <Isk v={-k.out} /></Stat>)}
          {result.unclassified.cycles + result.unclassified.flows + result.unclassified.entries > 0 && <Stat label="Некласифіковано" tone="neg">{result.unclassified.cycles + result.unclassified.flows + result.unclassified.entries}</Stat>}
        </dl>
        <p className="dim">«Рух грошей разом» не є прибутком: у ньому виручка від продажів без собівартості й загальні витрати. Прибуток рахується лише для зареєстрованої торгівлі.</p>
      </Panel>

      <Panel icon="journal" title={`Торгові угоди NEXORA: ${ledger.trades.length}`} side={<Source at={data.transactions?.fetchedAt} />}>
        <p className="dim">Угоди з <a href="#/journal">торгового журналу</a>. Купівлі й продажі гаманця NEXORA прив'язує сама за предметом, часом і кількістю; питає лише тоді, коли угод кілька чи кількість не сходиться. Ордери в грі виставляєте ви.</p>
        {ledger.trades.length ? (
          <div className="table-scroll"><table className="grid">
            <thead><tr><th>Угода</th><th>Стан</th><th>План / куплено / продано</th><th>Реалізовано</th><th>Довіра</th></tr></thead>
            <tbody>{ledger.trades.map((t) => {
              const c = ledger.cycles.find((x) => x.key === t.cycleKey) ?? null;
              return (
                <tr key={t.key}>
                  <td>{t.experimentName} / <ItemLink id={t.typeId} name={t.tradeName} />{t.link === 'auto' && <Badge tone="info" title="Угоди гаманця зіставлено автоматично">авто</Badge>}</td>
                  <td><Badge tone={STATUS_TONE[t.status]} title={TRADE_STATUS_HINTS[t.status]}>{TRADE_STATUS_LABELS[t.status]}</Badge>{t.status === 'attention' && <small className="dim"><br />{TRADE_STATUS_LABELS[t.stage]}</small>}</td>
                  <td className="num">{fmtQty(t.plannedQty)} / {fmtQty(t.boughtQty)} / {fmtQty(t.soldQty)}</td>
                  <td><Isk v={c && c.matchedQty ? c.realizedNet : null} signed /></td>
                  <td>{c && c.soldQty > 0 ? <ConfidenceBadge c={c.confidence} /> : '—'}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        ) : <Empty>Зареєстрованих торгових угод немає. Додайте предмет у кошик і збережіть кошик як експеримент.</Empty>}
      </Panel>

      <details className="fold">
        <summary><b>Торгові цикли</b> <span className="dim">{ledger.cycles.length}: купівлі й продажі кожного предмета, FIFO або середня ціна</span></summary>
        <Segmented label="Собівартість у циклі" value={method} options={[['fifo', 'FIFO'], ['wac', 'Середня ціна']]} onChange={(m) => costMethodStore.set(m)} />
        <p className="dim">{METHOD_LABELS[method]}. Цикл є в кожної торгової угоди NEXORA, що має угоди гаманця, і в предметів, які ви позначили як «{ACTIVITY_LABELS.trading}».</p>
        {ledger.cycles.length ? (
          <div className="table-scroll tall"><table className="grid">
            <thead><tr><th>Предмет</th><th>Діяльність</th><th>Куплено / продано / лишилось</th><th>Виручка</th><th>Реалізовано</th><th><abbr className="term" title="Реалізований результат ÷ (собівартість проданого + комісії купівлі на нього)">ROI</abbr></th><th>Довіра</th></tr></thead>
            <tbody>{ledger.cycles.map((c) => (
              <CycleRow key={c.key} c={c} open={open === c.key} onToggle={() => setOpen(open === c.key ? null : c.key)} manual={notes.cycles[c.key] ?? null} onClassify={classify} />
            ))}</tbody>
          </table></div>
        ) : <Empty>Торгових циклів немає.</Empty>}
        <div className="row">
          <button type="button" className="btn small" disabled={!writable.length} onClick={record}>{writable.length ? `Записати завершені торгові цикли в журнал операцій: ${writable.length}` : 'Нових завершених торгових циклів немає'}</button>
          {candidates.length > writable.length && <small className="dim">{candidates.length - writable.length} циклів пропущено: їхні дні вже записано в журнал операцій з гаманця, інакше вийшло б двічі.</small>}
        </div>
      </details>

      <details className="fold">
        <summary><b>Операції гаманця</b> <span className="dim">{ledger.flows.length}: ринкові угоди поза торгівлею, уже рознесені; виправляти необов'язково</span></summary>
        <p className="dim">Ринкові угоди поза зареєстрованою торгівлею, уже рознесені за діяльністю. Виправлення необов'язкові: для однієї угоди в рядку або для всіх угод предмета нижче. Позначка «{ACTIVITY_LABELS.trading}» для предмета робить з його угод торговий цикл.</p>
        <div className="row">
          <Select label="Діяльність" value={actFilter} options={[['all', 'Усі'], ...ACTIVITIES.filter((a) => ledger.flows.some((f) => f.classification.activity === a)).map((a) => [a, ACTIVITY_LABELS[a]] as const)]} onChange={setActFilter} />
          <Select label="Предмет" value={itemFilter} options={[[0, 'Усі предмети'], ...flowItems]} onChange={setItemFilter} />
          {itemFilter !== 0 && <Select label="Усі угоди цього предмета" hint="Масове виправлення: правило для всіх угод предмета, теперішніх і майбутніх." value={notes.typeRules[itemFilter] ?? ''} options={[['', 'як визначено'], ...ACT_OPTIONS]} onChange={(v) => setRule(itemFilter, v)} />}
        </div>
        {shownFlows.length ? (
          <div className="table-scroll tall"><table className="grid">
            <thead><tr><th>Предмет</th><th>Коли</th><th>Дія</th><th>Кількість</th><th>Сума</th><th>Податок</th><th>Діяльність</th></tr></thead>
            <tbody>{shownFlows.slice(0, 300).map((f) => (
              <tr key={`${f.transactionId}:${f.qty}`}>
                <td><ItemLink id={f.typeId} name={sde().name(f.typeId)} /></td><td>{fmtDateTime(f.date)}</td><td>{f.side === 'sale' ? 'Продаж' : 'Купівля'}</td><td className="num">{fmtQty(f.qty)}</td><td><Isk v={f.gross} /></td>
                <td>{f.side === 'purchase' ? '—' : f.taxEstimated ? <Badge tone="bad" title={`Запису немає, оцінено за ставкою ${s.fees.salesTax}%`}>оцінка <Isk v={f.taxAmount} /></Badge> : <Isk v={f.taxAmount} />}</td>
                <td><Select label="Діяльність угоди" className="compact" hint={`${PROVENANCE_LABELS[f.classification.provenance]}. ${f.classification.reason}`} value={notes.transactions[f.transactionId] ?? ''} options={[['', ACTIVITY_LABELS[f.classification.activity]], ...ACT_OPTIONS]} onChange={(v) => setTx(f.transactionId, v)} /></td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <Empty>Таких угод немає.</Empty>}
        {shownFlows.length > 300 && <p className="dim">Показано 300 найновіших з {shownFlows.length}. Звузьте фільтр.</p>}
      </details>

      {inventory.length > 0 && (
        <details className="fold" open={phantom.length > 0}>
          <summary><b>Звірка торгового товару</b> <span className="dim">{phantom.length ? `не пояснено: ${phantom.length}` : 'облік збігається з майном'}</span> <Source at={data.assets?.fetchedAt} what="майно ESI" /></summary>
          <p className="dim">Залишок зареєстрованої торгівлі за обліком порівнюється з майном і ордерами. Якщо одиниць немає, NEXORA не вирішує сама, куди вони поділися: вкажіть ви.</p>
          {nodata && <p className="warn">Майно не синхронізовано: фізичний залишок невідомий.</p>}
          <div className="table-scroll"><table className="grid">
            <thead><tr><th>Предмет</th><th>За обліком</th><th>Є насправді</th><th>Пояснено</th><th>Не пояснено</th><th>Собівартість</th><th /></tr></thead>
            <tbody>{inventory.map((r) => (
              <tr key={r.typeId} className={cx(r.status === 'phantom' && 'warn-row')}>
                <td><ItemLink id={r.typeId} name={sde().name(r.typeId)} /></td>
                <td className="num">{fmtQty(r.accountingQty)}</td>
                <td>{r.physical ? <>{fmtQty(r.physicalQty ?? 0)} <small className="dim">{(['available', 'fitted', 'cargo', 'other', 'listed'] as const).filter((k) => r.physical![k]).map((k) => `${DISPOSITION_LABELS[k]}: ${fmtQty(r.physical![k])}`).join(', ')}</small></> : '—'}</td>
                <td>{r.disposed.length ? r.disposed.map((d) => `${DISPOSITION_LABELS[d.kind]}: ${d.qty}`).join(', ') : '—'}</td>
                <td className={cx('num', (r.unexplainedQty ?? 0) > 0 && 'neg')}>{r.unexplainedQty ?? '—'}</td>
                <td><Isk v={r.accountingCost} />{r.phantomCost ? <small className="neg"> фантом <Isk v={r.phantomCost} /></small> : null}</td>
                <td>{r.status === 'phantom' && <button type="button" className="btn small" onClick={() => setDispose(r)}>Куди поділися?</button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
          {phantom.length > 0 && <p className="dim">Фантомні залишки не входять у «Торговий товар за собівартістю» і не зменшують вільний бюджет.</p>}
        </details>
      )}

      {(ledger.warnings.length > 0 || otherFees > 0) && (
        <details className="fold">
          <summary><b>Примітки звірки</b> <span className="dim">{ledger.warnings.length + (otherFees > 0 ? 1 : 0)}</span></summary>
          <ul>
            {ledger.warnings.map((w) => <li key={w}>{w}</li>)}
            {otherFees > 0 && <li>Брокерські комісії без прив'язки в дні без угод: <Isk v={otherFees} />. Вони в «{ACTIVITY_LABELS.other}».</li>}
          </ul>
        </details>
      )}
      <details className="fold">
        <summary><b>Як NEXORA рахує</b> <span className="dim">категорії, довіра до чисел</span></summary>
        <p className="dim">NEXORA сама розносить гаманець за діяльністю. Звичайні продажі йдуть у «{ACTIVITY_LABELS.liquidation}», купівлі в «{ACTIVITY_LABELS.personal}», баунті, місії, страховка й видобуток за типом запису чи предмета. Станційна торгівля лише та, що зареєстрована в NEXORA (кошик → експеримент у <a href="#/journal">торговому журналі</a>). Виправляти вручну не обов'язково. Довіра: <ConfidenceBadge c="confirmed" /> з записів гри, <ConfidenceBadge c="estimated" /> частину розподілено чи визначено непрямо, <ConfidenceBadge c="incomplete" /> бракує даних.</p>
      </details>
      {dispose && <DisposeDialog row={dispose} now={now} onClose={() => setDispose(null)} />}
    </>
  );
}

const STATUS_TONE: Record<TradeStatus, 'ok' | 'warn' | 'bad' | 'info' | 'dim'> = {
  planned: 'dim', buyActive: 'info', partAcquired: 'info', acquired: 'info', readyToSell: 'warn', sellActive: 'info', partSold: 'info', completed: 'ok', cancelled: 'dim', attention: 'bad',
};

function CycleRow({ c, open, onToggle, manual, onClassify }: { c: TradeCycle; open: boolean; onToggle: () => void; manual: Activity | null; onClassify: (c: TradeCycle, a: Activity | '', all: boolean) => void }) {
  return (
    <>
      <tr>
        <td><button type="button" className="link" aria-expanded={open} onClick={onToggle}>{sde().name(c.typeId)}</button>{c.experiment && <Badge tone="info" title={c.experiment.name}>{c.link === 'auto' ? 'угода NEXORA, авто' : 'угода NEXORA'}</Badge>}{c.end === null && <Badge>відкритий</Badge>}<br /><small className="dim">{fmtDateTime(c.start)}{c.end ? ` – ${fmtDateTime(c.end)}` : ''}</small></td>
        <td>{ACTIVITY_LABELS[c.classification.activity]}</td>
        <td className="num">{fmtQty(c.boughtQty)} / {fmtQty(c.soldQty)} / {fmtQty(c.remainingQty)}</td>
        <td><Isk v={c.grossRevenue} /></td>
        <td><Isk v={c.matchedQty ? c.realizedNet : null} signed /></td>
        <td className="num">{c.roi === null ? '—' : fmtPct(c.roi)}</td>
        <td>{c.soldQty > 0 ? <ConfidenceBadge c={c.confidence} /> : <span className="dim" title="Продажів ще немає, реалізованого результату немає">—</span>}</td>
      </tr>
      {open && (
        <tr className="detail"><td colSpan={7}>
          <div className="row">
            <Select label="Діяльність цього циклу" hint="Необов'язково. Якщо це не торгівля, виберіть іншу діяльність." value={manual ?? ''} options={[['', 'як визначено'], ...ACT_OPTIONS]} onChange={(v) => onClassify(c, v, false)} />
          </div>
          <p className="dim">Визначено: {PROVENANCE_LABELS[c.classification.provenance]}. {c.classification.reason}</p>
          <dl className="stats">
            <Stat label="Собівартість купівель"><Isk v={c.acquisitionCost} /></Stat>
            <Stat label="Собівартість проданого"><Isk v={c.matchedCost} /></Stat>
            <Stat label="Податок з продажу" note={c.salesTax.missingSales ? `${c.salesTax.missingSales} без запису, оцінено за ${c.salesTax.rate}%` : 'з журналу гаманця'}><Isk v={c.salesTax.recorded} />{c.salesTax.estimated ? <> + <Isk v={c.salesTax.estimated} /> оцінка</> : null}</Stat>
            <Stat label="Брокерські: купівля" note="частка на продані одиниці"><Isk v={c.brokerFees.buyApplicable} /></Stat>
            <Stat label="Брокерські: продаж і перевиставлення"><Isk v={c.brokerFees.sell} /></Stat>
            <Stat label="Брокерські розподілені" note="без прив'язки, за оборотом дня"><Isk v={c.brokerFees.allocated} /></Stat>
            <Stat label="Підтверджено" note="без оцінок"><Isk v={c.confirmedSubtotal} signed /></Stat>
            <Stat label="Оцінкові поправки"><Isk v={c.estimatedAdjustment} signed /></Stat>
            <Stat label="На одиницю"><Isk v={c.netPerUnit} signed /></Stat>
            <Stat label="ROI за день">{c.roiPerDay === null ? '—' : fmtPct(c.roiPerDay)}</Stat>
            <Stat label="Залишок за собівартістю"><Isk v={c.remainingCost} /></Stat>
            <Stat label="Тривалість">{fmtDuration(c.durationMs)}</Stat>
          </dl>
          {[...c.missing, ...c.estimates].length > 0 && <ul>{[...c.missing, ...c.estimates].map((m) => <li key={m} className="dim">{m}</li>)}</ul>}
          <details><summary>Продажі ({c.sales.length})</summary>
            <ul className="fills">{c.sales.map((x) => <li key={x.transactionId}>{fmtDateTime(x.date)}: {fmtQty(x.matchedQty)} з {fmtQty(x.qty)} шт., <Isk v={x.gross} />, податок <Isk v={x.taxOfMatched} /> <small className="dim">({x.tax ? FEE_LINK_LABELS[x.tax.link] : 'немає запису, оцінка'})</small></li>)}</ul>
          </details>
        </td></tr>
      )}
    </>
  );
}

const fmtDuration = (ms: number) => {
  const h = ms / 3_600_000;
  return h < 48 ? `${Math.round(h * 10) / 10} год` : `${Math.round((h / 24) * 10) / 10} дн`;
};

function DisposeDialog({ row, now, onClose }: { row: InventoryRow; now: number; onClose: () => void }) {
  const [qty, setQty] = useState(row.unexplainedQty ?? 1);
  const [kind, setKind] = useState<DispositionKind>('consumed');
  const [note, setNote] = useState('');
  const save = () => {
    ledgerNotesStore.set((n) => ({ ...n, dispositions: { ...n.dispositions, [row.typeId]: [...(n.dispositions[row.typeId] ?? []), { qty, kind, at: now, note: note.slice(0, 300) }] } }));
    onClose();
  };
  return (
    <Dialog title={`Куди поділися: ${sde().name(row.typeId)}`} onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Скасувати</button><button type="button" className="btn primary" disabled={!(qty >= 1 && qty <= (row.unexplainedQty ?? 0))} onClick={save}>Зберегти</button></>}>
      <p>За обліком {fmtQty(row.accountingQty)} шт., у майні й ордерах {fmtQty(row.physicalQty ?? 0)}, не пояснено {fmtQty(row.unexplainedQty ?? 0)}.</p>
      <NumberInput label="Кількість" value={qty} onChange={(v) => setQty(Math.round(v ?? 0))} whole min={1} max={row.unexplainedQty ?? 1} />
      <Select label="Що з ними сталося" value={kind} options={(['consumed', 'personal', 'transferred', 'lost', 'sold'] as DispositionKind[]).map((k) => [k, DISPOSITION_LABELS[k]] as const)} onChange={setKind} hint="Використані й утрачені стають витратою за собівартістю в день позначки." />
      <label className="field"><span>Примітка</span><input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></label>
    </Dialog>
  );
}
