// Mission knowledge: what a mission is, as far as sources say. Every field may be unknown (null), and
// every record says where it came from, when it was read and how well it is verified. Values that
// depend on the agent, the character or the market (reward, LP, ISK/hour) are never stored as fixed
// facts here: the reference numbers a source gives are kept as "reference", the rest is computed.

export type MissionCategory = 'security' | 'distribution' | 'mining' | 'storyline' | 'epic' | 'cosmos' | 'burner' | 'career' | 'other';
export const CATEGORY_LABELS: Record<MissionCategory, string> = {
  security: 'Безпека (бойові)',
  distribution: 'Доставка',
  mining: 'Видобуток',
  storyline: 'Сюжетні',
  epic: 'Епічні арки',
  cosmos: 'COSMOS',
  burner: 'Burner',
  career: 'Кар\'єрні агенти',
  other: 'Інші',
};

export type DamageType = 'em' | 'thermal' | 'kinetic' | 'explosive';
export const DAMAGE_TYPES: readonly DamageType[] = ['em', 'thermal', 'kinetic', 'explosive'];
export const DAMAGE_LABELS: Record<DamageType, string> = { em: 'EM', thermal: 'Thermal', kinetic: 'Kinetic', explosive: 'Explosive' };

export type Ewar = 'scram' | 'disrupt' | 'web' | 'ecm' | 'damp' | 'paint' | 'neut' | 'tracking' | 'guidance' | 'other';
export const EWAR_LABELS: Record<Ewar, string> = {
  scram: 'Warp scrambler',
  disrupt: 'Warp disruptor',
  web: 'Stasis webifier',
  ecm: 'ECM (jam)',
  damp: 'Sensor dampener',
  paint: 'Target painter',
  neut: 'Energy neutralizer',
  tracking: 'Tracking disruptor',
  guidance: 'Guidance disruptor',
  other: 'Інше',
};
/** EWAR that stops the player from warping away. */
export const WARP_EWAR: ReadonlySet<Ewar> = new Set(['scram', 'disrupt']);

/** Verified: read from the source and checked against a second one or the game. */
export type Verification = 'verified' | 'sourced' | 'conflict' | 'unverified';
export const VERIFICATION_LABELS: Record<Verification, string> = {
  verified: 'Перевірено',
  sourced: 'З джерела',
  conflict: 'Джерела розходяться',
  unverified: 'Не перевірено',
};

export interface SourceRef {
  /** 'eveuni', 'corp:<name>', 'player' … */
  id: string;
  title: string;
  url: string | null;
  /** ISO date the source was read. */
  retrieved: string;
  /** Revision id or version of the source page, when it has one. */
  revision: string | null;
  license: string | null;
  /** Corporation and player notes are observations, not canonical mission facts. */
  kind: 'canonical' | 'community' | 'corporation' | 'player';
}

/** One pocket (room) of a mission: what is there and what starts the next wave. */
export interface Pocket {
  title: string;
  /** Short lines: groups, waves, triggers. In English as the source writes NPC names. */
  notes: string[];
}

export interface Mission {
  /** Stable id: slug of the English name, plus level and faction for variants. */
  id: string;
  name: string;
  /** Localized names: uk, ru … Missing when no source gives one. */
  names: Partial<Record<string, string>>;
  category: MissionCategory;
  level: number | null;
  /** Variant of a mission with the same name, usually the enemy faction. */
  variant: string | null;
  /** Mission type as the source names it: Encounter, Courier, Mining, Trade … */
  type: string | null;
  /** Fixed facts. */
  enemies: string[];
  damageDealt: DamageType[] | null;
  damageToDeal: DamageType[] | null;
  ewar: Ewar[] | null;
  objective: string | null;
  completion: string | null;
  pockets: Pocket[] | null;
  /** Free notes that a source gives: blitz, triggers, hazards, restrictions. */
  blitz: string | null;
  hazards: string[];
  restrictions: string[];
  /** Ships allowed, as the source says (e.g. "no battleships through the gate"). */
  shipLimits: string | null;
  /** Ship advice the source gives. */
  shipSuggestion: string | null;
  /** Null when no source says it. */
  omegaOnly: boolean | null;
  /** Agent-dependent values that a source quotes for one agent: shown only as reference. */
  reference: { reward: number | null; bonus: number | null; lp: number | null; bounties: number | null };
  sources: SourceRef[];
  verification: Verification;
  limitations: string[];
  /** The source page this record was read from: title, revision and when it was last edited. */
  page: { title: string; revision: number; edited: string } | null;
}

/** Coverage of the bundled database, for display: never claim more than what is counted here. */
export interface Coverage {
  total: number;
  byCategory: Partial<Record<MissionCategory, number>>;
  byLevel: Record<string, number>;
  /** Missions with each tactical fact known. */
  known: { enemies: number; damageDealt: number; damageToDeal: number; ewar: number; objective: number; pockets: number };
  verification: Record<Verification, number>;
  oldestSource: string | null;
  newestSource: string | null;
}

export function coverage(list: readonly Mission[]): Coverage {
  const c: Coverage = {
    total: list.length, byCategory: {}, byLevel: {},
    known: { enemies: 0, damageDealt: 0, damageToDeal: 0, ewar: 0, objective: 0, pockets: 0 },
    verification: { verified: 0, sourced: 0, conflict: 0, unverified: 0 },
    oldestSource: null, newestSource: null,
  };
  for (const m of list) {
    c.byCategory[m.category] = (c.byCategory[m.category] ?? 0) + 1;
    const lv = m.level === null ? '?' : String(m.level);
    c.byLevel[lv] = (c.byLevel[lv] ?? 0) + 1;
    if (m.enemies.length) c.known.enemies++;
    if (m.damageDealt?.length) c.known.damageDealt++;
    if (m.damageToDeal?.length) c.known.damageToDeal++;
    if (m.ewar !== null) c.known.ewar++;
    if (m.objective) c.known.objective++;
    if (m.pockets?.length) c.known.pockets++;
    c.verification[m.verification]++;
    for (const s of m.sources) {
      if (!c.oldestSource || s.retrieved < c.oldestSource) c.oldestSource = s.retrieved;
      if (!c.newestSource || s.retrieved > c.newestSource) c.newestSource = s.retrieved;
    }
  }
  return c;
}

export const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
export const missionId = (name: string, level: number | null, variant: string | null) => [slug(name), level ? `l${level}` : '', variant ? slug(variant) : ''].filter(Boolean).join('-');
