// Export of the finance page: the same ledger, period results and inventory reconciliation the page
// shows, so the receiving AI does not have to rebuild totals from raw transactions.

import type { CharacterData } from '../../core/capsuleer';
import type { CapitalBreakdown } from '../../core/capital';
import { FEE_LINK_LABELS } from '../../core/fees';
import { ACTIVITY_LABELS, CONFIDENCE_LABELS, DISPOSITION_LABELS, PROVENANCE_LABELS, type InventoryRow, type Ledger, type PeriodResult } from '../../core/ledger';
import { METHOD_LABELS } from '../../core/reconcile';
import { fact, isk, type DataSource, type ReportInput } from '../../core/report';
import { sde } from '../../state/app';

type Built = Omit<ReportInput, 'character'>;
const esi = (what: string, at: number | undefined): DataSource => ({ name: `ESI персонажа: ${what}`, url: 'https://esi.evetech.net', at: at ?? null });
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

export const FINANCE_METHOD = [
  'Цикл торгівлі: для експерименту рівно прив\'язані гравцем угоди; для решти предмета від першої купівлі до моменту, коли нічого не лишилося. FIFO чи середня ціна діють лише всередині циклу й ніколи не переносять угоди експерименту.',
  'Реалізований чистий результат = виручка проданих одиниць − собівартість цих одиниць − податок з продажу − брокерські комісії циклу (комісії ордерів купівлі пропорційно проданим одиницям).',
  'ROI = реалізований чистий результат ÷ (собівартість проданих одиниць + їхня частка комісій купівлі) × 100. ROI за день = ROI ÷ тривалість циклу в днях (не менше години).',
  'Податок з продажу: запис журналу з посиланням ESI на угоду, а якщо посилання немає, запис тієї ж секунди. Без запису податок оцінюється за ставкою з налаштувань і позначається як оцінка; результат тоді INCOMPLETE.',
  'Брокерська комісія: прив\'язується до ордера, виставленого або зміненого в ту саму секунду. ESI показує лише останню зміну ордера, тому інші комісії розподіляються між циклами пропорційно обороту дня (ESTIMATED). Виставлення й перевиставлення ESI не розрізняє.',
  'Діяльність визначається доказами (тип запису гаманця, категорія предмета, прив\'язка до експерименту) або гравцем. Купити й продати ще не означає торгувати: такий цикл лишається «Невідомо», доки гравець не підтвердить.',
  'Купівлі на ринку є вкладенням капіталу в товар, а не витратою: собівартість стає витратою, коли товар продано або гравець позначив його використаним.',
];

export function financeReport(d: CharacterData, l: Ledger, inv: readonly InventoryRow[], r: PeriodResult, period: string, capital: CapitalBreakdown | null): Built {
  const name = (id: number) => sde().name(id);
  const cycles = l.cycles;
  const phantom = inv.filter((x) => x.status === 'phantom');
  return {
    module: { id: 'finance', title: 'Фінанси: результати за діяльністю, торгові цикли, звірка майна' },
    parameters: [fact('Період', period, 'user'), fact('Від', iso(r.from), 'user'), fact('До (не включно)', iso(r.to), 'user'), fact('Метод собівартості в циклі', METHOD_LABELS[l.method], 'user')],
    sections: [
      { title: 'Підсумок', facts: [
        fact('Баланс гаманця', isk(d.balance?.value ?? null), 'character', 'ISK'),
        fact('Чистий результат за період (усі діяльності)', isk(r.net), r.confidence === 'confirmed' ? 'calculated' : 'estimate', 'ISK', CONFIDENCE_LABELS[r.confidence]),
        fact('Вкладено в товар за період (купівлі, не витрати)', isk(r.purchasesHeld), 'character', 'ISK'),
        fact('Переміщення капіталу (контракти, перекази): надійшло', isk(r.capitalMoves.in), 'character', 'ISK', 'не дохід'),
        fact('Переміщення капіталу: вибуло', isk(r.capitalMoves.out), 'character', 'ISK', 'не витрата'),
        fact('Некласифіковані цикли за період', r.unclassified.cycles, 'calculated', undefined, 'не враховано як торгівлю'),
        fact('Продажі без відомої купівлі невідомого походження', r.unclassified.acquiredSales, 'calculated'),
        fact('Товар на руках за собівартістю (лише підтверджений майном)', isk(capital?.inventoryAtCost ?? null), 'calculated', 'ISK'),
        fact('Фантомний залишок за собівартістю', isk(phantom.reduce((s, x) => s + (x.phantomCost ?? 0), 0)), 'calculated', 'ISK', 'облік каже «є», майно ESI каже «немає»'),
      ] },
      { title: 'Результат за діяльністю', tables: [{ title: 'Діяльності', origin: 'calculated', note: 'Торгові результати за днем продажу, комісії за днем оплати.', columns: ['Діяльність', 'Дохід, ISK', 'Витрати, ISK', 'Чистий, ISK', 'Довіра'],
        rows: r.lines.map((x) => [ACTIVITY_LABELS[x.activity], isk(x.income), isk(x.expenses), isk(x.net), CONFIDENCE_LABELS[x.confidence]]) }] },
      { title: 'Торгові цикли', tables: [{ title: 'Цикли', origin: 'calculated', columns: ['Ключ', 'Предмет', 'Джерело', 'Експеримент', 'Діяльність', 'Визначено', 'Початок', 'Кінець', 'Куплено', 'Собівартість купівель, ISK', 'Продано', 'Виручка, ISK', 'Собівартість проданого, ISK', 'Податок записаний, ISK', 'Податок оцінений, ISK', 'Брокерські купівлі (частка), ISK', 'Брокерські продажу, ISK', 'Брокерські розподілені, ISK', 'Підтверджено, ISK', 'Оцінкові поправки, ISK', 'Реалізовано, ISK', 'ROI, %', 'Залишок', 'Собівартість залишку, ISK', 'Довіра', 'Чого бракує'],
        rows: cycles.map((c) => [c.key, name(c.typeId), c.source === 'experiment' ? 'експеримент' : 'історія', c.experiment?.name ?? null, ACTIVITY_LABELS[c.classification.activity], PROVENANCE_LABELS[c.classification.provenance], iso(c.start), iso(c.end), c.boughtQty, isk(c.acquisitionCost), c.soldQty, isk(c.grossRevenue), isk(c.matchedCost), isk(c.salesTax.recorded), isk(c.salesTax.estimated), isk(c.brokerFees.buyApplicable), isk(c.brokerFees.sell), isk(c.brokerFees.allocated), isk(c.confirmedSubtotal), isk(c.estimatedAdjustment), isk(c.realizedNet), c.roi === null ? null : Math.round(c.roi * 100) / 100, c.remainingQty, isk(c.remainingCost), CONFIDENCE_LABELS[c.confidence], [...c.missing, ...c.estimates].join(' ')]) }] },
      { title: 'Угоди циклів', tables: [{ title: 'Продажі', origin: 'character', columns: ['Цикл', 'transaction_id', 'Час', 'Кількість', 'Зіставлено', 'Виручка, ISK', 'Собівартість, ISK', 'Податок, ISK', 'Звідки податок'],
        rows: cycles.flatMap((c) => c.sales.map((s) => [c.key, s.transactionId, iso(s.date), s.qty, s.matchedQty, isk(s.gross), isk(s.cost), isk(s.taxOfMatched), s.tax ? FEE_LINK_LABELS[s.tax.link] : `оцінка за ставкою ${c.salesTax.rate}%`])) }] },
      { title: 'Звірка майна', tables: [{ title: 'Облік проти майна ESI', origin: 'calculated', columns: ['Предмет', 'За обліком', 'Собівартість за обліком, ISK', 'В ангарі', 'Встановлено', 'У трюмі', 'Інше', 'Виставлено', 'Пояснено гравцем', 'Не пояснено', 'Фантомна собівартість, ISK', 'Стан'],
        rows: inv.map((x) => [name(x.typeId), x.accountingQty, isk(x.accountingCost), x.physical?.available ?? null, x.physical?.fitted ?? null, x.physical?.cargo ?? null, x.physical?.other ?? null, x.physical?.listed ?? null, x.disposed.map((p) => `${DISPOSITION_LABELS[p.kind]}: ${p.qty}`).join(', ') || null, x.unexplainedQty, isk(x.phantomCost), x.status]) }] },
      { title: 'Продажі без відомої купівлі', tables: [{ title: 'Походження невідоме або з видобутку чи здобичі', origin: 'character', columns: ['transaction_id', 'Предмет', 'Час', 'Кількість', 'Виручка, ISK', 'Податок, ISK', 'Діяльність', 'Визначено', 'Пояснення'],
        rows: l.acquired.slice(0, 300).map((a) => [a.transactionId, name(a.typeId), iso(a.date), a.qty, isk(a.gross), isk(a.tax?.amount ?? null), ACTIVITY_LABELS[a.classification.activity], PROVENANCE_LABELS[a.classification.provenance], a.classification.reason]) }] },
    ],
    sources: [esi('угоди ринку', d.transactions?.fetchedAt), esi('журнал гаманця', d.journal?.fetchedAt), esi('ордери та історія ордерів', d.orderHistory?.fetchedAt ?? d.orders?.fetchedAt), esi('майно', d.assets?.fetchedAt)],
    warnings: [...l.warnings, ...(r.partial ? ['Журнал гаманця ESI не сягає початку періоду: результат неповний.'] : [])],
    missing: [
      ...(l.unallocatedFees ? [`Брокерські комісії без прив'язки в дні без угод: ${l.unallocatedFees} ISK.`] : []),
      ...(phantom.length ? [`Для ${phantom.length} предметів облік більший за майно: гравець не вказав, куди поділися одиниці.`] : []),
      ...(d.assets ? [] : ['Майно не синхронізовано: фізичний залишок невідомий.']),
    ],
    methodology: FINANCE_METHOD,
    limitations: ['ESI зберігає угоди й журнал гаманця близько 30 днів: старіші купівлі невідомі, тож продажі без купівлі не мають собівартості.', 'Корпоративні угоди не враховано: це не гроші персонажа.'],
    request: 'Проаналізуй фінанси за звітом NEXORA. Перевір торгові цикли: собівартість, податки, брокерські, ROI і рівень довіри. Укажи, які результати підтверджені, які оцінені, чого бракує, і які некласифіковані цикли чи фантомні залишки варто пояснити. Не перераховуй підсумки заново, якщо вони вже є, а перевір їх і знайди помилкові припущення.',
    payload: { ledger: { method: l.method, cycles, acquired: l.acquired, itemFees: l.itemFees, unallocatedFees: l.unallocatedFees, conflicts: l.conflicts, warnings: l.warnings }, period: r, inventory: inv, capital },
  };
}
