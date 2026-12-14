import gen from './sde.gen.json';

export interface Wormhole {
  code: string;
  target: number;
  /** Hours. */
  lifetime: number;
  /** Tonnes. */
  totalMass: number;
  jumpMass: number;
  regeneration: number;
  /** Where this type appears, from the wiki table. Null when the table has no origin. */
  from: string | null;
}

// "Goes from" column of the EVE University table. The SDE holds no origins. K162 is the far side of any other type.
const ORIGINS: Record<string, string> = {
  A239: 'C2', A641: 'HS', A982: 'C3', B041: 'HS', B274: 'C2', B449: 'LS NS', B520: 'C6', C125: 'C1', C140: 'C5 C6', C247: 'C4', C248: 'C6', C391: 'C6', C729: 'ADJ',
  D364: 'C5', D382: 'C2', D792: 'C5', D845: 'C3', E175: 'C5', E545: 'C2', E587: 'Thera', F135: 'C2 C3 C5', F216: 'C2 C3 C4 C5 C6', F353: 'C1', G024: 'C6', H121: 'C1',
  H296: 'C5', H900: 'C4', I182: 'C3', J244: 'C1', J377: 'C1 C2 C3 C4', J492: 'C4', K329: 'C4', K346: 'C3', L031: 'NS', L477: 'C6', L614: 'C1', M164: 'LS', M267: 'C5',
  M555: 'HS', M609: 'C1', N062: 'C2', N110: 'C1', N290: 'C4', N432: 'LS NS', N766: 'C4', N770: 'C3', N944: 'LS NS', N968: 'C3', O128: 'HS LS NS', O477: 'C2', O883: 'C1',
  P060: 'C4', Q063: 'Thera', Q317: 'C6', R051: 'HS', R081: 'Pochven', R474: 'C2', R943: 'HS LS NS', S047: 'C4', S199: 'LS NS', S804: 'C1', T405: 'C3', T458: 'HS', U210: 'C3',
  U319: 'LS NS', U372: 'DRONE', U574: 'C4', V283: 'HS', V301: 'C3', V753: 'C5', V898: 'Thera', V911: 'C6', W237: 'C6', X450: 'Pochven', X702: 'HS LS NS', X877: 'C4',
  Y683: 'C2', Y790: 'C5', Z060: 'C1', Z142: 'C5 C6', Z457: 'C6', Z647: 'C2', Z971: 'HS LS NS',
};
const ORIGIN_WORDS: Record<string, string> = { HS: 'Highsec', LS: 'Lowsec', NS: 'Nullsec', ADJ: 'системи поруч із Pochven', DRONE: 'Nullsec дронів' };
const DESTINATION_NOTES: Record<string, string> = { J377: 'Lowsec, система Turnur', J492: 'Lowsec, система Tabbetzur' };

const TARGETS: Record<number, string> = {
  1: 'C1', 2: 'C2', 3: 'C3', 4: 'C4', 5: 'C5', 6: 'C6', 7: 'Highsec', 8: 'Lowsec', 9: 'Nullsec', 12: 'Thera', 13: 'C13, малі зруйновані системи',
  14: 'Drifter, Sentinel', 15: 'Drifter, Barbican', 16: 'Drifter, Vidette', 17: 'Drifter, Conflux', 18: 'Drifter, Redoubt', 25: 'Pochven',
};

export type Category = 'known' | 'low-class' | 'high-class' | 'special';
export const CATEGORY_LABELS: Record<Category, string> = { known: 'Відомий космос', 'low-class': 'C1–C3', 'high-class': 'C4–C6', special: 'Thera, Drifter, C13, Pochven' };
export const categoryOf = (target: number): Category => (target <= 3 ? 'low-class' : target <= 6 ? 'high-class' : target <= 9 ? 'known' : 'special');

export const WORMHOLES: Wormhole[] = (gen.wormholes as [string, number, number, number, number, number][]).map(([code, target, lifetime, total, jump, regen]) => ({
  code, target, lifetime, totalMass: total / 1000, jumpMass: jump / 1000, regeneration: regen / 1000, from: ORIGINS[code] ?? null,
}));

export const destinationText = (w: Wormhole) => DESTINATION_NOTES[w.code] ?? TARGETS[w.target] ?? `клас ${w.target}`;
export const originText = (w: Wormhole) => w.from?.split(' ').map((o) => ORIGIN_WORDS[o] ?? o).join(', ') ?? 'немає в довіднику';

export interface HoleSize { id: string; label: string; aura: string; ships: string }
export const SIZES: HoleSize[] = [
  { id: 'small', label: 'Small', aura: 'синя', ships: 'фрегати, есмінці, Venture, Pioneer' },
  { id: 'medium', label: 'Medium', aura: 'бірюзова', ships: 'до лінійних крейсерів, Retriever' },
  { id: 'large', label: 'Large', aura: 'сіра', ships: 'до лінкорів і Orca' },
  { id: 'xlarge', label: 'Extra large', aura: 'жовта', ships: 'фрейтери й капітальні, крім суперкапітальних' },
];
export const sizeOf = (jumpMass: number): HoleSize => SIZES[jumpMass <= 5_000 ? 0 : jumpMass <= 62_000 ? 1 : jumpMass < 1_000_000 ? 2 : 3]!;

/** What "Show Info" of a wormhole says and what to do about it. */
export const INDICATORS: { group: string; rows: { text: string; meaning: string; level: 'calm' | 'care' | 'danger' }[] }[] = [
  {
    group: 'Reliable Lifetime, надійний час життя', rows: [
      { text: 'Less than 1 day remaining', meaning: 'Менше доби, але понад 4 години. За часом проходити можна.', level: 'calm' },
      { text: 'Less than 4 hours remaining', meaning: 'Плануйте повернення зараз. Не відходьте далеко без іншого виходу.', level: 'care' },
      { text: 'Less than 1 hour remaining', meaning: 'Не заходьте, якщо не готові лишитися по той бік.', level: 'danger' },
      { text: 'Expired, closure imminent', meaning: 'Може зникнути будь-якої миті. Заходити без зондів і плану не варто.', level: 'danger' },
    ],
  },
  {
    group: 'Mass Stability, запас маси', rows: [
      { text: 'More than 50% remaining', meaning: 'Маси пройшло небагато.', level: 'calm' },
      { text: 'Less than 50% remaining', meaning: 'Перше стиснення. Малий корабель пройде, важкі можуть закрити прохід.', level: 'care' },
      { text: 'Less than 10% remaining', meaning: 'Критичний стан: наступний прохід може закрити червоточину за вами.', level: 'danger' },
    ],
  },
  {
    group: 'Куди веде, рядок опису', rows: [
      { text: 'unknown parts of space', meaning: 'W-space класу C1, C2 або C3.', level: 'care' },
      { text: 'dangerous unknown parts of space', meaning: 'W-space класу C4 або C5.', level: 'danger' },
      { text: 'deadly unknown parts of space', meaning: 'W-space класу C6.', level: 'danger' },
    ],
  },
];

export const WH_RULES: string[] = [
  'K162 це вихід, тобто другий бік чужої червоточини. Тип, масу й точний клас видно лише з того боку, де вона має власний код.',
  'Одразу після проходу збережіть закладку на червоточину. Гра не запам\'ятовує вхід сама, без закладки доведеться сканувати вихід.',
  'Тримайте core probes і launcher на борту завжди, коли заходите у W-space.',
  'Поляризація: той самий пілот не пройде ту саму червоточину в тому самому напрямку двічі за 5 хвилин. Зайшли й вийшли, тоді третій прохід закритий до кінця відліку.',
  'Місцевий чат у W-space не показує присутніх, доки вони не напишуть. Порожній список нічого не означає, покладайтеся на D-Scan.',
  'Загальна маса кожної червоточини випадкова в межах 90–110% від указаної.',
  'У C2 і C4 зазвичай дві сталі червоточини, у C1 і C3 одна. Коли стала зникає, в системі з\'являється інша того самого класу.',
  'Таймер агресії не заважає пройти крізь червоточину, якщо немає поляризації. Це шлях утечі.',
];
