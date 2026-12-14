import { DEPTH_PERCENT, type Analysis, type SideLiquidity } from './analyze';
import { BRAND } from './brand';
import { basketNotices, basketTotals, itemBreakEven, itemNotices, itemResult, type BasketItem } from './basket';
import { fmtDateTime, fmtDuration, fmtIsk, fmtPct, fmtPrice, fmtQty } from './format';
import { summarizeJournal, summarizeTrade, TRADE_STATUS_LABELS, type Experiment } from './journal';
import { PROFILES, type Settings } from './settings';
import { PERIODS } from './stats';
import type { Hub } from './types';

export const APP_VERSION: string = BRAND.version;

type Cell = string | number | boolean | null | undefined;

export function toCsv(header: string[], rows: Cell[][]): string {
  const cell = (v: Cell): string => {
    if (v === null || v === undefined) return '';
    if (typeof v !== 'string') return String(v);
    // A spreadsheet must not run player text as a formula.
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

const round = (n: number | null | undefined, d = 2): number | null =>
  n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d;
const iso = (ms: number) => new Date(ms).toISOString();
const md = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export const ASSUMPTIONS = [
  'Чистий прибуток = виручка − податок − комісія продажу − купівля − комісія купівлі − перевиставлення − додаткові витрати. ROI рахується від вартості купівлі з комісією.',
  'Комісія брокера береться лише за пасивні ордери, мінімум 100 ISK на ордер. Податок з продажу платиться завжди.',
  'Комісії округлюються до 0,01 ISK за звичайним правилом. Точне правило гри не підтверджено, різниця не перевищує кількох копійок на ордер.',
  'Вартість перевиставлення рахується за формулою EVE University Wiki, офіційна сторінка підтримки була недоступна для перевірки.',
  'Ціни кратні четвертій значущій цифрі.',
  'Ліквідність входу й виходу спирається на спостереження (скільки останніх торгових днів ціна в регіоні досягала поточної ціни цього боку) і на оцінку частки обсягу за місцем середньої ціни між купівлею та продажем. ESI не показує, які ордери виконалися, тож частка є непрямою оцінкою: 0% не доводить, що ордери купівлі не виконуються. Вона може зменшити кількість, але не обнуляє її.',
  `Економічно значуща глибина: обсяг у межах ${DEPTH_PERCENT}% від найкращої ціни. Решта загального обсягу ордерів стоїть за цінами, до яких ринок може не дійти.`,
];

export const LIMITATIONS = [
  'Обсяг та історія цін стосуються всього регіону, а не станції. ESI не дає обсягу окремої станції.',
  'Історія оновлюється раз на добу близько 11:05 UTC, ордери кешуються ESI на 5 хвилин.',
  'ESI не показує, коли й чи взагалі виконається ордер. Ймовірність і строк виконання тут не оцінюються.',
  'Потенційний прибуток є розрахунком за поточними цінами, а не гарантованим доходом.',
  'Капітал і журнал введено вручну, вони не звірені з обліковим записом гри.',
];

export interface ExportContext {
  settings: Settings;
  hub: Hub;
  now: number;
}

const share = (part: number, total: number) => (total > 0 ? round((part / total) * 100, 1) : null);
const sideRecord = (l: SideLiquidity) => ({
  level: l.level, observedDaysPriceWasReached: l.touched?.days ?? null, observedTradingDays: l.touched?.of ?? null,
  heuristicShareOfVolumePercent: l.estimatedShare === null ? null : round(l.estimatedShare * 100, 0), heuristicUnitsPerDay: round(l.dailyUnits, 1),
});

export function analysisRecord(a: Analysis, name: string, s: Settings) {
  const t = a.rec.trade;
  return {
    typeId: a.typeId,
    name,
    station: {
      bestBuy: a.bestBuy, bestSell: a.bestSell, spread: round(a.spread), spreadPercent: round(a.spreadPct),
      buyOrders: a.book.book.buyOrders, sellOrders: a.book.book.sellOrders,
      buyVolume: a.book.book.buyVolume, sellVolume: a.book.book.sellVolume,
      [`buyDepthIskWithin${DEPTH_PERCENT}Percent`]: round(a.buyDepth.value, 0),
      [`sellDepthIskWithin${DEPTH_PERCENT}Percent`]: round(a.sellDepth.value, 0),
      ordersChangedIn24h: a.book.book.recentBuys + a.book.book.recentSells,
      topBuyLevels: a.book.book.buys.slice(0, 5).map(([price, volume, orders]) => ({ price, volume, orders })),
      topSellLevels: a.book.book.sells.slice(0, 5).map(([price, volume, orders]) => ({ price, volume, orders })),
      generatedByEsiAt: iso(a.book.lastModified), receivedAt: iso(a.book.fetchedAt), freshness: a.freshness,
    },
    regionalHistory: Object.fromEntries(PERIODS.map((p) => {
      const h = a.stats[p];
      return [`${p}d`, h && {
        activeDays: h.activeDays, min: h.min, max: h.max, weightedAverage: round(h.average), typicalLow: h.typicalLow, typicalHigh: h.typicalHigh,
        avgDailyVolume: round(h.avgDailyVolume, 1), medianDailyVolume: h.medianDailyVolume, avgDailyTrades: round(h.avgDailyTrades, 1),
        avgDailyValueIsk: round(h.avgDailyValue, 0), trendPercent: round(h.trend), dailyVolatilityPercent: round(h.volatility),
      }];
    })),
    historyGeneratedAt: a.history ? iso(a.history.lastModified) : null,
    recommendation: {
      buyPrice: a.rec.buyPrice, sellPrice: a.rec.sellPrice, quantity: a.rec.qty, meetsMinimumRoi: a.rec.worthwhile,
      calculatedForQuantity: a.rec.tradeQty, requiredCapital: round(t?.requiredCapital), potentialNetProfit: round(t?.netProfit),
      netRoiPercent: round(t?.netRoi), breakEvenSellPrice: a.rec.breakEven, reasons: a.rec.reasons,
    },
    score: {
      total: a.score.total,
      parts: a.score.parts.map((p) => ({ factor: p.key, value: round(p.value, 0), weight: p.weight, points: round(p.points, 1), note: p.note })),
      caps: a.score.caps,
    },
    risk: a.risk,
    liquidity: {
      market: a.liquidity, entry: sideRecord(a.entry), exit: sideRecord(a.exit), usableUnitsPerDayEstimate: round(a.usableFlow, 1),
      economicallyRelevantBuyVolumePercent: share(a.buyDepth.volume, a.book.book.buyVolume), economicallyRelevantSellVolumePercent: share(a.sellDepth.volume, a.book.book.sellVolume),
      unitsAheadOfBuyOrder: a.rec.buyAhead, unitsAheadOfSellOrder: a.rec.sellAhead,
    },
    flags: a.flags.map((f) => ({ id: f.id, severity: f.severity, basis: f.estimate ? 'estimate' : 'observed', text: f.text })),
    analysisPeriodDays: s.period,
  };
}

export function contextRecord(c: ExportContext) {
  const s = c.settings;
  return {
    application: BRAND.name, applicationSubtitle: BRAND.subtitle, version: APP_VERSION, generatedAt: iso(c.now),
    market: { region: c.hub.region, regionId: c.hub.regionId, station: c.hub.name, stationId: c.hub.stationId, source: 'EVE Swagger Interface, https://esi.evetech.net' },
    profile: {
      name: s.profileName, riskProfile: s.riskProfile, totalCapital: s.totalCapital, tradingBudget: s.budget, capitalIsManuallyEntered: true,
      orderSlots: s.orderSlots, feesPercent: s.fees, relisting: s.relist, minimumRoiPercent: s.minRoi, preferredRoiPercent: s.preferredRoi,
      maxAllocationPercent: s.maxAllocation, minAllocationIsk: s.minAllocation, scoreWeights: s.weights,
    },
    assumptions: ASSUMPTIONS, limitations: LIMITATIONS,
  };
}

export function basketRecord(items: BasketItem[], analyses: ReadonlyMap<number, Analysis>, s: Settings) {
  const t = basketTotals(items, s);
  return {
    items: items.map((i) => {
      const r = itemResult(i, s);
      return {
        typeId: i.typeId, name: i.name, quantity: i.qty, buyPrice: i.buyPrice, buyMode: i.buyMode, targetSellPrice: i.sellPrice, sellMode: i.sellMode,
        feesPercent: i.fees, additionalCosts: i.additionalCosts, result: r, breakEvenSellPrice: itemBreakEven(i, s),
        shareOfBudgetPercent: round((r.requiredCapital / Math.max(1, s.budget)) * 100), marketWhenPlanned: i.planned,
        notices: itemNotices(i, s, analyses.get(i.typeId) ?? null),
      };
    }),
    totals: t, notices: basketNotices(items, s),
  };
}

export function journalRecord(list: Experiment[]) {
  return { summary: summarizeJournal(list), experiments: list.map((e) => ({ ...e, trades: e.trades.map((t) => ({ ...t, summary: summarizeTrade(t) })) })) };
}

export interface NamedAnalysis {
  name: string;
  a: Analysis;
}

export function analysisCsv(rows: NamedAnalysis[], s: Settings): string {
  return toCsv(
    ['type_id', 'name', 'score', 'risk', 'liquidity', 'entry_liquidity', 'exit_liquidity', 'best_buy', 'best_sell', 'spread_pct', 'buy_orders', 'sell_orders', 'buy_depth_isk', 'sell_depth_isk',
      'hist_days', 'hist_min', 'hist_max', 'hist_avg', 'regional_daily_volume', 'trend_pct', 'volatility_pct', 'rec_buy', 'rec_sell', 'rec_qty', 'calc_qty',
      'capital', 'net_profit', 'net_profit_per_unit', 'net_roi_pct', 'break_even', 'flags', 'orders_generated_at'],
    rows.map(({ name, a }) => {
      const h = a.stats[s.period];
      const t = a.rec.trade;
      return [a.typeId, name, a.score.total, a.risk, a.liquidity, a.entry.level, a.exit.level, a.bestBuy, a.bestSell, round(a.spreadPct), a.book.book.buyOrders, a.book.book.sellOrders,
        round(a.buyDepth.value, 0), round(a.sellDepth.value, 0), s.period, h?.min, h?.max, round(h?.average), round(h?.avgDailyVolume, 1), round(h?.trend), round(h?.volatility),
        a.rec.buyPrice, a.rec.sellPrice, a.rec.qty, a.rec.tradeQty, round(t?.requiredCapital), round(t?.netProfit), round(t?.netProfitPerUnit), round(t?.netRoi), a.rec.breakEven,
        a.flags.map((f) => f.id).join(' '), iso(a.book.lastModified)];
    }),
  );
}

export function basketCsv(items: BasketItem[], s: Settings): string {
  return toCsv(
    ['type_id', 'name', 'quantity', 'buy_price', 'buy_mode', 'sell_price', 'sell_mode', 'acquisition_cost', 'required_capital', 'buy_broker_fee', 'sell_broker_fee', 'sales_tax', 'net_revenue', 'net_profit', 'net_roi_pct', 'break_even'],
    items.map((i) => {
      const r = itemResult(i, s);
      return [i.typeId, i.name, i.qty, i.buyPrice, i.buyMode, i.sellPrice, i.sellMode, r.acquisitionCost, r.requiredCapital, r.buyBrokerFee, r.sellBrokerFee, r.salesTax, r.netRevenue, r.netProfit, round(r.netRoi), itemBreakEven(i, s)];
    }),
  );
}

export function journalCsv(list: Experiment[]): string {
  return toCsv(
    ['experiment_id', 'experiment', 'created_at', 'name', 'status', 'planned_buy', 'actual_buy', 'planned_sell', 'actual_sell', 'planned_qty', 'bought_qty', 'sold_qty', 'inventory', 'fees_paid', 'invested', 'realized_profit', 'roi_pct', 'unrealized_potential', 'holding_hours', 'notes'],
    list.flatMap((e) => e.trades.map((t) => {
      const r = summarizeTrade(t);
      return [e.id, e.name, iso(e.createdAt), t.name, r.status, t.plannedBuy, round(r.avgBuy), t.plannedSell, round(r.avgSell), t.plannedQty, r.boughtQty, r.soldQty, r.inventory, round(r.totalFees),
        round(r.invested), round(r.realized), round(r.roi), round(r.unrealized), r.holdingMs === null ? null : round(r.holdingMs / 3_600_000, 1), t.notes];
    })),
  );
}

/** Short plan for the player. */
export function planText(items: BasketItem[], s: Settings, hub: Hub, now: number): string {
  const t = basketTotals(items, s);
  return [
    `Торговий план, ${hub.name}`, `Складено ${fmtDateTime(now)}`, '',
    ...items.flatMap((i, n) => {
      const r = itemResult(i, s);
      return [`${n + 1}. ${i.name}`, `   Купити ${fmtQty(i.qty)} × ${fmtPrice(i.buyPrice)} ISK, капітал ${fmtIsk(r.requiredCapital)} ISK`,
        `   Продати по ${fmtPrice(i.sellPrice)} ISK, потенційний прибуток ${fmtIsk(r.netProfit)} ISK (${fmtPct(r.netRoi)})`];
    }),
    '', `Разом: капітал ${fmtIsk(t.requiredCapital)} ISK, потенційний чистий прибуток ${fmtIsk(t.netProfit)} ISK (${fmtPct(t.roi)}).`,
    'Прибуток потенційний: він залежить від того, чи виконаються ордери.',
  ].join('\n');
}

const table = (head: string[], rows: string[][]) =>
  rows.length ? [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(md).join(' | ')} |`)].join('\n') : '_Немає даних._';

const RISK = { low: 'низький', medium: 'середній', high: 'високий' } as const;
const FRESH = { fresh: 'актуальні', aging: 'очікують оновлення', stale: 'застарілі' } as const;

function contextMd(c: ExportContext): string[] {
  const s = c.settings;
  return [
    `Сформовано: ${iso(c.now)}  `, `Ринок: ${c.hub.name} (станція ${c.hub.stationId}), регіон ${c.hub.region} (${c.hub.regionId})  `, 'Джерело: EVE Swagger Interface', '',
    '## Профіль', '',
    table(['Параметр', 'Значення'], [
      ['Профіль', `${s.profileName}, ${PROFILES[s.riskProfile].label}`], ['Капітал (введено вручну)', `${fmtIsk(s.totalCapital)} ISK`], ['Торговий бюджет', `${fmtIsk(s.budget)} ISK`],
      ['Податок / брокер купівлі / брокер продажу', `${s.fees.salesTax}% / ${s.fees.buyBroker}% / ${s.fees.sellBroker}%`], ['Слоти ордерів', String(s.orderSlots)],
      ['Мінімальний / бажаний ROI', `${s.minRoi}% / ${s.preferredRoi}%`], ['Ліміт на предмет', `${s.maxAllocation}% бюджету`],
      ['Очікувані перевиставлення', `купівля ${s.relist.buyTimes}, продаж ${s.relist.sellTimes}`],
    ]), '',
  ];
}

const tailMd = () => ['## Припущення розрахунків', '', ...ASSUMPTIONS.map((x) => `- ${x}`), '', '## Обмеження даних', '', ...LIMITATIONS.map((x) => `- ${x}`), ''];

export function analysisMd(rows: NamedAnalysis[], c: ExportContext): string {
  const s = c.settings;
  return [
    '# NEXORA: ринковий звіт для аналізу', '',
    'Завдання аналітику: перевірте розрахунки, ризики й обґрунтування рекомендацій. Не сприймайте потенційний прибуток як гарантований.', '',
    ...contextMd(c), `## Предмети (${rows.length}), історія за ${s.period} дн.`, '',
    table(['Предмет', 'Оцінка', 'Купівля', 'Продаж', 'Рек. купівля', 'Рек. продаж', 'К-сть', 'ROI', 'Прибуток', 'Обсяг/день (регіон)', 'Коливання', 'Ризик', 'Дані'],
      rows.map(({ name, a }) => [name, String(a.score.total), fmtPrice(a.bestBuy), fmtPrice(a.bestSell), fmtPrice(a.rec.buyPrice), fmtPrice(a.rec.sellPrice), fmtQty(a.rec.qty),
        fmtPct(a.rec.trade?.netRoi), fmtIsk(a.rec.trade?.netProfit), fmtQty(a.stats[s.period]?.avgDailyVolume), fmtPct(a.stats[s.period]?.volatility), RISK[a.risk], FRESH[a.freshness]])), '',
    'Прибуток наведено для рекомендованої кількості. Якщо кількість 0, його пораховано для типової позиції, а купувати не радимо.', '',
    '## Пояснення', '',
    ...rows.flatMap(({ name, a }) => [
      `### ${md(name)} (${a.score.total}/100)`, '',
      `Ордери створено ESI ${iso(a.book.lastModified)}. Беззбиткова ціна продажу: ${fmtPrice(a.rec.breakEven)} ISK.`, '',
      ...a.rec.reasons.map((r) => `- ${r}`), ...a.flags.map((f) => `- ⚠ ${f.text}`),
      `- Складники оцінки: ${a.score.parts.map((p) => `${p.label.toLowerCase()} ${Math.round(p.value)}×${p.weight}`).join(', ')}.`, ...a.score.caps.map((x) => `- Оцінку обмежено до ${x.limit}: ${x.reason}.`), '',
    ]),
    ...tailMd(),
  ].join('\n');
}

export function basketMd(items: BasketItem[], analyses: ReadonlyMap<number, Analysis>, c: ExportContext): string {
  const s = c.settings;
  const t = basketTotals(items, s);
  return [
    '# NEXORA: торговий план для аналізу', '',
    'Завдання аналітику: перевірте арифметику, розподіл капіталу й ризики плану. Запропонуйте зміни з поясненням.', '',
    ...contextMd(c), '## План', '',
    table(['Предмет', 'К-сть', 'Купівля', 'Ціль продажу', 'Капітал', 'Чистий прибуток', 'ROI', 'Беззбитковість', 'Частка бюджету'],
      items.map((i) => {
        const r = itemResult(i, s);
        return [i.name, fmtQty(i.qty), fmtPrice(i.buyPrice), fmtPrice(i.sellPrice), fmtIsk(r.requiredCapital), fmtIsk(r.netProfit), fmtPct(r.netRoi), fmtPrice(itemBreakEven(i, s)), fmtPct((r.requiredCapital / Math.max(1, s.budget)) * 100)];
      })), '',
    table(['Підсумок', 'ISK'], [['Капітал', fmtIsk(t.requiredCapital)], ['Комісії брокера', fmtIsk(t.brokerFees)], ['Податок', fmtIsk(t.salesTax)], ['Чиста виручка', fmtIsk(t.netRevenue)],
      ['Потенційний чистий прибуток', fmtIsk(t.netProfit)], ['ROI портфеля', fmtPct(t.roi)], ['Залишок бюджету', fmtIsk(t.remaining)], ['Найбільша позиція', fmtPct(t.concentration)]]), '',
    '## Попередження', '',
    ...(() => {
      const all = [...basketNotices(items, s).map((n) => n.text), ...items.flatMap((i) => itemNotices(i, s, analyses.get(i.typeId) ?? null).map((n) => `${i.name}: ${n.text}`))];
      return all.length ? all.map((x) => `- ${x}`) : ['Немає.'];
    })(), '',
    '## Ринок цих предметів', '',
    table(['Предмет', 'Оцінка', 'Купівля', 'Продаж', 'Обсяг/день (регіон)', 'Коливання', 'Ордери створено'],
      items.flatMap((i) => {
        const a = analyses.get(i.typeId);
        return a ? [[i.name, String(a.score.total), fmtPrice(a.bestBuy), fmtPrice(a.bestSell), fmtQty(a.stats[s.period]?.avgDailyVolume), fmtPct(a.stats[s.period]?.volatility), iso(a.book.lastModified)]] : [];
      })), '',
    ...tailMd(),
  ].join('\n');
}

export function journalMd(list: Experiment[], c: ExportContext): string {
  const j = summarizeJournal(list);
  return [
    '# NEXORA: торговий журнал для аналізу', '', 'Завдання аналітику: знайдіть, що приносить прибуток, а що ні, і порівняйте план із фактом.', '',
    ...contextMd(c), '## Підсумок', '',
    table(['Показник', 'Значення'], [['Реалізований прибуток', `${fmtIsk(j.realized)} ISK`], ['Вкладено в купівлі', `${fmtIsk(j.invested)} ISK`], ['ROI проданого', fmtPct(j.roi)], ['Прибуткові / збиткові', `${j.profitable} / ${j.unprofitable}`],
      ['Середнє утримання', j.avgHoldingMs === null ? '—' : fmtDuration(j.avgHoldingMs)], ['Нереалізований потенціал (не дохід)', `${fmtIsk(j.unrealized)} ISK`]]), '',
    ...list.flatMap((e) => [
      `## ${md(e.name)}`, '', `Створено ${iso(e.createdAt)}, початковий капітал ${fmtIsk(e.startingCapital)} ISK.${e.notes ? ` Нотатки: ${md(e.notes)}` : ''}`, '',
      table(['Предмет', 'Стан', 'Купівля план/факт', 'Продаж план/факт', 'К-сть план/куплено/продано', 'Витрати', 'Реалізовано', 'ROI', 'Нотатки'],
        e.trades.map((t) => {
          const r = summarizeTrade(t);
          return [t.name, TRADE_STATUS_LABELS[r.status], `${fmtPrice(t.plannedBuy)} / ${fmtPrice(r.avgBuy)}`, `${fmtPrice(t.plannedSell)} / ${fmtPrice(r.avgSell)}`, `${fmtQty(t.plannedQty)} / ${fmtQty(r.boughtQty)} / ${fmtQty(r.soldQty)}`,
            fmtIsk(r.totalFees), fmtIsk(r.realized), fmtPct(r.roi), t.notes];
        })), '',
    ]),
    ...tailMd(),
  ].join('\n');
}
