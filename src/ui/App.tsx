import { Component, Fragment, Suspense, useEffect, useState, type ReactNode } from 'react';
import { basketTotals } from '../core/basket';
import { BRAND } from '../core/brand';
import { apiStatus, basketStore, currentHub, queueStore, route, sde, seenVersion, settingsStore, toasts, tradeSettingsStore } from '../state/app';
import { applyUpdate, install, pwa } from '../pwa/register';
import { storageProblem, useStore } from '../state/store';
import { cx, Isk, SubNav } from './components';
import { GlobalSearch } from './GlobalSearch';
import { PageExport } from './AiExport';
import { NavIcon, type IconName } from './icons';
import { moduleOf, MODULES, PAGES, renderPage } from './modules';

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

function ModuleLinks({ current, badge }: { current: string; badge: (page: string) => number }) {
  return MODULES.map((m) => (
    <Fragment key={m.id}>
      {m.pages.length > 1 && <p className="side-group">{m.label}</p>}
      {m.pages.map((p) => <NavLink key={p.page} page={p.page} label={p.label} current={current} badge={badge(p.page)} />)}
    </Fragment>
  ));
}

function TopBar() {
  const s = useStore(tradeSettingsStore);
  const basket = useStore(basketStore);
  const api = useStore(apiStatus);
  const t = basketTotals(basket, s);
  return (
    <header className="top">
      <a className="brand mobile-only" href="#/overview"><Mark />{BRAND.name}</a>
      <div className="top-search desktop-only"><GlobalSearch /></div>
      <span className="grow" />
      <PageExport />
      <InstallButton />
      <span className="top-fact desktop-only">{currentHub().short}</span>
      <span className={cx('api', api.state)} title={api.text}><i />{api.state === 'online' ? 'ESI' : api.state === 'offline' ? 'ESI недоступний' : 'ESI…'}</span>
      <a className="top-basket" href="#/basket" aria-label={`Торговий кошик: ${basket.length}`}>
        <NavIcon name="basket" /><b className="num">{basket.length}</b>
        <span className={cx(t.remaining < 0 && 'neg')}><Isk v={t.requiredCapital} /> <span className="dim">/ <Isk v={s.budget} /></span></span>
      </a>
    </header>
  );
}

function InstallButton() {
  const p = useStore(pwa);
  if (!p.canInstall || p.installed) return null;
  return <button type="button" className="btn small install" onClick={() => void install()}>Встановити</button>;
}

/** Network and version notices of the installed application. */
function AppNotices() {
  const p = useStore(pwa);
  const seen = useStore(seenVersion);
  return (
    <>
      {seen !== null && seen !== BRAND.version && (
        <p className="notice info" role="status">
          NEXORA оновлено до v{BRAND.version}.{' '}
          <a href="#/news" onClick={() => seenVersion.set(BRAND.version)}>Що нового</a>{' '}
          <button type="button" className="btn small" onClick={() => seenVersion.set(BRAND.version)}>Закрити</button>
        </p>
      )}
      {!p.online && (
        <p className="notice warn" role="status">
          Немає мережі. Довідники, калькулятори й ваші записи працюють, а ринкові ціни показано зі збереженого кешу: дивіться позначку віку біля кожної ціни, оцінки можуть не збігатися з ринком.
        </p>
      )}
      {p.updating && !p.updateReady && <p className="notice info update" role="status">Завантажуємо нову версію NEXORA…</p>}
      {p.updateReady && (
        <p className="notice info update" role="status">
          Завантажено нову версію NEXORA. Ваші дані залишаться на місці.{' '}
          <button type="button" className="btn small primary" onClick={applyUpdate}>Оновити зараз</button>
        </p>
      )}
    </>
  );
}

/** The letter N whose diagonal breaks around an unknown point. */
const Mark = () => <svg className="mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 21V3l5 6M19.500 3v18l-5-6" /><path d="m12 8.500 3.500 3.500-3.500 3.500L8.500 12z" /></svg>;

export function App() {
  const r = useStore(route);
  const s = useStore(settingsStore);
  const basket = useStore(basketStore);
  const queue = useStore(queueStore);
  const problem = useStore(storageProblem);
  const messages = useStore(toasts);
  const [more, setMore] = useState(false);
  const page = r.page === 'item' || PAGES.has(r.page) ? r.page : 'overview';
  const here = moduleOf(page);
  const waiting = queue.filter((o) => o.status === 'planned').length;
  const badge = (p: string) => (p === 'basket' ? basket.length : p === 'orders' ? waiting : 0);

  useEffect(() => {
    setMore(false);
    const name = page === 'item' ? sde().types.get(Number(r.arg))?.name ?? 'Аналіз' : PAGES.get(page)!.label;
    document.title = `${name} | ${BRAND.name}`;
  }, [page, r.arg]);
  useEffect(() => {
    document.documentElement.classList.toggle('still', s.reduceMotion);
  }, [s.reduceMotion]);

  return (
    <div className="app">
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>До вмісту</a>
      <nav className="side desktop-only" aria-label="Розділи">
        <a className="brand" href="#/overview"><Mark /><span>{BRAND.name}<small>{BRAND.subtitle}</small></span></a>
        <ModuleLinks current={page} badge={badge} />
        <p className="side-foot">{s.profileName}<br /><a href="#/news" title="Що нового">v{BRAND.version} {BRAND.codename}</a></p>
      </nav>
      <TopBar />
      <main id="main" tabIndex={-1}>
        {problem && <p className="notice danger" role="alert">{problem}</p>}
        <AppNotices />
        {here.pages.length > 1 && (
          <SubNav label={here.label} className="mobile-only" current={page} items={here.pages.map((p) => [p.page, p.short ?? p.label])} />
        )}
        <Boundary key={`${page}/${r.arg}`}><Suspense fallback={<p className="empty">Завантажуємо сторінку.</p>}>{renderPage(page, r.arg)}</Suspense></Boundary>
        <footer className="legal">
          <p>NEXORA лише показує дані й рахує. Вона не керує клієнтом гри, не торгує замість вас і не обіцяє прибутку: усі дії в грі виконуєте ви.</p>
          <p>Дані: EVE Swagger Interface і Static Data Export. EVE Online and the EVE logo are the registered trademarks of CCP hf. All rights are reserved worldwide. CCP hf. is in no way responsible for the content on or functioning of this application, nor can it be liable for any damage arising from its use.</p>
        </footer>
      </main>
      {more && (
        <div className="more" onClick={() => setMore(false)}>
          <nav aria-label="Інші розділи" onClick={(e) => e.stopPropagation()}>
            <GlobalSearch />
            <ModuleLinks current={page} badge={badge} />
          </nav>
        </div>
      )}
      <nav className="tabs mobile-only" aria-label="Розділи">
        {MODULES.filter((m) => m.tab).map((m) => <NavLink key={m.id} page={m.pages[0]!.page} label={m.tab!} current={here === m ? m.pages[0]!.page : ''} />)}
        <button type="button" aria-expanded={more} className={cx(!here.tab && 'current')} onClick={() => setMore(!more)}><NavIcon name="more" /><span>Ще</span></button>
      </nav>
      <div className="toasts" role="status" aria-live="polite">{messages.map((m) => <p key={m.id} className={m.kind}>{m.text}</p>)}</div>
    </div>
  );
}
