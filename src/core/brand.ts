/** One place for the product name, so that pages, files and reports never disagree. */
export const BRAND = {
  name: 'NEXORA',
  subtitle: 'New Eden Intelligence System',
  codename: 'CLARITY',
  tagline: 'KNOW THE UNKNOWN.',
  version: '1.1.0-beta.2',
  /**
   * Public Client ID of the shared EVE SSO application of the published site (callback
   * https://molfar3d.github.io/EvET/). Public by design: the browser sends it in every login address.
   * Never put a Client Secret anywhere in this project.
   */
  eveClientId: '34ab650682dd4da19b28a71d3bb8cee1' as string,
} as const;

/** Start of every exported file name. */
export const FILE_PREFIX = 'nexora';

/**
 * Names under which browsers of version 0.2 already keep player data. They are never shown.
 * Renaming them would make a basket or journal look lost, so they stay as they are.
 */
export const STORAGE = {
  database: 'molfar-market-terminal',
  channel: 'molfar-market-terminal',
  settings: 'molfar.settings',
  filters: 'molfar.filters',
  mining: 'nexora.mining',
} as const;
