import { lazy, type ReactNode } from 'react';
import type { IconName } from './icons';
// Every page is its own chunk: the first screen loads only the shell and the page it shows.
const page = <K extends string>(load: () => Promise<Record<K, unknown>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] as (p: { arg: string }) => ReactNode })));
const Basket = page(() => import('./pages/Basket'), 'Basket');
const Builder = page(() => import('./pages/Builder'), 'Builder');
const Calculator = page(() => import('./pages/Calculator'), 'Calculator');
const Discover = page(() => import('./pages/Discover'), 'Discover');
const Exploration = page(() => import('./pages/Exploration'), 'Exploration');
const Journal = page(() => import('./pages/Journal'), 'Journal');
const Gas = page(() => import('./pages/Gas'), 'Gas');
const Ore = page(() => import('./pages/Mining'), 'Ore');
const Orders = page(() => import('./pages/Orders'), 'Orders');
const Overview = page(() => import('./pages/Overview'), 'Overview');
const Scanner = page(() => import('./pages/Scanner'), 'Scanner');
const Settings = page(() => import('./pages/Settings'), 'Settings');
const Watchlist = page(() => import('./pages/Watchlist'), 'Watchlist');
const News = page(() => import('./pages/News'), 'News');

const cap = (name: 'Pilot' | 'Wallet' | 'Portfolio' | 'Assets' | 'Omega') => lazy(() => import('./pages/Capsuleer').then((m) => ({ default: m[name] })));
const Clone = page(() => import('./pages/Clone'), 'Clone');
const Fleet = page(() => import('./pages/Fleet'), 'Fleet');
const Finance = page(() => import('./pages/Finance'), 'Finance');
const Neural = lazy(() => import('./pages/Neural').then((m) => ({ default: m.Neural })));
const INDUSTRY = {
  Manufacturing: () => import('./pages/industry/Manufacturing'),
  Scanner: () => import('./pages/industry/Scanner'),
  Reactions: () => import('./pages/industry/Reactions'),
  Invention: () => import('./pages/industry/Invention'),
  Refining: () => import('./pages/industry/Refining'),
  Planetary: () => import('./pages/industry/Planetary'),
  Logistics: () => import('./pages/industry/Logistics'),
};
const ind = (name: string, file: keyof typeof INDUSTRY) =>
  lazy(() => INDUSTRY[file]().then((m) => ({ default: (m as unknown as Record<string, () => ReactNode>)[name]! })));
const Operations = lazy(() => import('./pages/Operations').then((m) => ({ default: m.Operations })));

export interface PageDef {
  page: IconName;
  label: string;
  /** For the phone strip, where space is scarce. */
  short?: string;
  render: (p: { arg: string }) => ReactNode;
}

export interface ModuleDef {
  id: string;
  label: string;
  /** Label of the phone tab. Modules without one live in the "More" menu. */
  tab?: string;
  pages: PageDef[];
}

/**
 * Navigation is built from this list. A new module (combat, ships, industry) is one more entry,
 * the shell does not change. Page ids are part of saved links, so they never change.
 */
export const MODULES: ModuleDef[] = [
  { id: 'command', label: 'Командний центр', tab: 'Центр', pages: [{ page: 'overview', label: 'Командний центр', render: Overview }] },
  {
    id: 'capsuleer', label: 'Капсулер', tab: 'Пілот', pages: [
      { page: 'pilot', label: 'Пілот', render: cap('Pilot') },
      { page: 'wallet', label: 'Гаманець', render: cap('Wallet') },
      { page: 'portfolio', label: 'Мої ордери', short: 'Ордери', render: cap('Portfolio') },
      { page: 'trading', label: 'Фінанси', render: Finance },
      { page: 'assets', label: 'Майно', render: cap('Assets') },
      { page: 'omega', label: 'Ціль Omega', short: 'Omega', render: cap('Omega') },
      { page: 'clone', label: 'Перехід клону', short: 'Клон', render: Clone },
      { page: 'fleet', label: 'Флот', render: Fleet },
    ],
  },
  {
    id: 'market', label: 'Ринок', tab: 'Ринок', pages: [
      { page: 'discover', label: 'Пошук можливостей', short: 'Пошук', render: Discover },
      { page: 'scanner', label: 'Сканер ринку', short: 'Сканер', render: Scanner },
      { page: 'basket', label: 'Торговий кошик', short: 'Кошик', render: Basket },
      { page: 'orders', label: 'Генератор ордерів', short: 'Ордери', render: Orders },
      { page: 'builder', label: 'Конструктор ордерів', short: 'Конструктор', render: Builder },
      { page: 'journal', label: 'Торговий журнал', short: 'Угоди', render: Journal },
      { page: 'watchlist', label: 'Список спостереження', short: 'Спостереження', render: Watchlist },
      { page: 'calculator', label: 'Калькулятор', render: Calculator },
    ],
  },
  { id: 'exploration', label: 'Розвідка', tab: 'Розвідка', pages: [{ page: 'exploration', label: 'Розвідка', render: Exploration }] },
  {
    id: 'mining', label: 'Видобуток', tab: 'Видобуток', pages: [
      { page: 'ore', label: 'Руда', render: Ore },
      { page: 'gas', label: 'Газ', render: Gas },
    ],
  },
  {
    id: 'industry', label: 'Промисловість', tab: 'Індустрія', pages: [
      { page: 'manufacturing', label: 'Виробництво', render: ind('Manufacturing', 'Manufacturing') },
      { page: 'industry-scan', label: 'Можливості виробництва', short: 'Можливості', render: ind('IndustryScanner', 'Scanner') },
      { page: 'reactions', label: 'Реакції', render: ind('Reactions', 'Reactions') },
      { page: 'invention', label: 'Винахід і дослідження', short: 'Винахід', render: ind('Invention', 'Invention') },
      { page: 'refining', label: 'Переробка', render: ind('Refining', 'Refining') },
      { page: 'planetary', label: 'Планетарна індустрія', short: 'PI', render: ind('Planetary', 'Planetary') },
      { page: 'logistics', label: 'Логістика', render: ind('Logistics', 'Logistics') },
    ],
  },
  { id: 'neural', label: 'Neural Link', pages: [{ page: 'neural', label: 'Neural Link', render: Neural }] },
  { id: 'operations', label: 'Журнал операцій', pages: [{ page: 'operations', label: 'Журнал операцій', render: Operations }] },
  { id: 'settings', label: 'Налаштування', pages: [{ page: 'settings', label: 'Налаштування', render: Settings }] },
  { id: 'news', label: 'Що нового', pages: [{ page: 'news', label: 'Що нового', render: News }] },
];

// The chart library is needed on this page only.
const Item = lazy(() => import('./pages/Item').then((m) => ({ default: m.Item })));

export const PAGES = new Map<string, PageDef>(MODULES.flatMap((m) => m.pages.map((p) => [p.page, p] as const)));
export const moduleOf = (page: string): ModuleDef => MODULES.find((m) => m.pages.some((p) => p.page === page)) ?? MODULES.find((m) => m.id === 'market')!;
export const renderPage = (page: string, arg: string): ReactNode => {
  const Page = page === 'item' ? Item : PAGES.get(page)!.render;
  return <Page arg={arg} />;
};
