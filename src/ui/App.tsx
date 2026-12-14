import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { basketTotals } from '../core/basket';
import { APP_VERSION } from '../core/exports';
import { apiStatus, basketStore, currentHub, go, queueStore, route, sde, settingsStore, toasts } from '../state/app';
import { storageProblem, useStore } from '../state/store';
import { cx, Isk, ItemSearch } from './components';
import { NavIcon, type IconName } from './icons';
import { Basket } from './pages/Basket';
import { Builder } from './pages/Builder';
import { Calculator } from './pages/Calculator';
import { Discover } from './pages/Discover';
import { Journal } from './pages/Journal';
import { Orders } from './pages/Orders';
import { Overview } from './pages/Overview';
import { Scanner } from './pages/Scanner';
import { Settings } from './pages/Settings';
import { Watchlist } from './pages/Watchlist';

// The chart library is needed on this page only.
const Item = lazy(() => import('./pages/Item').then((m) => ({ default: m.Item })));

const NAV: [page: IconName, label: string, short: string][] = [
  ['overview', 'Огляд', 'Огляд'],
  ['scanner', 'Сканер ринку', 'Сканер'],
  ['discover', 'Пошук можливостей', 'Пошук'],
  ['builder', 'Конструктор ордерів', 'Конструктор'],
  ['basket', 'Торговий кошик', 'Кошик'],
  ['orders', 'Генератор ордерів', 'Ордери'],
  ['journal', 'Торговий журнал', 'Журнал'],
  ['watchlist', 'Список спостереження', 'Спостереження'],
  ['calculator', 'Калькулятор', 'Калькулятор'],
  ['settings', 'Налаштування', 'Налаштування'],
];
const MOBILE = ['overview', 'discover', 'basket', 'orders'];

const PAGES: Record<string, (p: { arg: string }) => ReactNode> = {
  overview: Overview, scanner: Scanner, discover: Discover, builder: Builder, basket: Basket, orders: Orders,
  journal: Journal, watchlist: Watchlist, calculator: Calculator, settings: Settings, item: Item,
};

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <section className="panel" role="alert">
        <h1>Сторінка не відкрилася</h1>
        <p>Збережені дані не постраждали. Текст помилки: {this.state.error.message}</p>
        <button type="button" className="btn primary" onClick={() => location.reload()}>Перезавантажити</button>
      </section>
    );
  }
}

function NavLink({ page, label, current, badge }: { page: IconName; label: string; current: string; badge?: number }) {
  return (
    <a href={`#/${page}`} aria-current={current === page ? 'page' : undefined}>
      <NavIcon name={page} /><span>{label}</span>{!!badge && <b className="num">{badge}</b>}
    </a>
  );
}

function TopBar() {
  const s = useStore(settingsStore);
  const basket = useStore(basketStore);
  const api = useStore(apiStatus);
  const t = basketTotals(basket, s);
  return (
    <header className="top">
      <a className="brand mobile-only" href="#/overview"><Mark />MOLFAR</a>
      <div className="top-search desktop-only"><ItemSearch placeholder="Відкрити аналіз предмета" onPick={(i) => go('item', i.id)} /></div>
      <span className="grow" />
      <span className="top-fact desktop-only">{currentHub().short}</span>
      <span className={cx('api', api.state)} title={api.text}><i />{api.state === 'online' ? 'ESI' : api.state === 'offline' ? 'ESI недоступний' : 'ESI…'}</span>
      <a className="top-basket" href="#/basket" aria-label={`Торговий кошик: ${basket.length}`}>
        <NavIcon name="basket" /><b className="num">{basket.length}</b>
        <span className={cx(t.remaining < 0 && 'neg')}><Isk v={t.requiredCapital} /> <span className="dim">/ <Isk v={s.budget} /></span></span>
      </a>
    </header>
  );
}

/** A diamond split by a spread: the gap is what the player earns. */
const Mark = () => <svg className="mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1 22 11H2Z" /><path d="M2 14h20L12 23Z" /></svg>;

export function App() {
  const r = useStore(route);
  const s = useStore(settingsStore);
  const basket = useStore(basketStore);
  const queue = useStore(queueStore);
  const problem = useStore(storageProblem);
  const messages = useStore(toasts);
  const [more, setMore] = useState(false);
  const page = r.page in PAGES ? r.page : 'overview';
  const Page = PAGES[page]!;
  const waiting = queue.filter((o) => o.status === 'planned').length;
  const badge = (p: string) => (p === 'basket' ? basket.length : p === 'orders' ? waiting : 0);

  useEffect(() => {
    setMore(false);
    const name = page === 'item' ? sde().types.get(Number(r.arg))?.name ?? 'Аналіз' : NAV.find((n) => n[0] === page)![1];
    document.title = `${name} | MOLFAR Market Terminal`;
  }, [page, r.arg]);
  useEffect(() => {
    document.documentElement.classList.toggle('still', s.reduceMotion);
  }, [s.reduceMotion]);

  return (
    <div className="app">
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>До вмісту</a>
      <nav className="side desktop-only" aria-label="Розділи">
        <a className="brand" href="#/overview"><Mark /><span>MOLFAR<small>Market Terminal</small></span></a>
        {NAV.map(([p, label]) => <NavLink key={p} page={p} label={label} current={page} badge={badge(p)} />)}
        <p className="side-foot">{s.profileName}<br />версія {APP_VERSION}</p>
      </nav>
      <TopBar />
      <main id="main" tabIndex={-1}>
        {problem && <p className="notice danger" role="alert">{problem}</p>}
        <Boundary key={`${page}/${r.arg}`}><Suspense fallback={<p className="empty">Завантажуємо сторінку.</p>}><Page arg={r.arg} /></Suspense></Boundary>
        <footer className="legal">
          <p>Програма лише допомагає рахувати. Вона не торгує, не керує клієнтом гри й не обіцяє прибутку: усі ордери виставляєте ви.</p>
          <p>Дані: EVE Swagger Interface і Static Data Export. EVE Online and the EVE logo are the registered trademarks of CCP hf. All rights are reserved worldwide. CCP hf. is in no way responsible for the content on or functioning of this application, nor can it be liable for any damage arising from its use.</p>
        </footer>
      </main>
      {more && (
        <div className="more" onClick={() => setMore(false)}>
          <nav aria-label="Інші розділи" onClick={(e) => e.stopPropagation()}>
            <ItemSearch placeholder="Відкрити аналіз предмета" onPick={(i) => go('item', i.id)} />
            {NAV.filter(([p]) => !MOBILE.includes(p)).map(([p, label]) => <NavLink key={p} page={p} label={label} current={page} />)}
          </nav>
        </div>
      )}
      <nav className="tabs mobile-only" aria-label="Розділи">
        {NAV.filter(([p]) => MOBILE.includes(p)).map(([p, , short]) => <NavLink key={p} page={p} label={short} current={page} badge={badge(p)} />)}
        <button type="button" aria-expanded={more} className={cx(!MOBILE.includes(page) && 'current')} onClick={() => setMore(!more)}><NavIcon name="more" /><span>Ще</span></button>
      </nav>
      <div className="toasts" role="status" aria-live="polite">{messages.map((m) => <p key={m.id} className={m.kind}>{m.text}</p>)}</div>
    </div>
  );
}
