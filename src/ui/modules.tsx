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
const Budget = page(() => import('./pages/Settings'), 'Budget');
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
const MISSIONS = () => import('./pages/Missions');
const mis = (name: 'Missions' | 'MissionJournal' | 'MissionStats' | 'Agents' | 'LpStore' | 'MissionDataPage') =>
  lazy(() => MISSIONS().then((m) => ({ default: m[name] as (p: { arg: string }) => ReactNode })));
const Operations = lazy(() => import('./pages/Operations').then((m) => ({ default: m.Operations })));

export interface PageDef {
  page: IconName;
  label: string;
  /** Label in the page strip of a group, where space is scarce. */
  short?: string;
  render: (p: { arg: string }) => ReactNode;
}

/** A tab of a section: one page, or several shown as a second strip. */
export interface GroupDef {
  label: string;
  pages: PageDef[];
}

export interface ModuleDef {
  id: string;
  label: string;
  icon: IconName;
  /** Label of the phone tab. Sections without one live in the "More" menu. */
  tab?: string;
  groups: GroupDef[];
  /** All pages of the section, in order. */
  pages: PageDef[];
}

const one = (p: PageDef, label = p.label): GroupDef => ({ label, pages: [p] });
const section = (id: string, label: string, icon: IconName, groups: GroupDef[], tab?: string): ModuleDef => ({ id, label, icon, ...(tab ? { tab } : {}), groups, pages: groups.flatMap((g) => g.pages) });

/**
 * Eight sections (CLARITY). Page ids are part of saved links, exports and Neural Link hints, so they
 * never change: sections and tabs only group them.
 */
export const MODULES: ModuleDef[] = [
  section('command', 'Командний центр', 'overview', [one({ page: 'overview', label: 'Командний центр', render: Overview })], 'Центр'),
  section('capsuleer', 'Капсулер', 'pilot', [
    one({ page: 'pilot', label: 'Пілот', render: cap('Pilot') }),
    one({ page: 'clone', label: 'Навички й клон', render: Clone }, 'Навички й клон'),
    one({ page: 'fleet', label: 'Флот', render: Fleet }),
    one({ page: 'assets', label: 'Майно', render: cap('Assets') }),
    one({ page: 'omega', label: 'Ціль Omega', render: cap('Omega') }, 'Omega'),
  ], 'Капсулер'),
  section('economy', 'Економіка', 'trading', [
    one({ page: 'trading', label: 'Фінанси', render: Finance }, 'Огляд'),
    { label: 'Можливості', pages: [
      { page: 'discover', label: 'Пошук можливостей', short: 'Пошук у хабі', render: Discover },
      { page: 'scanner', label: 'Сканер ринку', short: 'Свій список', render: Scanner },
      { page: 'watchlist', label: 'Список спостереження', short: 'Спостереження', render: Watchlist },
    ] },
    { label: 'Угоди', pages: [
      { page: 'journal', label: 'Торговий журнал', short: 'Торгові угоди', render: Journal },
      { page: 'basket', label: 'Торговий кошик', short: 'Кошик', render: Basket },
      { page: 'builder', label: 'Конструктор ордерів', short: 'Ціни й кількості', render: Builder },
    ] },
    { label: 'Ордери', pages: [
      { page: 'portfolio', label: 'Мої ордери', short: 'Мої ордери в грі', render: cap('Portfolio') },
      { page: 'orders', label: 'Генератор ордерів', short: 'Черга виставлення', render: Orders },
    ] },
    one({ page: 'wallet', label: 'Гаманець', render: cap('Wallet') }),
    { label: 'Інструменти', pages: [
      { page: 'calculator', label: 'Калькулятор', short: 'Калькулятор угоди', render: Calculator },
      { page: 'budget', label: 'Торговий бюджет', short: 'Бюджет', render: Budget },
    ] },
  ], 'Економіка'),
  section('exploration', 'Розвідка', 'exploration', [one({ page: 'exploration', label: 'Розвідка', render: Exploration })], 'Розвідка'),
  section('missions', 'Місії', 'missions', [
    { label: 'Місії', pages: [
      { page: 'missions', label: 'Пошук і брифінг', short: 'Брифінг', render: mis('Missions') },
      { page: 'mission-journal', label: 'Журнал місій', short: 'Журнал', render: mis('MissionJournal') },
      { page: 'mission-stats', label: 'Моя статистика', short: 'Статистика', render: mis('MissionStats') },
    ] },
    one({ page: 'agents', label: 'Агенти', render: mis('Agents') }),
    one({ page: 'lp-store', label: 'Магазин LP', render: mis('LpStore') }),
    one({ page: 'mission-data', label: 'База й імпорт', render: mis('MissionDataPage') }),
  ]),
  section('industry', 'Промисловість', 'manufacturing', [
    { label: 'Видобуток', pages: [
      { page: 'ore', label: 'Руда', short: 'Руда й лід', render: Ore },
      { page: 'gas', label: 'Газ', render: Gas },
    ] },
    { label: 'Виробництво', pages: [
      { page: 'manufacturing', label: 'Виробництво', render: ind('Manufacturing', 'Manufacturing') },
      { page: 'industry-scan', label: 'Можливості виробництва', short: 'Можливості', render: ind('IndustryScanner', 'Scanner') },
      { page: 'invention', label: 'Винахід і дослідження', short: 'Винахід', render: ind('Invention', 'Invention') },
      { page: 'reactions', label: 'Реакції', render: ind('Reactions', 'Reactions') },
    ] },
    one({ page: 'refining', label: 'Переробка', render: ind('Refining', 'Refining') }),
    one({ page: 'planetary', label: 'Планетарна індустрія', render: ind('Planetary', 'Planetary') }, 'PI'),
    one({ page: 'logistics', label: 'Логістика', render: ind('Logistics', 'Logistics') }),
  ]),
  section('operations', 'Журнал операцій', 'operations', [one({ page: 'operations', label: 'Журнал операцій', render: Operations })]),
  section('neural', 'Neural Link', 'neural', [one({ page: 'neural', label: 'Neural Link', render: Neural })]),
  section('settings', 'Налаштування', 'settings', [
    one({ page: 'settings', label: 'Налаштування', render: Settings }),
    one({ page: 'news', label: 'Що нового', render: News }),
  ]),
];

// The chart library is needed on this page only.
const Item = lazy(() => import('./pages/Item').then((m) => ({ default: m.Item })));

export const PAGES = new Map<string, PageDef>(MODULES.flatMap((m) => m.pages.map((p) => [p.page, p] as const)));
export const moduleOf = (page: string): ModuleDef => MODULES.find((m) => m.pages.some((p) => p.page === page)) ?? MODULES.find((m) => m.id === 'economy')!;
/** The tab of a section that holds a page; item analysis belongs to «Можливості». */
export const groupOf = (m: ModuleDef, page: string): GroupDef => m.groups.find((g) => g.pages.some((p) => p.page === page)) ?? m.groups.find((g) => g.pages.some((p) => p.page === 'discover')) ?? m.groups[0]!;
export const renderPage = (page: string, arg: string): ReactNode => {
  const Page = page === 'item' ? Item : PAGES.get(page)!.render;
  return <Page arg={arg} />;
};
