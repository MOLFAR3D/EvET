// AI export of Mission Intelligence: the briefing of one mission with the character context the page
// shows, and the player's own mission results. Facts carry their origin; the mission facts are the
// community's (EVE University Wiki), never presented as CCP's.

import type { GroupStats, MissionRun } from '../../core/missions/journal';
import { OUTCOME_LABELS, runResult } from '../../core/missions/journal';
import { CATEGORY_LABELS, DAMAGE_LABELS, EWAR_LABELS, VERIFICATION_LABELS, type Mission } from '../../core/missions/model';
import type { Advice } from '../../core/missions/prep';
import { fact, isk, type ReportInput, type Section } from '../../core/report';

type Built = Omit<ReportInput, 'character'>;

const list = <T extends string>(v: readonly T[] | null, labels: Record<T, string>) => (v === null ? null : v.length ? v.map((x) => labels[x]).join(', ') : 'немає позначок');

/** The tactical part of a mission as sections, shared by the briefing export and Neural Link. */
export function missionSections(m: Mission): Section[] {
  return [
    { title: 'Місія', facts: [
      fact('Назва', m.name, 'static'), fact('Варіант', m.variant, 'static'), fact('Рівень', m.level, 'static'),
      fact('Категорія', CATEGORY_LABELS[m.category], 'static'), fact('Тип', m.type, 'static'),
      fact('Мета', m.objective, 'static'), fact('Лише Omega', m.omegaOnly, 'static', undefined, 'правило CCP: Alpha бере місії до рівня 3'),
      fact('Стан перевірки', VERIFICATION_LABELS[m.verification], 'static'),
    ] },
    { title: 'Тактика', facts: [
      fact('Ворог', m.enemies.join(', ') || null, 'static'),
      fact('Шкода NPC (тримати опір)', m.damageDealt?.map((d) => DAMAGE_LABELS[d]).join(', ') ?? null, 'static'),
      fact('Найкраща шкода по NPC', m.damageToDeal?.map((d) => DAMAGE_LABELS[d]).join(', ') ?? null, 'static'),
      fact('EWAR', list(m.ewar, EWAR_LABELS), 'static'),
      fact('Обмеження кораблів', m.shipLimits, 'static'), fact('Порада щодо корабля', m.shipSuggestion, 'static'),
      fact('Бліц', m.blitz, 'static'),
    ], text: [...m.hazards, ...m.restrictions] },
    ...(m.pockets ? [{ title: 'Кишені й хвилі', text: m.pockets.flatMap((p) => [`${p.title}:`, ...p.notes.map((n) => `  ${n}`)]) }] : []),
  ];
}

export function missionSources(m: Mission) {
  return m.sources.map((s) => ({ name: `${s.title}${s.revision ? ` (ревізія ${s.revision})` : ''}${s.license ? `. Ліцензія: ${s.license}` : ''}`, url: s.url ?? undefined, at: Date.parse(s.retrieved) || null }));
}

export interface BriefingInput {
  mission: Mission;
  advice: Advice[];
  access: { agent: string; status: string; notes: string[] } | null;
  ship: { name: string; notes: string[] } | null;
  history: GroupStats | null;
  lpRate: { corporation: string; rate: number | null; at: number } | null;
}

export function briefingReport(b: BriefingInput): Built {
  const m = b.mission;
  return {
    module: { id: 'missions', title: `Брифінг місії: ${m.name}${m.level ? ` (рівень ${m.level})` : ''}${m.variant ? `, ${m.variant}` : ''}` },
    sections: [
      ...missionSections(m),
      { title: 'Підготовка', text: b.advice.map((a) => `${a.title}: ${a.text}`) },
      ...(b.access ? [{ title: 'Доступ персонажа', facts: [fact('Агент', b.access.agent, 'static'), fact('Стан', b.access.status, 'calculated')], text: b.access.notes }] : []),
      ...(b.ship ? [{ title: `Корабель: ${b.ship.name}`, text: b.ship.notes }] : []),
      ...(b.history ? [{ title: 'Мої результати в цій місії', facts: [
        fact('Запусків', b.history.runs, 'character'), fact('Виконано', b.history.completed, 'character'), fact('Втрат корабля', b.history.losses, 'character'),
        fact('Чистий дохід разом', isk(b.history.net), 'calculated', 'ISK'), fact('ISK/год', isk(b.history.iskPerHour), 'calculated', 'ISK'),
        fact('LP разом (не ISK)', b.history.lp, 'character'),
      ] }] : []),
      ...(b.lpRate ? [{ title: 'Потенційна вартість LP', facts: [fact(`ISK за 1 LP у ${b.lpRate.corporation}`, b.lpRate.rate === null ? null : Math.round(b.lpRate.rate), 'estimate', 'ISK')] }] : []),
    ],
    sources: [
      ...missionSources(m),
      ...(b.lpRate ? [{ name: 'ESI: магазин LP і ордери хабу', url: 'https://esi.evetech.net', at: b.lpRate.at }] : []),
    ],
    limitations: [
      'Дані місії зібрано спільнотою (EVE University Wiki). Гра могла змінитися після останньої ревізії сторінки.',
      'ESI не показує прийняті й виконані місії: журнал місій веде гравець.',
      'Нагорода, бонус і LP залежать від агента й системи: база не зберігає їх як сталі значення.',
      'Порада щодо корабля враховує лише типи шкоди й відомий EWAR, а не те, чи витримає корабель місію.',
      ...m.limitations,
    ],
    request: 'Підготуй мене до цієї місії за брифінгом NEXORA: якого танку й шкоди триматися, кого знищувати першим, що робити з EWAR і тригерами, і чи годиться мій корабель. Окремо вкажи, які факти варто перевірити, бо джерело може бути застарілим.',
    payload: { mission: m },
  };
}

export function journalReport(runs: readonly MissionRun[], groups: { byMission: GroupStats[]; byShip: GroupStats[]; byLevel: GroupStats[]; byFaction: GroupStats[] }): Built {
  const table = (title: string, rows: GroupStats[]) => ({
    title, origin: 'calculated' as const,
    columns: ['Група', 'Запусків', 'Виконано', 'Провалено', 'Втрат', 'Чистий дохід, ISK', 'ISK/год', 'LP (не ISK)', 'Найшвидше, хв'],
    rows: rows.map((g) => [g.key, g.runs, g.completed, g.failed, g.losses, isk(g.net), isk(g.iskPerHour), g.lp, g.fastest === null ? null : Math.round(g.fastest)]),
  });
  return {
    module: { id: 'mission-journal', title: 'Журнал місій і особиста статистика' },
    sections: [
      { title: 'Запуски', tables: [{
        title: 'Усі запуски', origin: 'character',
        columns: ['Місія', 'Рівень', 'Корабель', 'Результат', 'Почато', 'Хвилин', 'Отримано, ISK', 'Здобич не продана, ISK', 'Витрати й втрати, ISK', 'Чисто, ISK', 'LP', 'Довіра'],
        rows: runs.map((r) => {
          const x = runResult(r);
          return [r.missionName, r.level, r.ship || null, OUTCOME_LABELS[r.outcome], new Date(r.startedAt).toISOString(), x.minutes === null ? null : Math.round(x.minutes), isk(x.realized), isk(x.unrealized), isk(x.expenses + x.losses), isk(x.net), x.lp, x.confidence.toUpperCase()];
        }),
      }] },
      { title: 'Особисті показники', tables: [table('За місіями', groups.byMission), table('За кораблями', groups.byShip), table('За рівнем', groups.byLevel), table('За фракцією ворога', groups.byFaction)] },
    ],
    sources: [{ name: 'Журнал місій NEXORA (вводить гравець; суми можуть бути зіставлені з гаманцем ESI)', at: null }],
    methodology: [
      'Отримано: нагорода, бонус і баунті (із гаманця або введені) плюс продана здобич і сальваж.',
      'Непродана здобич рахується окремо як оцінка; після продажу оцінка більше не рахується.',
      'LP не входять у дохід: це потенційна вартість до обміну й продажу.',
      'ISK/год рахується лише за виконаними запусками з відомим часом.',
    ],
    limitations: ['Баунті приходять пакетами раз на 20 хв і зіставлені за часом: пакет може містити інші вбивства.', 'Рейтинг з менш ніж 3 запусків не показовий.'],
    request: 'Проаналізуй мої місії за журналом NEXORA: які місії й кораблі найвигідніші за ISK/год, де я втрачаю гроші чи кораблі, і що змінити. Розрізняй підтверджені гаманцем суми й оцінки.',
    payload: { runs },
  };
}
