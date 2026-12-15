// Shared parts of the industry exports: facility, skills, sources. Built from the values the pages show.

import { fmtDateTime } from '../../core/format';
import type { ChainNode, Facility, Industry, JobResult } from '../../core/industry';
import { fact, isk, num, type DataSource, type Fact, type ReportTable } from '../../core/report';
import { currentHub, marketStore, settingsStore } from '../../state/app';
import { adjustedStore, indicesStore, typeName, type FacilityPrefs, type IndustryPrefs } from '../../state/industry';

export const INDUSTRY_REQUEST_TAIL = 'Окремо назви витрати, яких у розрахунку немає, і ризики ринку: попит, ліквідність, конкуренцію.';

/** Facility settings with the system cost index and where it came from. */
export function facilityFacts(ind: Industry, f: FacilityPrefs, used: Facility, title = 'Споруда'): Fact[] {
  const system = ind.systems.get(f.systemId);
  return [
    fact(`${title}: система`, system ? `${system.name} (безпека ${system.security.toFixed(2)})` : null, 'user'),
    fact(`${title}: індекс вартості системи`, used.costIndex === null ? null : num(used.costIndex * 100, 2), f.manualIndex !== null ? 'user' : 'market', '%',
      f.manualIndex !== null ? 'введено вручну замість ESI' : used.costIndex === null ? 'ESI не дав індексу для цієї системи' : 'ESI /industry/systems'),
    fact(`${title}: податок споруди`, f.facilityTax, 'user', '%'),
    fact(`${title}: надбавка SCC`, f.scc, 'user', '%'),
    fact(`${title}: податок Alpha`, f.alphaTax, 'user', '%', 'для Omega 0'),
    fact(`${title}: бонус споруди до матеріалів`, f.structureMe, 'user', '%'),
    fact(`${title}: бонус споруди до часу`, f.structureTe, 'user', '%'),
    fact(`${title}: бонус споруди до вартості роботи`, f.structureCost, 'user', '%'),
    fact(`${title}: риги, матеріали`, f.rigMe, 'user', '%'),
    fact(`${title}: риги, час`, f.rigTe, 'user', '%'),
  ];
}

/** Skill levels: typed by the player (or copied from the character on the page), else the Alpha limit. */
export function skillFacts(ind: Industry, prefs: IndustryPrefs, ids: readonly number[]): Fact[] {
  return [...new Set(ids)].map((id) => {
    const typed = prefs.skills[String(id)];
    return typed !== undefined
      ? fact(`Навичка ${typeName(id)}`, typed, 'user', undefined, 'введено або взято з персонажа на сторінці')
      : fact(`Навичка ${typeName(id)}`, ind.alpha.get(id) ?? 0, 'default', undefined, 'не введено: взято межу Alpha');
  });
}

export function marketFeeFacts(): Fact[] {
  const hub = currentHub();
  const s = settingsStore.get();
  return [
    fact('Ринок', `${hub.name} (${hub.region})`, 'user', undefined, 'історія та обсяг стосуються всього регіону'),
    fact('Податок з продажу', s.fees.salesTax, 'user', '%'),
    fact('Брокер продажу', s.fees.sellBroker, 'user', '%'),
    fact('Брокер купівлі', s.fees.buyBroker, 'user', '%'),
  ];
}

const stampSource = (name: string, url: string, s: { fetchedAt: number; stale?: string } | null): DataSource =>
  ({ name: s?.stale ? `${name} (збережена копія: ${s.stale})` : name, url, at: s?.fetchedAt ?? null, freshness: !s ? 'unknown' : s.stale ? 'stale' : 'fresh' });

export function industrySources(ind: Industry, marketAt: number | null, marketStale: boolean, wiki: string[] = []): DataSource[] {
  return [
    { name: 'ESI: ринкові ордери й історія регіону, найстаріші дані цього розрахунку', url: 'https://esi.evetech.net', at: marketAt, freshness: marketAt === null ? 'unknown' : marketStale ? 'stale' : 'fresh' },
    stampSource('ESI /markets/prices: ціни CCP для оцінки вартості роботи', 'https://esi.evetech.net/markets/prices', adjustedStore.get()),
    stampSource('ESI /industry/systems: індекси вартості систем', 'https://esi.evetech.net/industry/systems', indicesStore.get()),
    { name: `CCP Static Data Export: креслення, реакції, переробка, PI, навички (зібрано ${ind.builtAt ? fmtDateTime(Date.parse(ind.builtAt)) : 'невідомо'})`, url: 'https://developers.eveonline.com/docs/services/static-data/', at: ind.builtAt ? Date.parse(ind.builtAt) : null },
    ...wiki.map((w) => ({ name: `EVE University Wiki: ${w}`, url: `https://wiki.eveuniversity.org/${w.replace(/ /g, '_')}` })),
  ];
}

const SOURCE_LABEL = { market: 'ринок', own: 'ціна гравця', none: 'немає ціни' } as const;

export function materialsTable(r: JobResult, title = 'Матеріали однієї роботи'): ReportTable {
  return {
    title, origin: 'calculated', note: 'Кількість уже з ME креслення, споруди й ригів. «Ціна з»: ринок ESI або ціна, яку ввів гравець.',
    columns: ['Матеріал', 'type_id', 'Кількість', 'Ціна од., ISK', 'Разом, ISK', 'Ціна з'],
    rows: r.materials.map((m) => [typeName(m.typeId), m.typeId, m.qty, num(m.unit), isk(m.total), SOURCE_LABEL[m.source]]),
  };
}

/** The production tree flattened with depth, so a table keeps the structure. */
export function chainTable(tree: ChainNode): ReportTable {
  const rows: (string | number | null)[][] = [];
  const walk = (n: ChainNode, depth: number) => {
    rows.push([
      `${'  '.repeat(depth)}${depth ? '└ ' : ''}${typeName(n.typeId)}`, depth, n.qty, n.kind === 'raw' ? 'сировина' : n.kind === 'reaction' ? 'реакція' : 'виробництво', n.runs, n.surplus,
      n.loop ? 'замкнене коло: лише купівля' : n.choice === 'build' ? 'робити' : n.choice === 'buy' ? 'купити' : 'немає ціни', isk(n.buyCost), isk(n.buildCost), isk(n.jobCost), Math.round(n.seconds),
    ]);
    for (const c of n.children) walk(c, depth + 1);
  };
  walk(tree, 0);
  return {
    title: 'Ланцюг виробництва: робити чи купити', origin: 'calculated',
    note: 'Кожен рівень порівнює купівлю готового з виробництвом із матеріалів разом із вартістю роботи. Обирається дешевше, якщо відомі обидві ціни.',
    columns: ['Предмет', 'Рівень', 'Потрібно', 'Вид', 'Прогонів', 'Зайве', 'Рішення', 'Купити, ISK', 'Зробити, ISK', 'Вартість роботи, ISK', 'Тривалість, с'],
    rows,
  };
}

export function jobFacts(r: JobResult): Fact[] {
  return [
    fact('Вартість матеріалів', isk(r.materialCost), 'calculated', 'ISK', r.missingPrices.length ? `немає ціни для ${r.missingPrices.length} матеріалів: ${r.missingPrices.map(typeName).join(', ')}` : undefined),
    fact('Оцінка предмета для вартості роботи (EIV)', isk(r.eiv), 'calculated', 'ISK', r.eivMissing.length ? `немає цін CCP для ${r.eivMissing.map(typeName).join(', ')}` : 'сума цін CCP матеріалів'),
    fact('Вартість роботи', isk(r.jobCost), 'calculated', 'ISK'),
    fact('Вкладений капітал (матеріали + робота + додаткове)', isk(r.totalCost), 'calculated', 'ISK'),
    fact('Собівартість одиниці', isk(r.unitCost), 'calculated', 'ISK'),
    fact('Ціна продажу всієї продукції до податків', isk(r.productPrice), 'market', 'ISK'),
    fact('Виручка після податку й брокера', isk(r.netRevenue), 'calculated', 'ISK'),
    fact('Потенційний прибуток', isk(r.profit), 'calculated', 'ISK'),
    fact('Прибуток з одиниці', r.profit === null || !r.units ? null : isk(r.profit / r.units), 'calculated', 'ISK'),
    fact('ROI (прибуток / вкладений капітал)', num(r.roi, 1), 'calculated', '%'),
    fact('Тривалість', Math.round(r.seconds), 'calculated', 'с'),
    fact('Прибуток за годину роботи', isk(r.profitPerHour), 'calculated', 'ISK/год'),
    fact('Беззбиткова ціна одиниці', num(r.breakEven), 'calculated', 'ISK', 'з податком і брокером, на сітці цін гри'),
  ];
}

/** Oldest order book among the ids that have one, and whether any of them is an older saved copy. */
export function marketAge(ids: readonly number[]): { at: number | null; stale: boolean; problem: string | null } {
  const data = marketStore.get();
  let at = Infinity;
  let problem: string | null = null;
  for (const id of ids) {
    const x = data.get(id);
    if (!x) continue;
    at = Math.min(at, x.book.fetchedAt);
    problem ??= x.problem ?? null;
  }
  return { at: Number.isFinite(at) ? at : null, stale: problem !== null, problem };
}

/** One row per job result, for the list pages (reactions, scanner). */
export function jobRow(name: string, r: JobResult, notes: string): (string | number | null)[] {
  return [name, r.units, isk(r.materialCost), isk(r.jobCost), isk(r.netRevenue), isk(r.profit), num(r.roi, 1), Math.round(r.seconds), isk(r.profitPerHour), notes];
}
export const JOB_COLUMNS = ['Продукт', 'Одиниць', 'Сировина, ISK', 'Робота, ISK', 'Виручка після комісій, ISK', 'Потенційний прибуток, ISK', 'ROI, %', 'Тривалість, с', 'Прибуток за годину, ISK', 'Примітки'];
