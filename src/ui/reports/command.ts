// Export of the Command Center: the same money, Omega, activity, trades and notifications the cards show.

import { ACTIVITY_LABELS, CONFIDENCE_LABELS, REVENUE_ONLY, TRADE_STATUS_LABELS, type Ledger, type PeriodResult } from '../../core/ledger';
import type { OmegaProgress } from '../../core/omega';
import { fact, isk, num, type DataSource, type ReportInput } from '../../core/report';

type Built = Omit<ReportInput, 'character'>;
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

export interface CommandReportInput {
  balance: { value: number; fetchedAt: number } | null;
  journalAt: number | null;
  today: PeriodResult | null;
  month: PeriodResult | null;
  income: number | null;
  expenses: number | null;
  omega: OmegaProgress;
  omegaUntil: number | null;
  plex: { ask: number; at: number } | null;
  cloneState: string | null;
  ledger: Ledger | null;
  notices: readonly string[];
}

const lines = (r: PeriodResult) => r.lines.filter((l) => l.income !== 0 || l.expenses !== 0).map((l) => [
  ACTIVITY_LABELS[l.activity], isk(l.income), isk(l.expenses), isk(l.net),
  l.isProfit ? 'реалізований прибуток' : REVENUE_ONLY.has(l.activity) ? 'виручка мінус податки й комісії, не прибуток' : 'дохід або витрата', CONFIDENCE_LABELS[l.confidence],
]);

export function commandReport(x: CommandReportInput): Built {
  const sources: DataSource[] = [];
  if (x.balance) sources.push({ name: 'ESI персонажа: баланс гаманця', url: 'https://esi.evetech.net', at: x.balance.fetchedAt });
  if (x.journalAt) sources.push({ name: 'ESI персонажа: журнал і угоди гаманця', url: 'https://esi.evetech.net', at: x.journalAt });
  if (x.plex) sources.push({ name: 'ESI: ринок PLEX (останнє оновлення на сторінці Omega)', url: 'https://esi.evetech.net', at: x.plex.at });
  const cycleOf = (key: string | null) => (key && x.ledger ? x.ledger.cycles.find((c) => c.key === key) ?? null : null);
  const trades = x.ledger ? x.ledger.trades.filter((t) => t.status !== 'cancelled') : [];
  const missing: string[] = [];
  if (!x.balance) missing.push('Баланс гаманця: немає дозволу або синхронізації.');
  if (!x.today) missing.push('Журнал гаманця не синхронізовано: доходів і витрат немає.');
  if (x.omegaUntil === null) missing.push('Дата кінця Omega не вказана (ESI її не дає).');
  if (!x.plex) missing.push('Ціни PLEX немає: ISK до цілі Omega не пораховано.');
  return {
    module: { id: 'command', title: 'Командний центр' },
    parameters: [
      fact('Стан клону за словами гравця', x.cloneState && x.cloneState !== 'unknown' ? x.cloneState : null, 'user', undefined, 'ESI не повідомляє, Alpha чи Omega'),
      fact('Кінець Omega', iso(x.omegaUntil), 'user', undefined, 'введено вручну'),
    ],
    sections: [
      { title: 'Гроші сьогодні (з 00:00 UTC)', facts: [
        fact('Баланс гаманця', isk(x.balance?.value), 'character', 'ISK'),
        fact('Дохід сьогодні', isk(x.income), 'calculated', 'ISK', 'сума доходів за видами діяльності, без переказів'),
        fact('Витрати сьогодні', isk(x.expenses), 'calculated', 'ISK', 'без вкладень у товар зареєстрованої торгівлі'),
        fact('Чистий результат сьогодні', isk(x.today?.net), x.today && x.today.confidence !== 'confirmed' ? 'estimate' : 'calculated', 'ISK', x.today ? `${CONFIDENCE_LABELS[x.today.confidence]}; не прибуток: продаж луту рахується без собівартості` : undefined),
        fact('Перекази й корпоративні виплати: надійшло', isk(x.today?.capitalMoves.in), 'character', 'ISK'),
        fact('Перекази й корпоративні виплати: вийшло', isk(x.today?.capitalMoves.out), 'character', 'ISK'),
      ] },
      { title: 'Omega', facts: [
        fact('Днів до кінця Omega', x.omega.omegaLeft === null ? null : Math.ceil(x.omega.omegaLeft / 86_400_000), 'calculated', undefined, 'від дати, введеної гравцем'),
        fact('PLEX ще докупити', x.omega.plexToBuy, 'calculated', 'PLEX'),
        fact('Ціна PLEX', isk(x.plex?.ask), 'market', 'ISK', x.plex ? `найдешевший продаж, оновлено ${iso(x.plex.at)}` : undefined),
        fact('ISK ще потрібно', isk(x.omega.remaining), 'calculated', 'ISK'),
        fact('Зібрано', x.omega.share === null ? null : num(Math.min(1, x.omega.share) * 100, 1), 'calculated', '%'),
        fact('Днів за нинішнім темпом', x.omega.daysLeft === null ? null : Math.ceil(x.omega.daysLeft), 'estimate', undefined, 'оцінка за середнім ростом гаманця'),
      ] },
      ...(x.month ? [{ title: 'Капітал за діяльністю, 30 днів', tables: [{
        title: 'За діяльністю', origin: 'calculated' as const, columns: ['Діяльність', 'Дохід, ISK', 'Витрати, ISK', 'Разом, ISK', 'Що це', 'Довіра'], rows: lines(x.month),
      }] }] : []),
      ...(trades.length ? [{ title: 'Торгові операції', tables: [{
        title: 'Зареєстровані угоди', origin: 'calculated' as const,
        columns: ['Експеримент', 'Предмет', 'Стан', 'Заплановано', 'Куплено', 'Продано', 'Реалізовано, ISK', 'ROI, %', 'Потребує уваги'],
        rows: trades.map((t) => {
          const c = cycleOf(t.cycleKey);
          return [t.experimentName, t.tradeName, TRADE_STATUS_LABELS[t.status], t.plannedQty, t.boughtQty, t.soldQty, isk(c?.realizedNet), num(c?.roi ?? null), t.attention.join('; ') || null];
        }),
      }] }] : []),
      ...(x.notices.length ? [{ title: 'Сповіщення', facts: x.notices.map((n, i) => fact(`Сповіщення ${i + 1}`, n, 'calculated')) }] : []),
    ],
    sources,
    missing,
    limitations: ['Командний центр показує підсумки. Деталі угод, класифікацію й звірку майна дає експорт сторінки «Фінанси».'],
    request: 'Оціни мій стан у EVE Online за цим звітом: гроші сьогодні, діяльність за 30 днів, торгові угоди й ціль Omega. Що варто зробити найближчими днями, щоб утримати Omega й не втрачати ISK? Розрізняй прибуток і виручку так, як у звіті.',
  };
}
