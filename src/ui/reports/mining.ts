// Exports of the ore, ice and gas pages, built from the values the pages show.

import { valueOfVolume } from '../../core/finance';
import { compressedPerRawM3 } from '../../core/resource';
import { MINING_UPGRADES, ICE_UPGRADES, ALPHA_LIMITS, type Boost, type Extras, type MiningModule, type MiningShip } from '../../core/mining';
import { fact, isk, num, type DataSource, type Fact, type ReportInput, type ReportTable } from '../../core/report';
import { currentHub, settingsStore } from '../../state/app';
import type { PilotValues } from '../SkillSource';
import type { ResourceRow } from '../pages/Mining';

export const ESI_SOURCE = 'EVE Swagger Interface (ESI), ринкові ордери й історія';
export const SDE_SOURCE: DataSource = { name: 'CCP Static Data Export: кораблі, модулі, імпланти, ріги, межі Alpha', url: 'https://developers.eveonline.com/docs/services/static-data/' };

export function marketFacts(): Fact[] {
  const hub = currentHub();
  const s = settingsStore.get();
  return [
    fact('Ринок', `${hub.name} (${hub.region})`, 'user', undefined, 'історія цін стосується всього регіону'),
    fact('Податок з продажу', s.fees.salesTax, 'user', '%'),
    fact('Брокер продажу', s.fees.sellBroker, 'user', '%'),
  ];
}

/** Skills and implants with the place they came from: the character, the player or the Alpha default. */
/** The fleet boost as the player described it, or that there is none. */
export function boostFacts(b: Boost | null): Fact[] {
  if (!b) return [fact('Бустер флоту', 'немає', 'user')];
  return [
    fact('Бустер флоту: цикл коротший на', num(b.cycle, 2), b.manual ? 'user' : 'calculated', '%', b.manual ? 'число введене гравцем' : `Mining Foreman Burst, сила ×${num(b.strength, 3)}`),
    fact('Бустер флоту: шанс критичного циклу вищий на', num(b.crit, 2), 'calculated', '%'),
  ];
}

export function pilotFacts(names: readonly string[], pilot: PilotValues, manual: Record<string, number>, kind: 'ore' | 'ice' | 'gas', extras: Extras | null): Fact[] {
  const skillOrigin = (n: string) => (pilot.skillsFrom ? 'character' : manual[n] !== undefined ? 'user' : 'default') as Fact['origin'];
  const implantOrigin = pilot.implantsFrom ? 'character' : 'user';
  return [
    ...names.map((n) => fact(`Навичка ${n}`, pilot.level(n), skillOrigin(n), undefined,
      [skillOrigin(n) === 'default' ? 'не введено: взято межу Alpha' : null, ALPHA_LIMITS[n] !== undefined ? `Alpha до ${ALPHA_LIMITS[n]}` : null].filter(Boolean).join('; ') || undefined)),
    fact('Імпланти, що діють', extras?.implants.map((x) => `${x.name} (${kind === 'ore' ? '+' : '−'}${x.bonus}%)`).join(', ') || 'немає', implantOrigin,
      undefined, pilot.implantsFrom ? 'з ESI: імпланти поточного клону' : 'вибрано вручну'),
    fact('Ріги, що діють', extras?.rigs.map((x) => `${x.name} (−${x.bonus}%)`).join(', ') || 'немає', 'user'),
    ...(extras?.dropped.length ? [fact('Не діють тут', extras.dropped.join(', '), 'calculated', undefined, 'інша робота, зайнятий слот, інший розмір ригу або бракує калібрування')] : []),
  ];
}

export function fitFacts(ship: MiningShip, module: MiningModule | null, count: number, upgradeIds: number[], ice: boolean): Fact[] {
  const ups = (ice ? ICE_UPGRADES : MINING_UPGRADES).filter((u) => upgradeIds.includes(u.id));
  return [
    fact('Корабель', ship.name, 'user'),
    fact('Модуль', module?.name ?? null, 'user'),
    fact('Кількість модулів', count, 'user'),
    fact('Покращення', ups.map((u) => `${u.name} (${ice ? '−' : '+'}${u.bonus}%)`).join(', ') || 'немає', 'user'),
    fact('Трюм руди корабля', ship.hold, 'static', 'м³'),
    ...(module ? [fact('Модуль: м³ за цикл', module.amount, 'static', 'м³'), fact('Модуль: цикл', module.cycle, 'static', 'с')] : []),
  ];
}

const FRESH_ORIGIN = { fresh: 'актуальні', aging: 'з кешу', stale: 'застарілі' } as const;

/** One row per resource: the ISK per m³ the table shows and the ISK per hour of this fit. */
/** m³ an hour of one fit for every ore, or per ore when a crystal changes it. */
export type PerHour = number | ((oreId: number) => number | null) | null;
export const rateOf = (m: PerHour, id: number): number | null => (typeof m === 'function' ? m(id) : m);

export function resourceTable(rows: ResourceRow[], m3PerHour: PerHour, title: string): ReportTable {
  return {
    title, origin: 'calculated', note: 'ISK/м³ рахуються з найкращих ордерів купівлі після податку. Стиснена форма перерахована на м³ сирої. «ISK/год» = м³ за годину з налаштування (з кристалом родини цієї руди, якщо обрано) × краща ISK/м³.',
    columns: ['Ресурс', 'м³ за од.', 'Сира, ISK/м³', 'Стиснена, ISK/м³ сирої', 'Краща форма', 'Через ордер, ISK/м³', 'Потенційно ISK/год', 'Тренд 30 дн., %', 'Ліквідність', 'Дані ринку', 'Отримано'],
    rows: rows.map((x) => {
      const lead = x.bestForm === 'compressed' ? x.compressed : x.raw ?? x.compressed;
      return [
        x.r.name, x.r.volume, num(x.raw?.netM3 ?? null), x.r.compressedId ? num(compressedPerRawM3(x.compressed, x.r.volume)) : 'немає форми',
        x.bestForm === null ? null : x.bestForm === 'compressed' ? 'стиснена' : 'сира', num(x.order), rateOf(m3PerHour, x.r.id) === null ? null : isk(valueOfVolume(rateOf(m3PerHour, x.r.id)!, x.best)),
        num(lead?.trend30 ?? null, 1), lead?.liquidity ?? null, lead ? (x.problem ? `застарілі: ${x.problem}` : FRESH_ORIGIN[lead.freshness]) : 'немає цін',
        lead ? new Date(lead.at).toISOString() : null,
      ];
    }),
  };
}

export function marketSources(rows: ResourceRow[]): DataSource[] {
  const times = rows.flatMap((x) => [x.raw?.at, x.compressed?.at]).filter((t): t is number => typeof t === 'number');
  const stale = rows.some((x) => x.problem || x.raw?.freshness === 'stale' || x.compressed?.freshness === 'stale');
  return [
    { name: `${ESI_SOURCE}, найстаріші дані таблиці`, url: 'https://esi.evetech.net', at: times.length ? Math.min(...times) : null, freshness: times.length ? (stale ? 'stale' : 'fresh') : 'unknown' },
    SDE_SOURCE,
  ];
}

export const MINING_METHOD = [
  'Вихід за цикл = м³ модуля × (1 + роль корабля) × Π(1 + 5% × Mining, Astrogeology) × Π(1 + бонус навичок корабля × рівень) × Π(1 + покращення) × Π(1 + імпланти).',
  'Цикл strip miner = базовий × (1 − роль) × Π(1 − бонус навички корабля × рівень). Лід: один блок 1 000 м³ за цикл, цикл × (1 − роль) × (1 − 5% × Ice Harvesting) × Π(навички корабля) × Π(покращення) × Π(імпланти, ріги).',
  'За годину = модулі × вихід за цикл × 3600 / цикл, для руди з середнім внеском критичних циклів (шанс × бонус).',
  'Атрибути виходу й тривалості в SDE позначені як stackable, тому штраф за стекування не застосовано.',
  'Бустер флоту (Mining Foreman Burst): сила = (1 + 10% × Mining Director) × (1,25 для Tech II) × (1 + бонус корабля × рівень) × (1 + 25% мозкового імпланта) × (1 + промислове ядро). Цикл × (1 − 15% × сила), шанс критичного циклу × (1 + 50% × сила). Значення з SDE, формула з EVE University Wiki (Command Bursts).',
  'Mercoxit добувають лише модулі Deep Core: з іншими модулями видобуток Mercoxit нульовий.',
  'Кристал (модулі Modulated): м³ модуля × множник виходу кристала, цикл × множник тривалості. Кристал діє лише на руди зі списку SDE (specializationAsteroidTypeList); для кожної руди береться кристал її родини обраного типу. Риг Medium Deep Core Mining Optimization діє лише на модулі, яким потрібна навичка Deep Core Mining.',
];

export const MINING_LIMITS = ['Не враховано: бустери-препарати, вартість і заміна кристалів, переліт, розвантаження, час пошуку поля, інших гравців.', 'Де шукати руду: за EVE University Wiki «Asteroids and ore»; вікі сама позначає сторінку як таку, що потребує оновлення, склад окремого поясу може відрізнятися.'];

export function missingFromRows(rows: ResourceRow[]): string[] {
  const none = rows.filter((x) => x.best === null).map((x) => x.r.name);
  return none.length ? [`Немає ціни для ${none.length} з ${rows.length}: ${none.slice(0, 20).join(', ')}${none.length > 20 ? '…' : ''}. Для них ISK/год не пораховано.`] : [];
}

export type Built = Omit<ReportInput, 'character'>;
