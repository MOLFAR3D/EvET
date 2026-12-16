// Finances (VERITAS): capital, results by activity, trade cycles and reconciliation of bookkeeping with
// the real assets. One engine (core/ledger.ts through state/ledger.ts) feeds this page, the capital
// breakdown in settings, the AI export and Neural Link.
import { useEffect, useMemo, useState } from 'react';
import { buildAssetTree, totalOf } from '../../core/assets';
import { capitalBreakdown } from '../../core/capital';
import { FEE_LINK_LABELS } from '../../core/fees';
import { diffIsk } from '../../core/finance';
import { fmtDateTime, fmtPct, fmtQty } from '../../core/format';
import {
  ACTIVITIES, ACTIVITY_LABELS, CONFIDENCE_HINTS, CONFIDENCE_LABELS, DISPOSITION_LABELS, ledgerCapital, PROVENANCE_LABELS, resultsByActivity,
  type Activity, type Confidence, type DispositionKind, type InventoryRow, type TradeCycle,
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
import { Badge, Dialog, Empty, Isk, ItemLink, NumberInput, Panel, Segmented, Select, Stat, cx } from '../components';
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

  const title = 'Фінанси';
  if (!acc || !data) return <><h1>{title}</h1><NeedCharacter /></>;
  if (!built || !result) return <><h1>{title}</h1><SyncBar acc={acc} /><NeedCharacter group="wallet" /></>;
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

  return (
    <>
      <h1>{title}: {acc.name}</h1>
      <RegisterExport spec={{ file: 'finance', build: () => financeReport(data, ledger, inventory, result, periodLabel, capital) }} />
      <SyncBar acc={acc} />
      <p className="dim">Тут NEXORA сама зводить гаманець, ордери, майно й ваші експерименти. Кожен результат має рівень довіри: <ConfidenceBadge c="confirmed" /> з записів гри, <ConfidenceBadge c="estimated" /> частину розподілено або оцінено, <ConfidenceBadge c="incomplete" /> бракує даних.</p>

      <Panel title="Капітал" side={<Source at={data.balance?.fetchedAt} />}>
        <dl className="stats">
          <Stat label="Гаманець"><Isk v={data.balance?.value ?? null} /></Stat>
          <Stat label="Вільно для нових угод" note={capital.availableNote}><Isk v={capital.available} /></Stat>
          <Stat label="В ордерах купівлі (ескроу)"><Isk v={capital.escrow} /></Stat>
          <Stat label="Виставлено на продаж" note="за цінами ваших ордерів, до податку"><Isk v={capital.sellListed} /></Stat>
          <Stat label="Товар за собівартістю" note={cap.inventoryConfirmed ? 'лише те, що є в майні ESI' : 'майно не синхронізовано: за обліком'}><Isk v={cap.inventoryAtCost} /></Stat>
          <Stat label="Фантомний залишок" note="облік каже «є», майно каже «немає»" tone={cap.phantomCost ? 'neg' : undefined}><Isk v={cap.phantomCost} /></Stat>
          <Stat label="Оцінка всього майна" note={assetsValue ? `продати зараз, ${fmtQty(assetsValue.unpriced)} предм. без ціни; ціни завантажує сторінка «Майно»` : 'майно не синхронізовано'}><Isk v={assetsValue?.immediate ?? null} /></Stat>
          <Stat label="Разом (оцінка)" note="гаманець + ескроу + ордери продажу + майно за ринком">{assetsValue?.immediate != null && capital.total !== null ? <Isk v={capital.total + assetsValue.immediate} /> : '—'}</Stat>
        </dl>
        <p className="dim">Історії капіталу немає: NEXORA не збирала знімків капіталу в минулому і не вигадує їх. Прогрес Omega на сторінці <a href="#/omega">Ціль Omega</a>.</p>
      </Panel>

      <Panel title="Результат за діяльністю" side={<ConfidenceBadge c={result.confidence} />}>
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
            <thead><tr><th>Діяльність</th><th>Дохід</th><th>Витрати</th><th>Чистий</th><th>Довіра</th></tr></thead>
            <tbody>{result.lines.map((l) => <tr key={l.activity}><td>{ACTIVITY_LABELS[l.activity]}</td><td><Isk v={l.income} /></td><td><Isk v={l.expenses} /></td><td><Isk v={l.net} signed /></td><td><ConfidenceBadge c={l.confidence} /></td></tr>)}</tbody>
            <tfoot><tr><th>Разом</th><td /><td /><td><Isk v={result.net} signed /></td><td /></tr></tfoot>
          </table></div>
        ) : <Empty>За період немає доходів і витрат.</Empty>}
        <dl className="stats">
          <Stat label="Вкладено в товар" note="купівлі за період: капітал, а не витрата"><Isk v={result.purchasesHeld} /></Stat>
          <Stat label="Контракти й перекази" note="переміщення капіталу, не дохід і не витрата">{result.capitalMoves.count ? <><Isk v={result.capitalMoves.in} /> / <Isk v={-result.capitalMoves.out} /></> : '—'}</Stat>
          <Stat label="Некласифіковано" note="цикли, продажі й записи без визначеної діяльності" tone={result.unclassified.cycles + result.unclassified.acquiredSales ? 'neg' : undefined}>{result.unclassified.cycles + result.unclassified.acquiredSales + result.unclassified.entries}</Stat>
        </dl>
        <p className="dim">«Невідомо» не рахується як торгівля: купити й продати ще не доказ перепродажу. Позначте діяльність у таблиці циклів нижче.</p>
      </Panel>

      <Panel title={`Торгові цикли: ${ledger.cycles.length}`} side={<Source at={data.transactions?.fetchedAt} />}>
        <Segmented label="Собівартість у циклі" value={method} options={[['fifo', 'FIFO'], ['wac', 'Середня ціна']]} onChange={(m) => costMethodStore.set(m)} />
        <p className="dim">{METHOD_LABELS[method]}. Цикл триває від першої купівлі, доки нічого не лишилося. Угоди, прив'язані до експерименту в <a href="#/journal">торговому журналі</a>, утворюють окремий цикл, і FIFO їх не чіпає.</p>
        {ledger.cycles.length ? (
          <div className="table-scroll tall"><table className="grid">
            <thead><tr><th>Предмет</th><th>Діяльність</th><th>Куплено / продано / лишилось</th><th>Виручка</th><th>Реалізовано</th><th><abbr className="term" title="Реалізований результат ÷ (собівартість проданого + комісії купівлі на нього)">ROI</abbr></th><th>Довіра</th></tr></thead>
            <tbody>{ledger.cycles.map((c) => (
              <CycleRow key={c.key} c={c} open={open === c.key} onToggle={() => setOpen(open === c.key ? null : c.key)} manual={notes.cycles[c.key] ?? null} rule={notes.typeRules[c.typeId] ?? null} onClassify={classify} />
            ))}</tbody>
          </table></div>
        ) : <Empty>Угод на ринку немає.</Empty>}
        <div className="row">
          <button type="button" className="btn small" disabled={!writable.length} onClick={record}>{writable.length ? `Записати завершені торгові цикли в журнал операцій: ${writable.length}` : 'Нових завершених торгових циклів немає'}</button>
          {candidates.length > writable.length && <small className="dim">{candidates.length - writable.length} циклів пропущено: їхні дні вже записано в журнал операцій з гаманця, інакше вийшло б двічі.</small>}
        </div>
      </Panel>

      <Panel title="Звірка майна" side={<Source at={data.assets?.fetchedAt} what="майно ESI" />}>
        <p className="dim">Облік (купівлі мінус продажі) не завжди дорівнює тому, що є: предмет могли використати, передати чи втратити. NEXORA не вирішує це сама, лише показує розбіжність. Вкажіть, куди поділися одиниці.</p>
        {nodata && <p className="warn">Майно не синхронізовано: фізичний залишок невідомий.</p>}
        {inventory.length ? (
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
        ) : <Empty>Залишків за обліком немає.</Empty>}
        {phantom.length > 0 && <p className="dim">Фантомні залишки не входять у «Товар за собівартістю» і не зменшують вільний бюджет.</p>}
      </Panel>

      <Panel title={`Продажі без відомої купівлі: ${ledger.acquired.length}`}>
        <p className="dim">Купівлі в історії ESI немає: товар видобуто, знайдено, вироблено, отримано контрактом або куплено понад 30 днів тому. Діяльність визначено за категорією предмета, якщо це можливо.</p>
        {ledger.acquired.length ? (
          <div className="table-scroll"><table className="grid">
            <thead><tr><th>Предмет</th><th>Коли</th><th>Кількість</th><th>Виручка</th><th>Податок</th><th>Діяльність</th></tr></thead>
            <tbody>{ledger.acquired.slice(0, 200).map((a) => (
              <tr key={`${a.transactionId}:${a.qty}`}>
                <td><ItemLink id={a.typeId} name={sde().name(a.typeId)} /></td><td>{fmtDateTime(a.date)}</td><td className="num">{fmtQty(a.qty)}</td><td><Isk v={a.gross} /></td>
                <td>{a.tax ? <Isk v={a.tax.amount} /> : <Badge tone="bad">немає запису</Badge>}</td>
                <td><Select label="Діяльність" value={notes.typeRules[a.typeId] ?? ''} options={[['', `${ACTIVITY_LABELS[a.classification.activity]} (${PROVENANCE_LABELS[a.classification.provenance]})`], ...ACT_OPTIONS]} onChange={(v) => setNotes((n) => {
                  const typeRules = { ...n.typeRules };
                  if (v) typeRules[a.typeId] = v as Activity;
                  else delete typeRules[a.typeId];
                  return { ...n, typeRules };
                })} /></td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <Empty>Таких продажів немає.</Empty>}
      </Panel>

      {(ledger.warnings.length > 0 || ledger.unallocatedFees > 0 || ledger.itemFees.length > 0) && (
        <Panel title="Попередження звірки">
          <ul>
            {ledger.warnings.map((w) => <li key={w}>{w}</li>)}
            {ledger.unallocatedFees > 0 && <li>Брокерські комісії без прив'язки в дні без угод: <Isk v={ledger.unallocatedFees} />. Вони йдуть у «Невідомо».</li>}
            {ledger.itemFees.map((f) => <li key={f.typeId}>Комісії ордерів {sde().name(f.typeId)} поза циклами: <Isk v={f.amount} /> (ордер виставлено на товар, купівлі якого немає в історії).</li>)}
          </ul>
        </Panel>
      )}
      {dispose && <DisposeDialog row={dispose} now={now} onClose={() => setDispose(null)} />}
    </>
  );
}

function CycleRow({ c, open, onToggle, manual, rule, onClassify }: { c: TradeCycle; open: boolean; onToggle: () => void; manual: Activity | null; rule: Activity | null; onClassify: (c: TradeCycle, a: Activity | '', all: boolean) => void }) {
  return (
    <>
      <tr>
        <td><button type="button" className="link" aria-expanded={open} onClick={onToggle}>{sde().name(c.typeId)}</button>{c.experiment && <Badge tone="info" title={c.experiment.name}>експеримент</Badge>}{c.end === null && <Badge>відкритий</Badge>}<br /><small className="dim">{fmtDateTime(c.start)}{c.end ? ` – ${fmtDateTime(c.end)}` : ''}</small></td>
        <td>{ACTIVITY_LABELS[c.classification.activity]}{c.classification.suggested && <small className="dim"><br />схоже на: {ACTIVITY_LABELS[c.classification.suggested]}</small>}</td>
        <td className="num">{fmtQty(c.boughtQty)} / {fmtQty(c.soldQty)} / {fmtQty(c.remainingQty)}</td>
        <td><Isk v={c.grossRevenue} /></td>
        <td><Isk v={c.matchedQty ? c.realizedNet : null} signed /></td>
        <td className="num">{c.roi === null ? '—' : fmtPct(c.roi)}</td>
        <td>{c.soldQty > 0 ? <ConfidenceBadge c={c.confidence} /> : <span className="dim" title="Продажів ще немає, реалізованого результату немає">—</span>}</td>
      </tr>
      {open && (
        <tr className="detail"><td colSpan={7}>
          <div className="row">
            <Select label="Діяльність цього циклу" hint="Навіщо купували й продавали. «Невідомо» не рахується як торгівля." value={manual ?? ''} options={[['', 'як визначено'], ...ACT_OPTIONS]} onChange={(v) => onClassify(c, v, false)} />
            <Select label={`Усі цикли ${sde().name(c.typeId)}`} value={rule ?? ''} options={[['', 'без правила'], ...ACT_OPTIONS]} hint="Правило для всіх циклів цього предмета, теперішніх і майбутніх." onChange={(v) => onClassify(c, v, true)} />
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
