// Export of the finance page: the same ledger, period results and inventory reconciliation the page
// shows, so the receiving AI does not have to rebuild totals from raw transactions.

import { sumIsk } from '../../core/finance';
import type { CharacterData } from '../../core/capsuleer';
import type { CapitalBreakdown } from '../../core/capital';
import { FEE_LINK_LABELS } from '../../core/fees';
import { ACTIVITY_LABELS, ACTIVITY_NOTES, CONFIDENCE_LABELS, DISPOSITION_LABELS, MOVE_LABELS, PROVENANCE_LABELS, REVENUE_ONLY, TRADE_STATUS_LABELS, type InventoryRow, type Ledger, type PeriodResult } from '../../core/ledger';
import { METHOD_LABELS } from '../../core/reconcile';
import { fact, isk, type DataSource, type ReportInput } from '../../core/report';
import { sde } from '../../state/app';

type Built = Omit<ReportInput, 'character'>;
const esi = (what: string, at: number | undefined): DataSource => ({ name: `ESI персонажа: ${what}`, url: 'https://esi.evetech.net', at: at ?? null });
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

export const FINANCE_METHOD = [
  'Станційна торгівля: лише угоди, зареєстровані в NEXORA (експерименти торгового журналу), і предмети, які гравець позначив як торгівлю. Угоди гаманця до зареєстрованої угоди прив\'язує гравець або NEXORA автоматично: той самий предмет, після реєстрації, купівлі в межах запланованої кількості, продажі в межах купленого. Якщо підходять кілька угод або кількість не сходиться, NEXORA питає гравця. Одна угода гаманця належить лише одній торговій угоді.',
  'Порядок класифікації: рішення гравця (угода, група, предмет) → зареєстрована торгова угода → журнал операцій → тип запису гаманця ESI → категорія предмета → типова категорія. Інші продажі: «Продаж луту та майна», інші купівлі: «Загальні витрати». «Невідомо» лише тоді, коли жоден крок не підходить.',
  'Реалізований чистий результат торгівлі = виручка проданих одиниць − собівартість цих одиниць (FIFO або середня ціна в циклі) − податок з продажу − брокерські комісії циклу (комісії ордерів купівлі пропорційно проданим одиницям).',
  'ROI = реалізований чистий результат ÷ (собівартість проданих одиниць + їхня частка комісій купівлі) × 100. ROI за день = ROI ÷ тривалість циклу в днях (не менше години).',
  'Продаж луту та майна, руди, газу, PI: виручка мінус податок і комісії. Собівартість предмета невідома, тому це не прибуток. Руда, лід, газ і PI визначені за категорією предмета (оцінка).',
  'Податок з продажу: запис журналу з посиланням ESI на угоду, а якщо посилання немає, запис тієї ж секунди. Без запису податок оцінюється за ставкою з налаштувань і позначається як оцінка; результат тоді INCOMPLETE.',
  'Брокерська комісія: прив\'язується до ордера, виставленого або зміненого в ту саму секунду. ESI показує лише останню зміну ордера, тому інші комісії розподіляються пропорційно обороту дня (ESTIMATED). Виставлення й перевиставлення ESI не розрізняє.',
  'Купівлі зареєстрованої торгівлі є вкладенням капіталу в товар: собівартість стає витратою, коли товар продано або гравець позначив його використаним. Інші купівлі одразу є загальними витратами.',
  'Перекази гравців і власних персонажів, виплати з рахунку корпорації, прямий обмін і контракти є переміщенням капіталу, а не доходом чи витратою.',
];

export function financeReport(d: CharacterData, l: Ledger, inv: readonly InventoryRow[], r: PeriodResult, period: string, capital: CapitalBreakdown | null): Built {
  const name = (id: number) => sde().name(id);
  const cycles = l.cycles;
  const phantom = inv.filter((x) => x.status === 'phantom');
  const trading = r.lines.find((x) => x.activity === 'trading') ?? null;
  return {
    module: { id: 'finance', title: 'Фінанси: результати за діяльністю, торгові угоди, операції гаманця, звірка товару' },
    parameters: [fact('Період', period, 'user'), fact('Від', iso(r.from), 'user'), fact('До (не включно)', iso(r.to), 'user'), fact('Метод собівартості в циклі', METHOD_LABELS[l.method], 'user')],
    sections: [
      { title: 'Підсумок', facts: [
        fact('Баланс гаманця', isk(d.balance?.value ?? null), 'character', 'ISK'),
        fact('Прибуток станційної торгівлі за період (реалізований)', isk(trading?.net ?? 0), trading && trading.confidence !== 'confirmed' ? 'estimate' : 'calculated', 'ISK', trading ? CONFIDENCE_LABELS[trading.confidence] : 'зареєстрованих продажів немає'),
        fact('Рух грошей за період, усі діяльності', isk(r.net), r.confidence === 'confirmed' ? 'calculated' : 'estimate', 'ISK', `${CONFIDENCE_LABELS[r.confidence]}; не прибуток: виручка від продажів без собівартості й загальні витрати`),
        fact('Вкладено в торговий товар за період (купівлі зареєстрованої торгівлі, не витрати)', isk(r.purchasesHeld), 'character', 'ISK'),
        ...r.capitalMoves.kinds.flatMap((k) => [fact(`${MOVE_LABELS[k.kind]}: надійшло`, isk(k.in), 'character', 'ISK', 'не дохід'), fact(`${MOVE_LABELS[k.kind]}: вибуло`, isk(k.out), 'character', 'ISK', 'не витрата')]),
        fact('Некласифіковано за період', r.unclassified.cycles + r.unclassified.flows + r.unclassified.entries, 'calculated', undefined, 'не враховано як торгівлю'),
        fact('Угоди гаманця, що чекають рішення гравця', l.ambiguous.length, 'calculated'),
        fact('Торговий товар на руках за собівартістю (лише підтверджений майном)', isk(capital?.inventoryAtCost ?? null), 'calculated', 'ISK'),
        fact('Фантомний залишок за собівартістю', isk(sumIsk(phantom.map((x) => x.phantomCost ?? 0))), 'calculated', 'ISK', 'облік каже «є», майно ESI каже «немає»'),
      ] },
      { title: 'Результат за діяльністю', tables: [{ title: 'Діяльності', origin: 'calculated', note: 'Торгові результати за днем продажу, комісії за днем оплати. Прибуток лише в рядку, де «Що це» = реалізований прибуток.', columns: ['Діяльність', 'Надійшло, ISK', 'Витрати, ISK', 'Підсумок, ISK', 'Що це', 'Довіра', 'Пояснення'],
        rows: r.lines.map((x) => [ACTIVITY_LABELS[x.activity], isk(x.income), isk(x.expenses), isk(x.net), x.isProfit ? 'реалізований прибуток' : REVENUE_ONLY.has(x.activity) ? 'виручка мінус податки й комісії, не прибуток' : 'дохід або витрата', CONFIDENCE_LABELS[x.confidence], ACTIVITY_NOTES[x.activity] ?? null]) }] },
      { title: 'Торгові угоди NEXORA', tables: [{ title: 'Стан зареєстрованих угод', origin: 'calculated', columns: ['Експеримент', 'Угода', 'Стан', 'Етап', 'План', 'Куплено', 'Продано', 'Прив\'язка угод', 'Цикл', 'Що потребує уваги'],
        rows: l.trades.map((t) => [t.experimentName, t.tradeName, TRADE_STATUS_LABELS[t.status], TRADE_STATUS_LABELS[t.stage], t.plannedQty, t.boughtQty, t.soldQty, t.link === 'auto' ? 'автоматично' : t.link === 'player' ? 'гравець' : 'немає', t.cycleKey, t.attention.join(' ') || null]) },
        { title: 'Угоди гаманця, що чекають рішення', origin: 'calculated', columns: ['transaction_id', 'Предмет', 'Час', 'Дія', 'Кількість', 'Ціна, ISK', 'Чому', 'Можливі угоди'],
          rows: l.ambiguous.map((a) => [a.transactionId, name(a.typeId), iso(a.date), a.isBuy ? 'купівля' : 'продаж', a.qty, isk(a.unitPrice), a.reason, a.candidates.map((c) => c.label).join('; ')]) }] },
      { title: 'Торгові цикли', tables: [{ title: 'Цикли', origin: 'calculated', columns: ['Ключ', 'Предмет', 'Джерело', 'Експеримент', 'Діяльність', 'Визначено', 'Початок', 'Кінець', 'Куплено', 'Собівартість купівель, ISK', 'Продано', 'Виручка, ISK', 'Собівартість проданого, ISK', 'Податок записаний, ISK', 'Податок оцінений, ISK', 'Брокерські купівлі (частка), ISK', 'Брокерські продажу, ISK', 'Брокерські розподілені, ISK', 'Підтверджено, ISK', 'Оцінкові поправки, ISK', 'Реалізовано, ISK', 'ROI, %', 'Залишок', 'Собівартість залишку, ISK', 'Довіра', 'Чого бракує'],
        rows: cycles.map((c) => [c.key, name(c.typeId), c.source === 'experiment' ? 'експеримент' : 'історія', c.experiment?.name ?? null, ACTIVITY_LABELS[c.classification.activity], PROVENANCE_LABELS[c.classification.provenance], iso(c.start), iso(c.end), c.boughtQty, isk(c.acquisitionCost), c.soldQty, isk(c.grossRevenue), isk(c.matchedCost), isk(c.salesTax.recorded), isk(c.salesTax.estimated), isk(c.brokerFees.buyApplicable), isk(c.brokerFees.sell), isk(c.brokerFees.allocated), isk(c.confirmedSubtotal), isk(c.estimatedAdjustment), isk(c.realizedNet), c.roi === null ? null : Math.round(c.roi * 100) / 100, c.remainingQty, isk(c.remainingCost), CONFIDENCE_LABELS[c.confidence], [...c.missing, ...c.estimates].join(' ')]) }] },
      { title: 'Угоди циклів', tables: [{ title: 'Продажі', origin: 'character', columns: ['Цикл', 'transaction_id', 'Час', 'Кількість', 'Зіставлено', 'Виручка, ISK', 'Собівартість, ISK', 'Податок, ISK', 'Звідки податок'],
        rows: cycles.flatMap((c) => c.sales.map((s) => [c.key, s.transactionId, iso(s.date), s.qty, s.matchedQty, isk(s.gross), isk(s.cost), isk(s.taxOfMatched), s.tax ? FEE_LINK_LABELS[s.tax.link] : `оцінка за ставкою ${c.salesTax.rate}%`])) }] },
      { title: 'Звірка майна', tables: [{ title: 'Облік проти майна ESI', origin: 'calculated', columns: ['Предмет', 'За обліком', 'Собівартість за обліком, ISK', 'В ангарі', 'Встановлено', 'У трюмі', 'Інше', 'Виставлено', 'Пояснено гравцем', 'Не пояснено', 'Фантомна собівартість, ISK', 'Стан'],
        rows: inv.map((x) => [name(x.typeId), x.accountingQty, isk(x.accountingCost), x.physical?.available ?? null, x.physical?.fitted ?? null, x.physical?.cargo ?? null, x.physical?.other ?? null, x.physical?.listed ?? null, x.disposed.map((p) => `${DISPOSITION_LABELS[p.kind]}: ${p.qty}`).join(', ') || null, x.unexplainedQty, isk(x.phantomCost), x.status]) }] },
      { title: 'Операції гаманця поза торгівлею', tables: [{ title: 'Продажі й купівлі за діяльністю', origin: 'character', note: 'Сума продажу є виручкою, а не прибутком: собівартість предмета невідома.', columns: ['transaction_id', 'Предмет', 'Час', 'Дія', 'Кількість', 'Сума, ISK', 'Податок, ISK', 'Податок оцінено', 'Діяльність', 'Визначено', 'Пояснення'],
        rows: l.flows.slice(0, 500).map((a) => [a.transactionId, name(a.typeId), iso(a.date), a.side === 'sale' ? 'продаж' : 'купівля', a.qty, isk(a.gross), a.side === 'sale' ? isk(a.taxAmount) : null, a.taxEstimated, ACTIVITY_LABELS[a.classification.activity], PROVENANCE_LABELS[a.classification.provenance], a.classification.reason]) }] },
    ],
    sources: [esi('угоди ринку', d.transactions?.fetchedAt), esi('журнал гаманця', d.journal?.fetchedAt), esi('ордери та історія ордерів', d.orderHistory?.fetchedAt ?? d.orders?.fetchedAt), esi('майно', d.assets?.fetchedAt)],
    warnings: [...l.warnings, ...(r.partial ? ['Журнал гаманця ESI не сягає початку періоду: результат неповний.'] : [])],
    missing: [
      ...(l.ambiguous.length ? [`${l.ambiguous.length} угод гаманця можуть належати зареєстрованим торговим угодам: гравець ще не підтвердив.`] : []),
      ...(phantom.length ? [`Для ${phantom.length} предметів облік більший за майно: гравець не вказав, куди поділися одиниці.`] : []),
      ...(d.assets ? [] : ['Майно не синхронізовано: фізичний залишок невідомий.']),
    ],
    methodology: FINANCE_METHOD,
    limitations: ['ESI зберігає угоди й журнал гаманця близько 30 днів: старіші купівлі невідомі, тож продажі без купівлі не мають собівартості.', 'Корпоративні угоди не враховано: це не гроші персонажа.'],
    request: 'Проаналізуй фінанси за звітом NEXORA. Розрізняй прибуток станційної торгівлі (лише зареєстровані угоди), виручку від продажу луту та майна (не прибуток, собівартість невідома), PvE, місії, видобуток, загальні витрати й перекази (не дохід). Перевір торгові цикли: собівартість, податки, брокерські, ROI і рівень довіри; стан угод і угоди, що чекають рішення. Укажи, що підтверджено, що оцінено, чого бракує. Не перераховуй підсумки заново, а перевір їх і знайди помилкові припущення.',
    payload: { ledger: { method: l.method, cycles, trades: l.trades, ambiguous: l.ambiguous, flows: l.flows, flowFees: l.flowFees, conflicts: l.conflicts, warnings: l.warnings }, period: r, inventory: inv, capital },
  };
}
