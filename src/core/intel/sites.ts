import { words, type SourceId, type Space, type Threat } from './common';

export type SiteKind = 'relic' | 'data' | 'combat';
export const SITE_KIND_LABELS: Record<SiteKind, string> = { relic: 'Relic', data: 'Data', combat: 'Combat' };

/** What a frigate without weapons may expect. Says nothing about other players. */
export type Unarmed = 'yes' | 'partly' | 'no';
export const UNARMED_LABELS: Record<Unarmed, string> = { yes: 'Можна без зброї', partly: 'Лише з досвідом', no: 'Без зброї не йти' };

export interface Site {
  id: string;
  /** Name in the scanner. "(фракція)" stands for a pirate faction. */
  name: string;
  kind: SiteKind;
  group: string;
  /** Empty when no source names the space. */
  spaces: Space[];
  /** Finer location where the space alone is not enough. */
  where?: string;
  /** Scanning difficulty I–V as the wiki gives it. */
  level?: string;
  /** Counts of containers from the easiest to the hardest. */
  containers?: string;
  threat: Threat;
  unarmed: Unarmed;
  npc: string;
  hazard: string;
  tip?: string;
  source: SourceId;
}

const PLAYERS = 'Відомих пасток немає. Головна небезпека: інші гравці.';
const NO_NPC = 'Немає';

type Row = [name: string, level: string, counts: string];
const pirate = (prefix: string, kind: SiteKind, spaces: Space[], labels: string, rows: Row[], where?: string): Site[] =>
  rows.map(([name, level, counts]) => ({
    id: `${prefix}-${name}`.toLowerCase().replace(/[^a-z]+/g, '-'), name: `${prefix} (фракція) ${name}`, kind, group: 'Піратські сайти', spaces, level,
    ...(where ? { where } : {}), containers: `${labels}: ${counts}`, threat: 'calm' as const, unarmed: 'yes' as const, npc: NO_NPC, hazard: PLAYERS, source: 'siteList' as const,
  }));

const SLEEPERS: [cls: string, data: string[], relic: string[]][] = [
  ['C1', ['Unsecured Perimeter Amplifier', 'Unsecured Perimeter Information Center'], ['Forgotten Perimeter Coronation Platform', 'Forgotten Perimeter Power Array']],
  ['C2', ['Unsecured Perimeter Comms Relay', 'Unsecured Perimeter Transponder Farm'], ['Forgotten Perimeter Gateway', 'Forgotten Perimeter Habitation Coils']],
  ['C3', ['Unsecured Frontier Database', 'Unsecured Frontier Receiver'], ['Forgotten Frontier Quarantine Outpost', 'Forgotten Frontier Recursive Depot']],
  ['C4', ['Unsecured Frontier Digital Nexus', 'Unsecured Frontier Trinary Hub'], ['Forgotten Frontier Conversion Module', 'Forgotten Frontier Evacuation Center']],
  ['C5', ['Unsecured Frontier Enclave Relay', 'Unsecured Frontier Server Bank'], ['Forgotten Core Data Field', 'Forgotten Core Information Pen']],
  ['C6', ['Unsecured Core Backup Array', 'Unsecured Core Emergence'], ['Forgotten Core Assembly Hall', 'Forgotten Core Circuitry Disassembler']],
];
const sleeper = (cls: string, kind: SiteKind) => (name: string): Site => ({
  id: name.toLowerCase().replace(/ /g, '-'), name, kind, group: 'Сайти Sleepers', spaces: ['wh'], where: cls, threat: 'danger', unarmed: 'no',
  npc: 'Sleepers одразу на місці, сильніші за варту аномалій того самого класу', hazard: 'Контейнери можна зламувати лише після бою або під вогнем.',
  tip: 'Назви Unsecured і Forgotten завжди означають Sleepers.', source: 'sites',
});

const GHOSTS: [prefix: string, space: Space, dps: string][] = [
  ['Lesser', 'high', 'Навіть у highsec близько 500 DPS разом'], ['Standard', 'low', 'Сильніші, ніж у highsec'], ['Improved', 'null', 'Сильні'], ['Superior', 'wh', 'Найсильніші'],
];

const COMBAT_RUINS: [string, string][] = [
  ['Ancient Ruins', 'Catch'], ['Bloated Ruins', 'Wicked Creek'], ['Crumbling Ruins', 'Vale of the Silent'], ['Festering Ruins', 'Fountain'],
  ['Forgotten Ruins', 'Delve'], ['Hidden Ruins', 'Cloud Ring'], ['Wispy Ruins', 'Feythabolis'],
];
const DRONE_REGIONS = 'Cobalt Edge, Perrigen Falls, Malpais, Oasa, Kalevala Expanse, Outer Passage, Etherium Reach, The Spire';

export const SITES: Site[] = [
  ...pirate('Local', 'data', ['high'], 'Info Shard / Com Tower', [
    ['Mainframe', 'I', '2 / 0'], ['Virus Test Site', 'I', '2 / 0'], ['Data Processing Center', 'II', '3 / 0'], ['Shattered Life-Support Unit', 'II', '3 / 0'],
    ['Data Terminal', 'III', '3 / 1'], ['Production Installation', 'III', '3 / 1'], ['Backup Server', 'IV', '3 / 2'], ['Minor Shipyard', 'IV', '3 / 2'],
  ]),
  ...pirate('Crumbling', 'relic', ['high'], 'Debris / Rubble', [
    ['Antiquated Outpost', 'I', '3 / 0'], ['Excavation', 'I', '3 / 0'], ['Crystal Quarry', 'II', '4 / 0'], ['Solar Harvesters', 'II', '4 / 0'],
    ['Explosive Debris', 'III', '5 / 0'], ['Stone Formation', 'III', '5 / 1'], ['Abandoned Colony', 'IV', '5 / 1'], ['Mining Installation', 'IV', '5 / 1'],
  ]),
  ...pirate('Regional', 'data', ['low'], 'Info Shard / Com Tower / Mainframe', [
    ['Data Fortress', 'I', '1 / 1 / 1'], ['Mainframe', 'I', '1 / 1 / 1'], ['Command Center', 'II', '1 / 2 / 1'], ['Data Processing Center', 'II', '1 / 2 / 1'],
    ['Data Mining Site', 'III або IV', '1 / 2 / 2 або 1 / 3 / 2'], ['Data Terminal', 'III', '1 / 2 / 2'], ['Backup Server', 'IV', '2 / 2 / 2'], ['Secure Server', 'IV', '1 / 3 / 2'],
  ]),
  ...pirate('Decayed', 'relic', ['low'], 'Debris / Rubble / Remains', [
    ['Excavation', 'I', '1 / 2 / 1'], ['Particle Accelerator', 'I', '1 / 2 / 1'], ['Collision Site', 'II', '2 / 2 / 1'], ['Mass Grave', 'II', '1 / 3 / 2'],
    ['Lone Vessel', 'III', '1 / 3 / 2'], ['Rock Formation', 'III', '1 / 3 / 2'], ['Mining Installation', 'IV', '2 / 4 / 2'], ['Quarry', 'IV', '2 / 4 / 2'],
  ]),
  ...pirate('Central', 'data', ['null', 'wh'], 'Com Tower / Mainframe / Databank', [
    ['Sparking Transmitter', 'I', '1 / 3 / 1'], ['Survey Site', 'I', '2 / 2 / 2'], ['Command Center', 'III', '1 / 2 / 3'], ['Data Mining Site', 'III у W-space, IV у nullsec', '1 / 2 / 4'],
  ], 'Nullsec, C1–C3, зруйновані системи'),
  ...pirate('Ruined', 'relic', ['null', 'wh'], 'Rubble / Remains / Ruins', [
    ['Monument Site', 'I', '2 / 3 / 1'], ['Temple Site', 'II', '1 / 3 / 2'], ['Science Outpost', 'III', '0 / 4 / 2'], ['Crystal Quarry', 'III у W-space, IV у nullsec', '1 / 3 / 3'],
  ], 'Nullsec, C1–C3, зруйновані системи'),
  {
    id: 'ruined-rogue-drone', name: 'Ruined Rogue Drone (сайт)', kind: 'relic', group: 'Сайти дронів', spaces: ['null', 'wh'], where: `C1–C3 і регіони дронів: ${DRONE_REGIONS}`,
    threat: 'calm', unarmed: 'yes', npc: NO_NPC, hazard: 'Сайт зникає дуже швидко. Не відлітайте без закладки на цій сітці, якщо не тікаєте.',
    tip: 'Може містити здобич будь-якої фракції.', source: 'sites',
  },
  {
    id: 'abandoned-research-complex', name: 'Abandoned Research Complex (DA005, DA015, DA025, DC007, DC035, DG003, DG018, DM083)', kind: 'data', group: 'Сайти дронів', spaces: ['null'],
    where: DRONE_REGIONS, containers: 'High-Security Containment Facility 2, Research and Development Laboratories 1', threat: 'care', unarmed: 'partly',
    npc: 'Після невдалого злому можуть з\'явитися слабкі фрегати-дрони', hazard: 'Контейнер не зникає після невдач, але поки дрони живі, зламувати далі не можна.',
    tip: 'Кілька бойових дронів T1-корабля розвідки вистачає. Сайт може дати ескалацію.', source: 'sites',
  },
  {
    id: 'detected', name: 'Detected (назва звичайного сайту)', kind: 'relic', group: 'Піратські сайти', spaces: ['null'], where: 'Суверенний nullsec, до 5 стрибків від Sovereignty Hub з модернізацією',
    level: 'зазвичай III–IV або вище', threat: 'calm', unarmed: 'yes', npc: 'Немає. Виняток: data-сайти регіонів дронів, де невдалий злом викликає дронів', hazard: PLAYERS,
    tip: 'Перший відкритий контейнер уже завершує сайт і може дати ескалацію.', source: 'sites',
  },
  ...GHOSTS.map(([prefix, space, npc]): Site => ({
    id: `ghost-${space}`, name: `${prefix} (фракція) Covert Research Facility`, kind: 'data', group: 'Ghost Site', spaces: [space], threat: 'danger', unarmed: 'no',
    npc: `${npc}. Прилітають після прихованого таймера, серед них зазвичай є один із warp disruptor (до 24 км)`,
    hazard: 'Прихований таймер від 30 секунд до кількох хвилин, видно лише останні 30. Потім вибухають усі контейнери. Одна невдача злому теж вибух: 4000–6000 шкоди в радіусі 10 км.',
    tip: 'Досвідчені встигають 1–2 контейнери й відходять за 40 км. Для першого разу беріть корабель, який не шкода.', source: 'ghost',
  })),
  {
    id: 'besieged', name: 'Besieged Covert Research Facility', kind: 'combat', group: 'Бойові сайти', spaces: ['low'], threat: 'danger', unarmed: 'no', npc: 'Лінкори й крейсери Mordu\'s Legion',
    hazard: 'Назва схожа на Ghost Site, але це бойова аномалія. Корабель для злому тут гине.', source: 'ghost',
  },
  {
    id: 'contested', name: 'Contested Covert Research Facility', kind: 'data', group: 'Бойові сайти', spaces: [], threat: 'danger', unarmed: 'no', npc: 'Не підтверджено',
    hazard: 'Самознищується через 45–60 секунд після прильоту, 2000 шкоди. Вікі не певна, чи сайт ще є в грі.', source: 'sites',
  },
  ...([['Limited', 'IV'], ['Standard', 'IV'], ['Superior', 'V']] as const).map(([size, level]): Site => ({
    id: `cache-${size.toLowerCase()}`, name: `${size} Sleeper Cache`, kind: 'data', group: 'Sleeper Cache', spaces: ['high', 'low', 'null'], level, threat: 'danger',
    unarmed: size === 'Limited' ? 'partly' : 'no', npc: 'Гармати-вартові залежно від кімнати',
    hazard: 'Вибухи після невдалого злому, таймери, отруйні хмари, міни на близькість. Вхід через acceleration gate з обмеженням розміру.',
    tip: 'Потрібні обидва аналізатори. Без прочитаного покрокового гайда саме для цього варіанта не заходьте.', source: 'sites',
  })),
  ...SLEEPERS.flatMap(([cls, data, relic]) => [...data.map(sleeper(cls, 'data')), ...relic.map(sleeper(cls, 'relic'))]),
  {
    id: 'silent-battleground', name: 'Silent Battleground', kind: 'data', group: 'Особливі сайти', spaces: ['wh'], where: 'зруйновані системи', containers: '20 relic і data в радіусі 60 км',
    threat: 'care', unarmed: 'partly', npc: 'Немає', hazard: 'За ранніми повідомленнями має таймер понад 30 хвилин і закінчується вибухом.', tip: 'Дві невдачі не знищують контейнер.', source: 'sites',
  },
  ...COMBAT_RUINS.map(([name, region]): Site => ({
    id: `combat-${name.toLowerCase().replace(/ /g, '-')}`, name, kind: 'relic', group: 'Бойові сайти', spaces: ['null'], where: region, threat: 'danger', unarmed: 'no',
    npc: 'Великі загони кількох піратських фракцій', hazard: 'Рідкісний бойовий relic-сайт для добре підготовлених кораблів.', source: 'sites',
  })),
  {
    id: 'aegis', name: 'AEGIS Capital Ship Security Facility', kind: 'data', group: 'Бойові сайти', spaces: ['low', 'null', 'wh'], where: 'у W-space лише C5–C6', threat: 'danger', unarmed: 'no', npc: 'Загін у відповідь після однієї невдачі злому ключа',
    hazard: 'Системи зі складністю вище за Hard. Заходити лише підготовленим.', source: 'sites',
  },
  {
    id: 'aegis-transfer', name: 'AEGIS Secure Transfer Facility', kind: 'combat', group: 'Бойові сайти', spaces: ['low', 'null', 'wh'], threat: 'danger', unarmed: 'no', npc: 'Переважно бойовий сайт', hazard: 'Злому тут мало.', source: 'sites',
  },
  {
    id: 'scc', name: 'SCC Secure Key Storage', kind: 'combat', group: 'Бойові сайти', spaces: ['low', 'null', 'wh'], threat: 'danger', unarmed: 'no', npc: 'Фактично бойовий сайт', hazard: 'Не плутайте зі звичайним data-сайтом.', source: 'sites',
  },
  {
    id: 'overmind', name: 'Overmind Nursery Grove', kind: 'combat', group: 'Бойові сайти', spaces: [], threat: 'danger', unarmed: 'no', npc: 'Бойовий сайт', hazard: 'Справжнього злому немає.', source: 'sites',
  },
  {
    id: 'exfil', name: 'Intelligence Exfil (Republic, Federal, State, Imperial)', kind: 'data', group: 'Особливі сайти', spaces: ['high', 'low'], where: 'Bulwark-системи чотирьох імперій', threat: 'danger', unarmed: 'no',
    npc: 'Вороги на місці', hazard: 'Acceleration gate дає Suspect: вас зможе атакувати будь-хто. Вхід лише для T1 і Navy фрегатів.', source: 'sites',
  },
];

// Words of faction names, also as they appear in container names.
const FACTIONS = ['angel', 'cartel', 'blood', 'raider', 'raiders', 'guristas', 'guris', 'sansha', 'serpentis', 'rogue', 'drone', 'drones'];
const SERVICE = new Set(['фракція', 'сайт', 'назва', 'звичайного', 'сайту']);

/**
 * Finds sites by a full scanner name ("Ruined Angel Temple Site") or a part of it.
 * The faction is dropped because the same site exists for every faction.
 */
export function findSites(query: string, list: readonly Site[] = SITES): Site[] {
  const all = words(query);
  if (all.length === 0) return [...list];
  const detected = all[0] === 'detected' && all.length > 1;
  const rest = (detected ? all.slice(1) : all).filter((w) => !FACTIONS.includes(w));
  const ghost = all.includes('covert') && all.includes('research');
  const q = rest.length ? rest : all;
  const hit = (text: string) => q.every((w) => words(text).some((t) => !SERVICE.has(t) && t.startsWith(w)));
  const byName = list.filter((s) => hit(s.name));
  if (byName.length || ghost) return byName;
  return list.filter((s) => hit(`${s.name} ${s.group} ${s.where ?? ''} ${SITE_KIND_LABELS[s.kind]}`));
}
