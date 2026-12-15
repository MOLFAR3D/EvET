/** Where a kind of site, ore or wormhole can be met. */
export type Space = 'high' | 'low' | 'null' | 'wh' | 'pochven';
export const SPACE_LABELS: Record<Space, string> = { high: 'Highsec', low: 'Lowsec', null: 'Nullsec', wh: 'W-space', pochven: 'Pochven' };

/**
 * One scale for the whole application. There is no "safe": the best grade only says that the place
 * itself has no known hostile mechanics, other players are possible everywhere.
 */
export type Threat = 'calm' | 'care' | 'danger';
export const THREAT_LABELS: Record<Threat, string> = { calm: 'Без NPC', care: 'Обережно', danger: 'Небезпечно' };

/** Every gameplay fact points to one of these. Wiki texts were read on CHECKED, the wording here is our own. */
export const CHECKED = '2026-12-14';
const WIKI = 'https://wiki.eveuniversity.org/';
const wiki = (page: string, title: string) => ({ title: `EVE University Wiki: ${title}`, url: WIKI + page });
export const SOURCES = {
  sde: { title: 'EVE Static Data Export (CCP)', url: 'https://developers.eveonline.com/static-data' },
  esi: { title: 'EVE Swagger Interface (CCP)', url: 'https://esi.evetech.net/' },
  signatures: wiki('Cosmic_signatures', 'Cosmic signatures'),
  sites: wiki('Relic_and_data_sites', 'Relic and data sites'),
  siteList: wiki('List_of_data_and_relic_sites', 'List of data and relic sites'),
  ghost: wiki('Ghost_Site', 'Ghost Site'),
  cache: wiki('Sleeper_Cache', 'Sleeper Cache'),
  hacking: wiki('Hacking', 'Hacking'),
  wormholes: wiki('Wormholes', 'Wormholes'),
  whAttributes: wiki('Wormhole_attributes', 'Wormhole attributes'),
  gas: wiki('Gas_cloud_harvesting', 'Gas cloud harvesting'),
  ore: wiki('Asteroids_and_ore', 'Asteroids and ore'),
  ice: wiki('Ice_harvesting', 'Ice harvesting'),
  moon: wiki('Moon_mining', 'Moon mining'),
  barren: wiki('Barren_Perimeter_Reservoir', 'Barren Perimeter Reservoir'),
  token: wiki('Token_Perimeter_Reservoir', 'Token Perimeter Reservoir'),
  minor: wiki('Minor_Perimeter_Reservoir', 'Minor Perimeter Reservoir'),
  ordinary: wiki('Ordinary_Perimeter_Reservoir', 'Ordinary Perimeter Reservoir'),
  sizeable: wiki('Sizeable_Perimeter_Reservoir', 'Sizeable Perimeter Reservoir'),
  bountiful: wiki('Bountiful_Frontier_Reservoir', 'Bountiful Frontier Reservoir'),
  vast: wiki('Vast_Frontier_Reservoir', 'Vast Frontier Reservoir'),
  instrumental: wiki('Instrumental_Core_Reservoir', 'Instrumental Core Reservoir'),
  vital: wiki('Vital_Core_Reservoir', 'Vital Core Reservoir'),
  manufacturing: wiki('Manufacturing', 'Manufacturing'),
  research: wiki('Research', 'Research'),
  invention: wiki('Invention', 'Invention'),
  reprocessing: wiki('Reprocessing', 'Reprocessing'),
  pi: wiki('Planetary_Industry', 'Planetary Industry'),
  piCommodities: wiki('Planetary_Commodities', 'Planetary Commodities'),
  reactions: wiki('Reactions', 'Reactions'),
} as const;
export type SourceId = keyof typeof SOURCES;

/** Lower case words without punctuation, for tolerant search. */
export const words = (s: string): string[] => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
export const matches = (query: string, text: string): boolean => {
  const t = ` ${words(text).join(' ')}`;
  return words(query).every((w) => t.includes(` ${w}`) || (w.length > 3 && t.includes(w)));
};
