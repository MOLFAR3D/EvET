// Exports of the pilot pages: wallet, my orders, trading results, assets and the Omega goal. Built from the
// values the pages show. Tokens never reach these functions: they get synchronized data, not accounts.

import type { AssetPlace } from '../../core/assets';
import type { CharacterData } from '../../core/capsuleer';
import type { OmegaGoal, OmegaProgress } from '../../core/omega';
import type { OrderView, PortfolioSummary } from '../../core/portfolio';
import { FLAG_LABELS } from '../../core/portfolio';
import { METHOD_LABELS, type CostMethod, type Reconciliation, type TradingDay } from '../../core/reconcile';
import { fact, isk, num, type DataSource, type ReportInput } from '../../core/report';
import type { WalletEntry } from '../../core/capsuleer';
import type { WalletSummary } from '../../core/wallet';
import { sde } from '../../state/app';

type Built = Omit<ReportInput, 'character'>;
const esi = (what: string, at: number | undefined): DataSource =>
  ({ name: `ESI персонажа: ${what}`, url: 'https://esi.evetech.net', at: at ?? null });
const iso = (ms: number) => new Date(ms).toISOString();

export function walletReport(d: CharacterData, period: string, range: { from: number; to: number }, s: WalletSummary, realized: { realized: number; sales: number; unmatched: number } | null, method: CostMethod, journal: readonly WalletEntry[]): Built {
  return {
    module: { id: 'wallet', title: 'Гаманець персонажа' },
    parameters: [fact('Період', period, 'user'), fact('Від', iso(range.from), 'user'), fact('До (не включно)', iso(range.to), 'user'), fact('Метод собівартості', METHOD_LABELS[method], 'user')],
    sections: [
      { title: 'Рух грошей', facts: [
        fact('Баланс зараз', isk(d.balance?.value ?? null), 'character', 'ISK'),
        fact('Баланс на початку періоду (за журналом)', isk(s.balanceStart), 'character', 'ISK'), fact('Баланс у кінці періоду (за журналом)', isk(s.balanceEnd), 'character', 'ISK'),
        fact('Зміна балансу за період (усі надходження − усі списання)', isk(s.netCashFlow), 'calculated', 'ISK', 'це рух грошей, а не прибуток'),
        fact('Заробіток без продажів (нагороди, виплати, інше)', isk(s.operatingIn), 'calculated', 'ISK'),
        fact('Витрати без купівель (комісії, податки, інше)', isk(s.operatingOut), 'calculated', 'ISK'),
        fact('Ринкові комісії й податки', isk(s.marketCosts), 'calculated', 'ISK'),
        fact('Записів журналу в періоді', s.entries, 'character'),
      ] },
      { title: 'Реалізований прибуток торгівлі', facts: realized ? [
        fact('Після податку, до брокерських', isk(realized.realized), 'calculated', 'ISK', 'лише продажі з відомою купівлею'),
        fact('Продажів у періоді', realized.sales, 'calculated'), fact('Продажів без відомої купівлі', realized.unmatched, 'calculated', undefined, 'прибуток для них не рахується'),
      ] : [fact('Реалізований прибуток', null, 'missing', undefined, 'немає угод або журналу')] },
      { title: 'Статті за період', tables: [{ title: 'Статті', origin: 'calculated', columns: ['Стаття', 'Надійшло, ISK', 'Списано, ISK', 'Записів'], rows: s.lines.map((l) => [l.label, isk(l.in), isk(l.out), l.count]) }] },
      { title: 'Записи журналу', tables: [{ title: 'Останні 100 записів періоду', origin: 'character', note: 'Описи записів не включено: вони містять імена інших гравців.',
        columns: ['Час', 'Тип', 'Сума, ISK', 'Баланс, ISK'],
        rows: journal.filter((e) => e.date >= range.from && e.date < range.to).sort((a, b) => b.date - a.date).slice(0, 100).map((e) => [iso(e.date), e.refType, isk(e.amount), isk(e.balance)]) }] },
    ],
    sources: [esi('журнал гаманця', d.journal?.fetchedAt), esi('баланс', d.balance?.fetchedAt), esi('угоди ринку', d.transactions?.fetchedAt)],
    warnings: s.partial ? ['Отриманий журнал починається пізніше за початок періоду: ESI зберігає записи близько 30 днів. Зведення може бути неповним.'] : [],
    methodology: [
      'Рух грошей = сума всіх надходжень − сума всіх списань. Продаж товару повертає вкладені раніше гроші, тому він не є прибутком.',
      `Реалізований прибуток: ${METHOD_LABELS[method]}. Податок з продажу береться з журналу. Брокерські в ESI не прив'язані до предмета, тому не віднімаються від реалізованого.`,
    ],
    limitations: ['ESI дає журнал і угоди приблизно за 30 днів. Купівлі раніше невідомі: такі продажі без собівартості.'],
    request: 'Проаналізуй фінанси персонажа за цим звітом NEXORA. Відділи рух грошей, виручку, реалізований прибуток і витрати, знайди найбільші статті витрат і що варто змінити. Не вважай увесь дохід прибутком.',
    payload: { period, range, summary: s, realized, method },
  };
}

export function portfolioReport(d: CharacterData, views: readonly OrderView[], sum: PortfolioSummary, marketAt: number | null, placeOf: (id: number) => string): Built {
  return {
    module: { id: 'portfolio', title: 'Мої ордери на ринку' },
    sections: [
      { title: 'Зведення', facts: [
        fact('Ордерів на купівлю', sum.buyOrders, 'character'), fact('Ордерів на продаж', sum.sellOrders, 'character'),
        fact('Ескроу (гроші в ордерах на купівлю)', isk(sum.escrow), 'character', 'ISK'), fact('Товар у продажу за цінами ордерів', isk(sum.sellValue), 'calculated', 'ISK'),
        fact('Капітал в ордерах разом', isk(sum.exposure), 'calculated', 'ISK'), fact('Потребують уваги', sum.attention, 'calculated'),
      ] },
      { title: 'Активні ордери', tables: [{ title: 'Ордери й конкуренція', origin: 'calculated', note: 'Конкуренція з публічних ордерів регіону. «Попереду»: обсяг за кращою ціною в тій самій станції.',
        columns: ['Предмет', 'Бік', 'Ціна, ISK', 'Чисті з од., ISK', 'Собівартість од., ISK', 'Виконано', 'Всього', 'Станція', 'Завершиться', 'Найкраща ціна конкурентів', 'Попереду, шт.', 'Може бути попереду', 'Капітал, ISK', 'Стан'],
        rows: views.map((v) => [sde().name(v.order.typeId), v.order.isBuy ? 'купівля' : 'продаж', v.order.price, num(v.netPerUnit), num(v.costPerUnit), v.filled, v.order.volumeTotal, placeOf(v.order.locationId), iso(v.expiresAt),
          v.competition ? v.competition.best : 'не перевірено', v.competition?.aheadVolume ?? null, v.competition?.maybeAhead ?? null, isk(v.exposure), v.flags.map((f) => FLAG_LABELS[f]).join(', ')]) }] },
    ],
    sources: [esi('ордери (кеш ESI 20 хв)', d.orders?.fetchedAt), { name: 'ESI: публічні ордери регіонів для порівняння', url: 'https://esi.evetech.net', at: marketAt, freshness: marketAt ? 'fresh' : 'unknown' }],
    warnings: marketAt ? [] : ['Ринок ще не порівняно: стан конкуренції невідомий.'],
    methodology: ['Чисті з одиниці продажу = ціна − податок − брокер продажу. Собівартість з реконсиляції угод гаманця.', '«Може бути попереду»: ордер на купівлю в іншій станції з дальністю, що може охоплювати вашу; точна перевірка потребує карти стрибків.'],
    limitations: ['NEXORA не змінює й не скасовує ордери: це лише підказки. ESI не показує черговість ордерів з однаковою ціною.'],
    request: 'Переглянь мої ордери за звітом NEXORA: які перебиті, які скоро завершаться, де продаж нижче собівартості, скільки капіталу заморожено. Порадь, що перевиставити, а що закрити, з урахуванням комісії за зміну ціни. Дії в грі виконую я сам.',
    payload: { summary: sum, orders: views },
  };
}

export function tradingReport(d: CharacterData, rec: Reconciliation, days: readonly TradingDay[]): Built {
  return {
    module: { id: 'trading', title: 'Результати торгівлі (реконсиляція угод)' },
    parameters: [fact('Метод собівартості', METHOD_LABELS[rec.method], 'user')],
    sections: [
      { title: 'Підсумок', facts: [
        fact('Реалізований прибуток після податку, до брокерських', isk(rec.realized), 'calculated', 'ISK'),
        fact('Продажів без відомої купівлі', rec.unmatchedSales, 'calculated', undefined, 'прибуток для них не рахується'),
        fact('Продажів без запису податку', rec.salesWithoutTax, 'calculated'), fact('Угод корпорації (пропущено)', rec.skippedCorporate, 'calculated'),
      ] },
      { title: 'За днями', tables: [{ title: 'Дні (UTC)', origin: 'calculated', columns: ['День', 'Виручка, ISK', 'Собівартість, ISK', 'Податок, ISK', 'Брокерські, ISK', 'Чистий результат, ISK', 'Продажів', 'Без купівлі'],
        rows: days.map((x) => [x.day, isk(x.gross), isk(x.cost), isk(x.salesTax), isk(x.brokerFees), isk(x.net), x.sales, x.unmatched]) }] },
      { title: 'За предметами', tables: [{ title: 'Предмети', origin: 'calculated', columns: ['Предмет', 'Куплено', 'Куплено на, ISK', 'Продано', 'Продано на, ISK', 'Зіставлено', 'Без купівлі', 'Реалізовано, ISK', 'Залишок, шт.', 'Собівартість залишку, ISK'],
        rows: rec.types.map((t) => [sde().name(t.typeId), t.boughtQty, isk(t.boughtValue), t.soldQty, isk(t.soldValue), t.matchedQty, t.unmatchedQty, t.matchedQty ? isk(t.realized) : null, t.openQty, isk(t.openCost)]) }] },
    ],
    sources: [esi('угоди ринку', d.transactions?.fetchedAt), esi('журнал гаманця', d.journal?.fetchedAt)],
    methodology: [`${METHOD_LABELS[rec.method]}.`, 'Продаж зіставляється лише з купівлями з історії ESI. Податок з продажу з журналу. Брокерські віднімаються по днях: ESI не прив\'язує їх до предмета.'],
    limitations: ['Історія угод близько 30 днів: старіші купівлі невідомі. Залишок оцінено за собівартістю, а не за ринком.'],
    request: 'Проаналізуй результати торгівлі за звітом NEXORA. Які предмети приносять реалізований прибуток, які ні, де бракує даних про купівлю, і як змінити торгівлю. Реалізований прибуток відділи від потенційного.',
    payload: { reconciliation: rec, days },
  };
}

export function assetsReport(d: CharacterData, places: readonly AssetPlace[], total: { immediate: number | null; passive: number | null; unpriced: number; items: number }, typeTotals: ReadonlyMap<number, number>, hub: string, placeOf: (id: number) => string, priced: number): Built {
  return {
    module: { id: 'assets', title: 'Майно персонажа' },
    location: [fact('Ринок оцінки', hub, 'user', undefined, 'ціни однієї станції')],
    sections: [
      { title: 'Оцінка', facts: [
        fact('Продати зараз ордерам на купівлю, після податку', isk(total.immediate), 'estimate', 'ISK'),
        fact('Виставити за найкращою ціною продажу, після комісій', isk(total.passive), 'estimate', 'ISK', 'не гарантія продажу'),
        fact('Предметів без ціни', total.unpriced, 'calculated', undefined, `з ${total.items}`), fact('Типів з цінами', priced, 'calculated', undefined, `з ${typeTotals.size}`),
      ] },
      { title: 'Місця', tables: [{ title: 'Місця зберігання', origin: 'calculated', columns: ['Місце', 'Предметів', 'Продати зараз, ISK', 'Виставити, ISK'], rows: places.map((p) => [placeOf(p.locationId), p.items, isk(p.total.immediate), isk(p.total.passive)]) }] },
      { title: 'Типи предметів', tables: [{ title: 'Кількість за типом', origin: 'character', columns: ['Предмет', 'type_id', 'Кількість'], rows: [...typeTotals].sort((a, b) => b[1] - a[1]).map(([id, q]) => [sde().name(id), id, q]) }] },
    ],
    sources: [esi('майно', d.assets?.fetchedAt), { name: `ESI: ринкові ордери ${hub}`, url: 'https://esi.evetech.net' }],
    warnings: ['Файл містить місця зберігання майна: не публікуйте його.'],
    missing: total.unpriced ? [`${total.unpriced} предметів без ціни: копії креслень, рідкісні предмети або ціни не завантажено.`] : [],
    methodology: ['Продати зараз: найкраща ціна купівлі × кількість − податок. Виставити: найкраща ціна продажу − податок − брокер. Вкладені контейнери враховано.'],
    limitations: ['Великі обсяги ринок може не поглинути за такими цінами. Кораблі з фітом оцінено по частинах.'],
    request: 'Проаналізуй майно персонажа за звітом NEXORA: де заморожено найбільше вартості, що варто продати чи перевезти, і що не має ринкової оцінки. Ліквідаційну вартість відділи від оцінки за ордерами продажу.',
    payload: { total, places: places.map((p) => ({ location: placeOf(p.locationId), items: p.items, total: p.total })) },
  };
}

export function omegaReport(goal: OmegaGoal, plex: { ask: number | null; bid: number | null; at: number } | null, p: OmegaProgress, balanceAt: number | undefined,
  x: { inAssets: number | null; assetsAt: number | null; budget: number; omegaUntil: number | null }): Built {
  const origin = (o: 'esi' | 'user' | 'calculated') => (o === 'esi' ? 'character' : o);
  return {
    module: { id: 'omega', title: 'Ціль Omega' },
    parameters: [
      fact('Кінець Omega', x.omegaUntil === null ? null : new Date(x.omegaUntil).toISOString(), 'user', undefined, 'ESI цієї дати не дає; введено гравцем'),
      fact('PLEX за пакет Omega', goal.plexNeeded, 'user', undefined, 'ціну пакета гравець дивиться в магазині NES: NEXORA її не вгадує'),
      fact('PLEX у сховищі (PLEX Vault)', goal.plexOwned, 'user', undefined, 'введено вручну, не перевірено: ESI сховища не показує'),
      fact('PLEX у майні персонажа', x.inAssets, 'character', undefined, 'предмети в ангарах за ESI, не сховище'),
      fact('Відкладено ISK', goal.saved, 'user', 'ISK'), fact('Відкладене лежить у гаманці', goal.savedInWallet, 'user'),
      fact('Рахувати весь баланс гаманця', goal.useWallet, 'user'), fact('Без торгового бюджету', goal.excludeTrading, 'user'),
      fact('Торговий бюджет', x.budget, 'calculated', 'ISK', 'спільна функція бюджету NEXORA'),
    ],
    sections: [
      { title: 'Ціна PLEX', facts: [fact('Купити зараз (найдешевший продаж)', plex?.ask ?? null, 'market', 'ISK'), fact('Найкращий ордер на купівлю', plex?.bid ?? null, 'market', 'ISK')] },
      { title: 'З чого складається «є на Omega»', facts: p.parts.map((y) => fact(y.label, isk(y.value), origin(y.origin), 'ISK')) },
      { title: 'Прогрес', facts: [
        fact('До кінця Omega', p.omegaLeft === null ? null : num(p.omegaLeft / 86_400_000, 1), 'calculated', 'днів', 'від дати, введеної гравцем'),
        fact('Пакет за ціною зараз', isk(p.renewalCost), 'estimate', 'ISK', 'PLEX за пакет × найдешевший продаж'),
        fact('Докупити PLEX', p.plexToBuy, 'calculated'),
        fact('Потрібно ISK', isk(p.targetIsk), 'calculated', 'ISK'), fact('Є на Omega', isk(p.available), 'calculated', 'ISK'), fact('Залишилось', isk(p.remaining), 'calculated', 'ISK'),
        fact('Прогрес', p.share === null ? null : num(p.share * 100, 1), 'calculated', '%'),
        fact('Темп за 30 днів (зміна балансу за день)', isk(p.dailyRate), 'calculated', 'ISK/день', 'за журналом гаманця'),
        fact('Оцінка часу', p.daysLeft === null ? null : Math.ceil(p.daysLeft), 'estimate', 'днів', 'якщо темп збережеться; це не обіцянка'),
      ] },
    ],
    sources: [
      { name: 'ESI: глобальний ринок PLEX', url: 'https://esi.evetech.net', at: plex?.at ?? null, freshness: plex ? 'fresh' : 'unknown' },
      ...(goal.useWallet || goal.savedInWallet ? [esi('баланс і журнал гаманця', balanceAt)] : []),
      ...(x.assetsAt ? [esi('майно (PLEX у ангарах)', x.assetsAt)] : []),
    ],
    warnings: p.warnings,
    missing: p.missing,
    methodology: [
      'Докупити PLEX = PLEX за пакет − PLEX у сховищі (вручну) − PLEX у майні (ESI). Потрібно ISK = докупити × найдешевший продаж PLEX.',
      'Є на Omega: якщо рахується весь гаманець, це баланс мінус торговий бюджет (за бажанням); відкладене в гаманці вже в балансі й не додається. Якщо гаманець не рахується, відкладене в гаманці береться не більше за баланс. Відкладене поза гаманцем додається окремо.',
      'Темп = зміна балансу гаманця за останні 30 днів журналу / дні.',
    ],
    limitations: ['ESI не дає ні сховища PLEX, ні дати кінця Omega: обидва значення від гравця.', 'Темп минулого не гарантує майбутнього. Ціна PLEX змінюється.'],
    request: 'Проаналізуй прогрес до Omega за звітом NEXORA. Оціни реалістичність строку, ризик зміни ціни PLEX і порадь, як швидше назбирати ISK з моїми поточними заняттями. Не рахуй ISK двічі: розбивка «є на Omega» вже це враховує.',
    payload: { goal, plex, progress: p, omegaUntil: x.omegaUntil, plexInAssets: x.inAssets, tradingBudget: x.budget },
  };
}
