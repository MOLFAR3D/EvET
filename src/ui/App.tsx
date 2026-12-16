import { Component, Suspense, useEffect, useState, type ReactNode } from 'react';
import { basketTotals } from '../core/basket';
import { BRAND } from '../core/brand';
import { apiStatus, basketStore, currentHub, queueStore, route, sde, seenVersion, settingsStore, toasts, tradeSettingsStore } from '../state/app';
import { applyUpdate, install, pwa } from '../pwa/register';
import { localStore, storageProblem, useStore } from '../state/store';
import { cx, Isk, SubNav } from './components';
import { GlobalSearch } from './GlobalSearch';
import { PageExport } from './AiExport';
import { NavIcon } from './icons';
import { groupOf, moduleOf, MODULES, PAGES, renderPage, type ModuleDef } from './modules';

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

/** Compact (icons only) or full sidebar, remembered on this device. */
const compactSide = localStore<boolean>('nexora.sidebar', (v) => v === true);
/** The page last opened in each section, so a section opens where the player left it. */
const lastPage = new Map<string, string>();
const entryOf = (m: ModuleDef) => lastPage.get(m.id) ?? m.pages[0]!.page;

function SectionLinks({ here, badge, compact }: { here: ModuleDef; badge: (m: ModuleDef) => number; compact?: boolean }) {
  return MODULES.map((m) => (
    <a key={m.id} href={`#/${entryOf(m)}`} aria-current={here === m ? 'page' : undefined} title={compact ? m.label : undefined}>
      <NavIcon name={m.icon} /><span>{m.label}</span>{!!badge(m) && <b className="num">{badge(m)}</b>}
    </a>
  ));
}

/** Tabs of the current section and, for a tab with several pages, their strip. A tab opens the page last seen in it. */
function Workspace({ here, page }: { here: ModuleDef; page: string }) {
  if (here.groups.length < 2 && here.pages.length < 2) return null;
  const g = groupOf(here, page);
  const tabPath = (x: (typeof here.groups)[number]) =>
    x === g ? page : x.pages.find((p) => p.page === lastPage.get(`${here.id}:${x.label}`))?.page ?? x.pages[0]!.page;
  return (
    <div className="workspace">
      {here.groups.length > 1 && <SubNav label={here.label} className="ws-tabs" current={page} items={here.groups.map((x) => [tabPath(x), x.label] as const)} />}
      {g.pages.length > 1 && <SubNav label={g.label} className="ws-pages" current={page} items={g.pages.map((p) => [p.page, p.short ?? p.label] as const)} />}
    </div>
  );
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
  // Ctrl+K or Cmd+K opens the search: the bar on a wide screen, the menu on a phone.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      const bar = document.querySelector<HTMLInputElement>('.top-search input');
      if (bar && bar.offsetParent !== null) bar.focus();
      else { setMore(true); requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.more input')?.focus()); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  const page = r.page === 'item' || PAGES.has(r.page) ? r.page : 'overview';
  const here = moduleOf(page);
  const compact = useStore(compactSide);
  const waiting = queue.filter((o) => o.status === 'planned').length;
  const badge = (m: ModuleDef) => (m.id === 'economy' ? basket.length + waiting : 0);
  if (page !== 'item') {
    lastPage.set(here.id, page);
    lastPage.set(`${here.id}:${groupOf(here, page).label}`, page);
  }

  useEffect(() => {
    setMore(false);
    const name = page === 'item' ? sde().types.get(Number(r.arg))?.name ?? 'Аналіз' : PAGES.get(page)!.label;
    document.title = `${name} | ${BRAND.name}`;
  }, [page, r.arg]);
  useEffect(() => {
    document.documentElement.classList.toggle('still', s.reduceMotion);
  }, [s.reduceMotion]);

  return (
    <div className={cx('app', compact && 'side-compact')}>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>До вмісту</a>
      <nav className={cx('side desktop-only', compact && 'compact')} aria-label="Розділи">
        <a className="brand" href="#/overview" title={compact ? BRAND.name : undefined}><Mark /><span>{BRAND.name}<small>{BRAND.subtitle}</small></span></a>
        <SectionLinks here={here} badge={badge} compact={compact} />
        <p className="side-foot"><span>{s.profileName}<br /><a href="#/news" title="Що нового">v{BRAND.version} {BRAND.codename}</a></span></p>
        <button type="button" className="side-toggle" aria-pressed={compact} title={compact ? 'Розгорнути панель' : 'Лише значки'} onClick={() => compactSide.set(!compact)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d={compact ? 'M8 5l5 5-5 5' : 'M12 5l-5 5 5 5'} /></svg><span>{compact ? 'Розгорнути' : 'Згорнути'}</span>
        </button>
      </nav>
      <TopBar />
      <main id="main" tabIndex={-1}>
        {problem && <p className="notice danger" role="alert">{problem}</p>}
        <AppNotices />
        <Workspace here={here} page={page} />
        <div className="page-in" key={`${page}/${r.arg}`}><Boundary><Suspense fallback={<p className="empty">Завантажуємо сторінку.</p>}>{renderPage(page, r.arg)}</Suspense></Boundary></div>
        <footer className="legal">
          <p>NEXORA лише показує дані й рахує. Вона не керує клієнтом гри, не торгує замість вас і не обіцяє прибутку: усі дії в грі виконуєте ви.</p>
          <p>Дані: EVE Swagger Interface і Static Data Export. EVE Online and the EVE logo are the registered trademarks of CCP hf. All rights are reserved worldwide. CCP hf. is in no way responsible for the content on or functioning of this application, nor can it be liable for any damage arising from its use.</p>
        </footer>
      </main>
      {more && (
        <div className="more" onClick={() => setMore(false)}>
          <nav aria-label="Інші розділи" onClick={(e) => e.stopPropagation()}>
            <GlobalSearch />
            <SectionLinks here={here} badge={badge} />
          </nav>
        </div>
      )}
      <nav className="tabs mobile-only" aria-label="Розділи">
        {MODULES.filter((m) => m.tab).map((m) => (
          <a key={m.id} href={`#/${entryOf(m)}`} aria-current={here === m ? 'page' : undefined}><NavIcon name={m.icon} /><span>{m.tab}</span></a>
        ))}
        <button type="button" aria-expanded={more} className={cx(!here.tab && 'current')} onClick={() => setMore(!more)}><NavIcon name="more" /><span>Ще</span></button>
      </nav>
      <div className="toasts" role="status" aria-live="polite">{messages.map((m) => <p key={m.id} className={m.kind}>{m.text}</p>)}</div>
    </div>
  );
}
