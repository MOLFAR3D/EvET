import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { buildAssetTree, totalOf, typeTotals, type AssetNode } from '../../core/assets';
import type { Account, CharacterData, CloneState } from '../../core/capsuleer';
import { sumIsk } from '../../core/finance';
import { fmtAge, fmtDateTime, fmtPct, fmtPrice, fmtQty, plural } from '../../core/format';
import { emptyOperation } from '../../core/operations';
import { omegaProgress, plexInAssets, PLEX_REGION_ID, PLEX_TYPE_ID } from '../../core/omega';
import { competitionFor, FLAG_LABELS, summarizePortfolio, viewOrder, type Competition } from '../../core/portfolio';
import { METHOD_LABELS, realizedBetween, reconcile, tradingDays } from '../../core/reconcile';
import { groupsOf, isClientId, SCOPE_GROUPS } from '../../core/sso';
import { balanceSeries, PERIOD_LABELS, periodRange, summarizeWallet, type PeriodId } from '../../core/wallet';
import { regionOrders } from '../../data/character';
import type { EsiOrder } from '../../core/types';
import { budgetStore, clock, esi, loadPrices, marketStore, operationStore, sde, settingsStore, toast } from '../../state/app';
import {
  accountsStore, activeStore, authProblem, autoSyncStore, builtInClientId, characterStore, clientId, costMethodStore, login, logout, omegaStore, redirectUri, setCloneState, ssoPrefs, syncCharacter, syncState,
} from '../../state/capsuleer';
import { useStore } from '../../state/store';
import { RegisterExport } from '../AiExport';
import { OmegaUntilField } from '../OmegaUntil';
import { cloneSettings } from '../../state/pilot';
import { assetsReport, omegaReport, portfolioReport, tradingReport, walletReport } from '../reports/capsuleer';
import { Badge, Confirm, Empty, Isk, ItemLink, NumberInput, Panel, Segmented, Select, Stat, cx } from '../components';

const portrait = (id: number, size = 64) => `https://images.evetech.net/characters/${id}/portrait?size=${size}`;
const DAY = 86_400_000;

function useActive(): { acc: Account | null; data: CharacterData | null } {
  const accounts = useStore(accountsStore);
  const active = useStore(activeStore);
  const all = useStore(characterStore);
  const acc = accounts.find((a) => a.characterId === active) ?? null;
  return { acc, data: acc ? (all[acc.characterId] ?? { characterId: acc.characterId }) : null };
}

/** Where a value came from and how old it is. Synchronized data always carries this. */
function Source({ at, what = 'ESI' }: { at: number | undefined; what?: string }) {
  const now = useStore(clock);
  if (!at) return <small className="dim">{what}: ще не синхронізовано</small>;
  return <small className={cx('dim', now - at > 6 * 3600_000 && 'warn')} title={fmtDateTime(at)}>{what}, отримано {fmtAge(now - at)}</small>;
}

function NeedCharacter({ group }: { group?: string }) {
  const { acc } = useActive();
  if (!acc) return <Empty>Підключіть персонажа на сторінці <a href="#/pilot">Пілот</a>. Без входу через EVE SSO ці дані недоступні.</Empty>;
  const g = SCOPE_GROUPS.find((x) => x.id === group);
  return <Empty>Персонаж {acc.name} не надав дозвіл «{g?.label ?? group}». Додайте його на сторінці <a href="#/pilot">Пілот</a>: увійдіть ще раз з цією групою.</Empty>;
}

function SyncBar({ acc }: { acc: Account }) {
  const st = useStore(syncState)[acc.characterId];
  const auto = useStore(autoSyncStore);
  const now = useStore(clock);
  return (
    <div className="quick">
      <button type="button" className="btn primary" disabled={st?.running} onClick={() => void syncCharacter(acc.characterId)}>
        {st?.running ? `Синхронізуємо: ${st.section}` : 'Синхронізувати з ESI'}
      </button>
      <label className="check" title="Раз на хвилину перевіряє, які дані застаріли, і просить у ESI лише їх: місце й корабель щохвилини, навички й баланс раз на 2 хв, ордери раз на 20 хв, журнал і майно раз на годину. Лише поки сторінка відкрита й є мережа.">
        <input type="checkbox" checked={auto} onChange={(e) => autoSyncStore.set(e.target.checked)} /> Автоматично
      </label>
      {st?.at && <span className="dim">востаннє {fmtAge(now - st.at)}</span>}
      {!!st?.errors.length && <p className="notice warn" role="status">{st.errors.join('; ')}</p>}
    </div>
  );
}

const place = (d: CharacterData | null, id: number | null | undefined) => (id ? (d?.places?.[id] ?? `Місце ${id}`) : '—');

// ---------- pilot: login, characters, profile

export function Pilot() {
  const accounts = useStore(accountsStore);
  const { acc, data } = useActive();
  const problem = useStore(authProblem);
  return (
    <>
      <h1>Пілот</h1>
      {problem && <p className="notice danger" role="alert">{problem} <button type="button" className="btn small" onClick={() => authProblem.set(null)}>Закрити</button></p>}
      <div className="split">
        <LoginPanel />
        <Panel title="Персонажі">
          {accounts.length ? (
            <ul className="chars">
              {accounts.map((a) => <CharRow key={a.characterId} a={a} active={a.characterId === acc?.characterId} />)}
            </ul>
          ) : <Empty>Персонажів ще немає.</Empty>}
        </Panel>
      </div>
      {acc && data && <Profile acc={acc} d={data} />}
    </>
  );
}

function LoginPanel() {
  const prefs = useStore(ssoPrefs);
  const [own, setOwn] = useState(prefs.clientId);
  const id = clientId();
  const toggle = (g: string) => ssoPrefs.set((p) => ({ ...p, groups: p.groups.includes(g) ? p.groups.filter((x) => x !== g) : [...p.groups, g] }));
  return (
    <Panel title="Вхід через EVE Online">
      <p className="dim">Вхід іде на сайті CCP. NEXORA не бачить пароля, не має секрету застосунку і лише читає дані. Виберіть, що дозволити:</p>
      <ul className="checks">
        {SCOPE_GROUPS.map((g) => (
          <li key={g.id}>
            <label><input type="checkbox" checked={prefs.groups.includes(g.id)} onChange={() => toggle(g.id)} /> <b>{g.label}</b></label>
            <small className="dim">{g.what}.{g.note ? ` ${g.note}.` : ''}</small>
          </li>
        ))}
      </ul>
      <button type="button" className="btn primary" disabled={!id || !prefs.groups.length} onClick={() => login(prefs.groups).catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), 'error'))}>
        Увійти через EVE Online
      </button>
      {!id && <p className="notice warn">Застосунок ще не зареєстрований у CCP, тому вхід вимкнено. Інструкція нижче.</p>}
      <details>
        <summary>Власний застосунок EVE {builtInClientId() ? '(необов\'язково)' : ''}</summary>
        <ol className="dim">
          <li>Відкрийте developers.eveonline.com, увійдіть і створіть застосунок типу «Authentication & API Access».</li>
          <li>Callback URL: <code>{redirectUri()}</code></li>
          <li>Дозволи: позначте ті, що в списку вище. Жодних інших не потрібно.</li>
          <li>Скопіюйте сюди Client ID. Секрет (Secret Key) не потрібен і нікуди не вводиться.</li>
        </ol>
        <div className="row">
          <input aria-label="Client ID" value={own} onChange={(e) => setOwn(e.target.value)} placeholder="32 символи" />
          <button type="button" className="btn" disabled={!!own && !isClientId(own)} onClick={() => { ssoPrefs.set((p) => ({ ...p, clientId: own.trim() })); toast(own ? 'Client ID збережено' : 'Використовується вбудований Client ID'); }}>Зберегти</button>
        </div>
      </details>
    </Panel>
  );
}

const CLONE: [CloneState, string][] = [['unknown', 'Не вказано'], ['alpha', 'Alpha'], ['omega', 'Omega']];

function CharRow({ a, active }: { a: Account; active: boolean }) {
  const [leave, setLeave] = useState(false);
  const groups = groupsOf(a.scopes);
  return (
    <li className={cx(active && 'active')}>
      <img src={portrait(a.characterId)} alt="" width={48} height={48} />
      <div className="grow">
        <b>{a.name}</b>{active && <Badge tone="info">активний</Badge>}
        <small className="dim">Дозволи: {groups.length ? groups.map((g) => SCOPE_GROUPS.find((x) => x.id === g)!.label).join(', ') : 'жодної повної групи'}</small>
        <Select label="Клон (вручну: ESI цього не повідомляє)" value={a.cloneState} options={CLONE} onChange={(v) => setCloneState(a.characterId, v)} />
      </div>
      <div className="col">
        {!active && <button type="button" className="btn small" onClick={() => activeStore.set(a.characterId)}>Вибрати</button>}
        <button type="button" className="btn small danger" onClick={() => setLeave(true)}>Вийти</button>
      </div>
      {leave && (
        <Confirm title={`Вийти з ${a.name}?`} confirm="Вийти й стерти" danger onClose={() => setLeave(false)} onConfirm={() => void logout(a.characterId).then((ok) => toast(ok ? 'Доступ відкликано, дані стерто' : 'Дані стерто. Відкликати на сервері CCP не вдалося, зробіть це на сайті CCP', ok ? 'ok' : 'error'))}>
          <p>NEXORA відкличе доступ на сервері EVE SSO і зітре токени та всі синхронізовані дані цього персонажа з браузера. Записи журналу залишаться.</p>
        </Confirm>
      )}
    </li>
  );
}

function Profile({ acc, d }: { acc: Account; d: CharacterData }) {
  const now = useStore(clock);
  const queue = d.queue?.value ?? [];
  const lastFinish = queue.reduce<number | null>((m, q) => (q.finish && (!m || q.finish > m) ? q.finish : m), null);
  const skills = d.skills?.value;
  const topStandings = [...(d.standings?.value ?? [])].sort((a, b) => Math.abs(b.standing) - Math.abs(a.standing)).slice(0, 10);
  return (
    <>
      <SyncBar acc={acc} />
      <div className="split">
        <Panel title="Профіль" side={<Source at={d.info?.fetchedAt} />}>
          <div className="pilot-head">
            <img src={portrait(acc.characterId, 128)} alt="" width={96} height={96} />
            <dl className="stats">
              <Stat label="Персонаж">{acc.name}</Stat>
              <Stat label="Корпорація">{d.corporation ? `${d.corporation.value.name} [${d.corporation.value.ticker}]` : '—'}</Stat>
              <Stat label="Альянс">{d.alliance ? `${d.alliance.value.name} [${d.alliance.value.ticker}]` : d.info ? 'немає' : '—'}</Stat>
              <Stat label="Клон" note="вказано вручну">{CLONE.find(([k]) => k === acc.cloneState)![1]}</Stat>
              <Stat label="Статус безпеки">{d.info?.value.securityStatus != null ? d.info.value.securityStatus.toFixed(2) : '—'}</Stat>
            </dl>
          </div>
        </Panel>
        <Panel title="Місце й корабель" side={<Source at={d.location?.fetchedAt} />}>
          {d.location ? (
            <dl className="stats places">
              <Stat label="Система">{place(d, d.location.value.systemId)}</Stat>
              <Stat label="Станція">{d.location.value.stationId || d.location.value.structureId ? place(d, d.location.value.stationId ?? d.location.value.structureId) : 'у космосі'}</Stat>
              <Stat label="Корабель">{d.ship ? `${sde().name(d.ship.value.typeId)} «${d.ship.value.name}»` : '—'}</Stat>
              <Stat label="У грі">{d.online ? (d.online.value ? 'так' : 'ні') : '—'}</Stat>
            </dl>
          ) : <NeedCharacter group="location" />}
          <p className="dim">Місце персонажа приватне: NEXORA показує його лише тут і нікуди не передає.</p>
        </Panel>
      </div>
      <Panel title="Навички" side={<Source at={d.skills?.fetchedAt} />}>
        {skills ? (
          <>
            <dl className="stats">
              <Stat label="Очки навичок">{fmtQty(skills.totalSp)}</Stat>
              <Stat label="Нерозподілені">{fmtQty(skills.unallocatedSp)}</Stat>
              <Stat label="Вивчено навичок">{skills.skills.length}</Stat>
              <Stat label="Черга завершиться" note={lastFinish ? fmtDateTime(lastFinish) : undefined}>{lastFinish ? (lastFinish > now ? `через ${Math.ceil((lastFinish - now) / DAY)} дн.` : 'завершена') : queue.length ? 'на паузі' : 'порожня'}</Stat>
            </dl>
            {queue.length > 0 && (
              <div className="table-scroll short">
                <table className="grid"><thead><tr><th>#</th><th>Навичка</th><th>Рівень</th><th>Завершення</th></tr></thead>
                  <tbody>{queue.slice(0, 50).map((q) => <tr key={`${q.skillId}-${q.level}`}><td className="num">{q.position + 1}</td><td>{sde().name(q.skillId)}</td><td className="num">{q.level}</td><td>{q.finish ? fmtDateTime(q.finish) : 'на паузі'}</td></tr>)}</tbody>
                </table>
              </div>
            )}
            <details><summary>Усі вивчені навички</summary>
              <div className="table-scroll short"><table className="grid"><thead><tr><th>Навичка</th><th>Рівень</th><th>Активний</th><th>Очки</th></tr></thead>
                <tbody>{[...skills.skills].sort((a, b) => sde().name(a.skillId).localeCompare(sde().name(b.skillId))).map((s) => <tr key={s.skillId}><td>{sde().name(s.skillId)}</td><td className="num">{s.level}</td><td className={cx('num', s.active < s.level && 'warn')}>{s.active}</td><td className="num">{fmtQty(s.sp)}</td></tr>)}</tbody>
              </table></div>
              <p className="dim">«Активний» нижче за вивчений означає, що навичка обмежена станом Alpha.</p>
            </details>
          </>
        ) : <NeedCharacter group="skills" />}
      </Panel>
      {topStandings.length > 0 && (
        <Panel title="Репутація" side={<Source at={d.standings?.fetchedAt} />}>
          <div className="table-scroll"><table className="grid"><tbody>{topStandings.map((s) => <tr key={s.fromId}><td>{place(d, s.fromId)}</td><td className="dim">{s.fromType === 'faction' ? 'фракція' : s.fromType === 'agent' ? 'агент' : 'корпорація NPC'}</td><td className={cx('num', s.standing > 0 ? 'pos' : s.standing < 0 ? 'neg' : '')}>{s.standing.toFixed(2)}</td></tr>)}</tbody></table></div>
        </Panel>
      )}
      {d.clones && <Panel title="Клони" side={<Source at={d.clones.fetchedAt} />}><dl className="stats"><Stat label="Домашня станція">{place(d, d.clones.value.homeLocationId)}</Stat><Stat label="Стрибкових клонів">{d.clones.value.jumpClones}</Stat></dl></Panel>}
    </>
  );
}

// ---------- wallet

export function Wallet() {
  const { acc, data } = useActive();
  const now = useStore(clock);
  const method = useStore(costMethodStore);
  const [period, setPeriod] = useState<PeriodId>('7d');
  const [custom, setCustom] = useState({ from: new Date(now - 7 * DAY).toISOString().slice(0, 10), to: new Date(now).toISOString().slice(0, 10) });
  const journal = data?.journal?.value;
  const range = period === 'custom' ? { from: Date.parse(`${custom.from}T00:00:00Z`) || 0, to: (Date.parse(`${custom.to}T00:00:00Z`) || now) + DAY } : periodRange(period, now);
  const summary = useMemo(() => {
    if (!journal) return null;
    const oldest = journal.length ? Math.min(...journal.map((e) => e.date)) : null;
    return summarizeWallet(journal, range.from, range.to, oldest);
  }, [journal, range.from, range.to]);
  const rec = useMemo(() => (data?.transactions && journal ? reconcile(data.transactions.value, journal, method) : null), [data?.transactions, journal, method]);
  if (!acc || !data) return <><h1>Гаманець</h1><NeedCharacter /></>;
  if (!data.journal && !data.balance) return <><h1>Гаманець</h1><SyncBar acc={acc} />{acc.scopes.includes('esi-wallet.read_character_wallet.v1') ? <Empty>Дані гаманця ще не синхронізовано.</Empty> : <NeedCharacter group="wallet" />}</>;
  const realized = rec ? realizedBetween(rec, range.from, range.to) : null;
  const series = journal ? balanceSeries(journal) : [];
  return (
    <>
      <h1>Гаманець: {acc.name}</h1>
      <RegisterExport spec={summary && journal ? { file: 'wallet', build: () => walletReport(data, PERIOD_LABELS[period], range, summary, realized, method, journal) } : null} />
      <SyncBar acc={acc} />
      <Panel title="Період" side={<Source at={data.journal?.fetchedAt} />}>
        <Segmented label="Період" value={period} options={Object.entries(PERIOD_LABELS) as [PeriodId, string][]} onChange={setPeriod} />
        {period === 'custom' && (
          <div className="row">
            <label>Від <input type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} /></label>
            <label>До (включно) <input type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} /></label>
          </div>
        )}
        {summary?.partial && <p className="notice warn">Отриманий журнал гаманця починається пізніше за початок періоду: ESI зберігає записи лише близько 30 днів, а раніше записів могло не бути взагалі. Зведення може бути неповним.</p>}
      </Panel>
      {summary && (
        <div className="split">
          <Panel title="Рух грошей">
            <dl className="stats">
              <Stat label="Баланс зараз" note={<Source at={data.balance?.fetchedAt} />}><Isk v={data.balance?.value ?? null} /></Stat>
              <Stat label="Зміна балансу за період" note="усі надходження мінус усі списання"><Isk v={summary.netCashFlow} signed /></Stat>
              <Stat label="Заробіток" note="нагороди, виплати, інше; без продажів"><Isk v={summary.operatingIn} /></Stat>
              <Stat label="Витрати" note="комісії, податки, інше; без купівель"><Isk v={summary.operatingOut} /></Stat>
            </dl>
            <p className="dim">Продаж повертає гроші, вкладені в товар раніше, тому він не є прибутком. Прибуток від торгівлі рахується окремо, праворуч.</p>
          </Panel>
          <Panel title="Реалізований прибуток торгівлі" side={<a className="link" href="#/trading">Деталі</a>}>
            <dl className="stats">
              <Stat label="Після податку, до брокерських" note={`${METHOD_LABELS[method].split(':')[0]}, угод ${realized?.sales ?? 0}`}><Isk v={realized?.realized ?? null} signed /></Stat>
              <Stat label="Брокерські за період"><Isk v={summary.lines.find((l) => l.kind === 'broker')?.out ?? 0} /></Stat>
              <Stat label="Продажі без відомої купівлі" note="прибуток для них не рахується" tone={realized?.unmatched ? 'neg' : undefined}>{realized?.unmatched ?? 0}</Stat>
            </dl>
          </Panel>
        </div>
      )}
      {summary && (
        <Panel title={`Статті за період: ${summary.entries} ${plural(summary.entries, 'запис', 'записи', 'записів')}`}>
          <div className="table-scroll"><table className="grid"><thead><tr><th>Стаття</th><th>Надійшло</th><th>Списано</th><th>Записів</th></tr></thead>
            <tbody>{summary.lines.map((l) => <tr key={l.kind}><td>{l.label}</td><td><Isk v={l.in || null} /></td><td><Isk v={l.out || null} /></td><td className="num">{l.count}</td></tr>)}</tbody>
          </table></div>
          {series.length > 1 && <p className="dim">Баланс у журналі: від <Isk v={series[0]!.balance} /> ({fmtDateTime(series[0]!.time)}) до <Isk v={series.at(-1)!.balance} /> ({fmtDateTime(series.at(-1)!.time)}).</p>}
        </Panel>
      )}
      {journal && (
        <Panel title="Останні записи журналу">
          <div className="table-scroll tall"><table className="grid"><thead><tr><th>Час</th><th>Тип</th><th>Сума</th><th>Баланс</th><th>Опис</th></tr></thead>
            <tbody>{[...journal].sort((a, b) => b.date - a.date).slice(0, 100).map((e) => <tr key={e.id}><td>{fmtDateTime(e.date)}</td><td>{e.refType}</td><td><Isk v={e.amount} signed /></td><td><Isk v={e.balance} /></td><td className="dim">{e.description}</td></tr>)}</tbody>
          </table></div>
        </Panel>
      )}
    </>
  );
}

// ---------- live orders

const MARKET_REFRESH_MS = 5 * 60_000;

export function Portfolio() {
  const { acc, data } = useActive();
  const autoSync = useStore(autoSyncStore);
  const now = useStore(clock);
  const s = useStore(settingsStore);
  const method = useStore(costMethodStore);
  const [market, setMarket] = useState<{ orders: Map<string, EsiOrder[]>; at: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const orders = useMemo(() => data?.orders?.value ?? [], [data?.orders]);
  const marketKeys = [...new Set(orders.map((o) => `${o.regionId}:${o.typeId}`))].slice(0, 60);
  const keyText = marketKeys.join();
  const compare = async (quiet = false) => {
    if (!marketKeys.length) return;
    setLoading(true);
    const out = new Map<string, EsiOrder[]>();
    let failed = 0;
    await Promise.all(marketKeys.map(async (k) => {
      const [r, t] = k.split(':').map(Number);
      try {
        out.set(k, (await regionOrders(esi, r!, t!)).orders);
      } catch {
        failed++;
      }
    }));
    // A failed refresh keeps the previous comparison for the types it could not load.
    setMarket((prev) => ({ orders: new Map([...(prev?.orders ?? []), ...out]), at: Date.now() }));
    setLoading(false);
    if (!quiet || failed) toast(failed ? `Ринок завантажено, помилок: ${failed}` : 'Ринок завантажено', failed ? 'error' : 'ok');
  };
  const compareRef = useRef(compare);
  compareRef.current = compare;
  // Public orders are cached by ESI for 5 minutes: compare when the page opens, when the orders change and
  // every 5 minutes while the page is seen and online.
  useEffect(() => {
    if (!keyText || !autoSync) return;
    const run = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) void compareRef.current(true);
    };
    run();
    const t = setInterval(run, MARKET_REFRESH_MS);
    return () => clearInterval(t);
  }, [keyText, autoSync]);
  const costs = useMemo(() => {
    const m = new Map<number, number>();
    if (data?.transactions && data.journal) for (const t of reconcile(data.transactions.value, data.journal.value, method).types) if (t.openQty > 0) m.set(t.typeId, t.openCost / t.openQty);
    return m;
  }, [data?.transactions, data?.journal, method]);
  if (!acc || !data) return <><h1>Мої ордери</h1><NeedCharacter /></>;
  if (!data.orders) return <><h1>Мої ордери</h1><SyncBar acc={acc} />{acc.scopes.includes('esi-markets.read_character_orders.v1') ? <Empty>Ордери ще не синхронізовано.</Empty> : <NeedCharacter group="market" />}</>;
  const mine = new Set(orders.map((o) => o.orderId));
  const views = orders.map((o) => {
    const list = market?.orders.get(`${o.regionId}:${o.typeId}`);
    const c: Competition | null = list ? competitionFor(o, list, mine) : null;
    return viewOrder(o, now, c, s.fees, costs.get(o.typeId) ?? null);
  });
  const sum = summarizePortfolio(views);
  const history = data.orderHistory?.value ?? [];
  return (
    <>
      <h1>Мої ордери: {acc.name}</h1>
      <RegisterExport spec={{ file: 'portfolio', build: () => portfolioReport(data, views, sum, market?.at ?? null, (id) => place(data, id)) }} />
      <SyncBar acc={acc} />
      <Panel title="Зведення" side={<Source at={data.orders.fetchedAt} />}>
        <dl className="stats">
          <Stat label="На купівлю">{sum.buyOrders}</Stat>
          <Stat label="На продаж">{sum.sellOrders}</Stat>
          <Stat label="Ескроу" note="гроші в ордерах на купівлю"><Isk v={sum.escrow} /></Stat>
          <Stat label="Товар у продажу" note="за цінами ордерів"><Isk v={sum.sellValue} /></Stat>
          <Stat label="Потребують уваги" tone={sum.attention ? 'neg' : undefined}>{sum.attention}</Stat>
        </dl>
        <div className="row">
          <button type="button" className="btn" disabled={loading || !orders.length} onClick={() => void compare()}>{loading ? 'Завантажуємо ринок' : 'Порівняти зараз'}</button>
          <span className="dim">{autoSync ? 'Ринок порівнюється сам щоп\'ять хвилин, поки сторінка відкрита. Ваші ордери ESI оновлює раз на 20 хвилин.' : 'Автооновлення вимкнено на сторінці «Пілот».'}</span>
          {market && <Source at={market.at} what="Ринок ESI" />}
        </div>
        <p className="dim">Це лише підказки. NEXORA ніколи не змінює й не скасовує ордери: рішення і дії в грі за вами. «Може бути попереду» означає ордер на купівлю в іншій станції з дальністю, що може охоплювати вашу: точна перевірка потребує карти стрибків.</p>
      </Panel>
      <Panel title={`Активні ордери: ${orders.length}`}>
        {orders.length ? (
          <div className="table-scroll tall"><table className="grid">
            <thead><tr><th>Предмет</th><th>Бік</th><th>Ціна</th><th>Виконано</th><th>Станція</th><th>Завершиться</th><th>Конкуренти</th><th>Стан</th></tr></thead>
            <tbody>{views.sort((a, b) => b.flags.length - a.flags.length).map((v) => (
              <tr key={v.order.orderId}>
                <td><ItemLink id={v.order.typeId} name={sde().name(v.order.typeId)} /></td>
                <td>{v.order.isBuy ? 'купівля' : 'продаж'}</td>
                <td className="num">{fmtPrice(v.order.price)}{v.netPerUnit !== null && <small className="dim"> чисті {fmtPrice(v.netPerUnit)}</small>}</td>
                <td className="num">{fmtQty(v.filled)} / {fmtQty(v.order.volumeTotal)}</td>
                <td>{place(data, v.order.locationId)}</td>
                <td>{fmtDateTime(v.expiresAt)}</td>
                <td>{v.competition ? <>{v.competition.best !== null ? `найкраща ${fmtPrice(v.competition.best)}` : 'немає'}{v.competition.aheadVolume > 0 && <small className="dim"> попереду {fmtQty(v.competition.aheadVolume)} шт.</small>}{v.competition.maybeAhead > 0 && <small className="dim"> може бути попереду: {v.competition.maybeAhead}</small>}</> : <span className="dim">не перевірено</span>}</td>
                <td>{v.flags.map((f) => <Badge key={f} tone={f === 'top' ? 'ok' : f === 'partial' ? 'info' : 'warn'}>{FLAG_LABELS[f]}</Badge>)}{v.costPerUnit !== null && <small className="dim"> собівартість {fmtPrice(v.costPerUnit)}</small>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <Empty>Активних ордерів немає.</Empty>}
      </Panel>
      {history.length > 0 && (
        <Panel title={`Завершені ордери: ${history.length}`}>
          <div className="table-scroll short"><table className="grid"><thead><tr><th>Предмет</th><th>Бік</th><th>Ціна</th><th>Виконано</th><th>Стан</th><th>Виставлено</th></tr></thead>
            <tbody>{[...history].sort((a, b) => b.issued - a.issued).slice(0, 200).map((o) => <tr key={o.orderId}><td>{sde().name(o.typeId)}</td><td>{o.isBuy ? 'купівля' : 'продаж'}</td><td className="num">{fmtPrice(o.price)}</td><td className="num">{fmtQty(o.volumeTotal - o.volumeRemain)} / {fmtQty(o.volumeTotal)}</td><td>{o.state === 'expired' ? 'завершився' : 'скасовано'}</td><td>{fmtDateTime(o.issued)}</td></tr>)}</tbody>
          </table></div>
        </Panel>
      )}
    </>
  );
}

// ---------- trading performance

export function Trading() {
  const { acc, data } = useActive();
  const method = useStore(costMethodStore);
  const ops = useStore(operationStore);
  const rec = useMemo(() => (data?.transactions && data.journal ? reconcile(data.transactions.value, data.journal.value, method) : null), [data?.transactions, data?.journal, method]);
  const days = useMemo(() => (rec && data?.journal ? tradingDays(rec, data.journal.value) : []), [rec, data?.journal]);
  if (!acc || !data) return <><h1>Результати торгівлі</h1><NeedCharacter /></>;
  if (!rec) return <><h1>Результати торгівлі</h1><SyncBar acc={acc} /><NeedCharacter group="wallet" /></>;
  const keys = new Set(ops.map((o) => o.syncKey));
  const fresh = days.filter((d) => !keys.has(`esi:${acc.characterId}:${d.day}`));
  const addDays = () => {
    operationStore.set((list) => [...list, ...fresh.map((d) => ({
      ...emptyOperation('trading', d.start), end: d.start + DAY - 1, grossRevenue: d.gross, expenses: d.cost, marketFees: sumIsk([d.salesTax, d.brokerFees]),
      location: '', notes: `З гаманця ${acc.name}: продажів ${d.sales}${d.unmatched ? `, без відомої купівлі ${d.unmatched} (не враховано)` : ''}. ${METHOD_LABELS[method].split(':')[0]}.`, syncKey: `esi:${acc.characterId}:${d.day}`,
    }))]);
    toast(`Додано днів у журнал операцій: ${fresh.length}`);
  };
  return (
    <>
      <h1>Результати торгівлі: {acc.name}</h1>
      <RegisterExport spec={{ file: 'trading', build: () => tradingReport(data, rec, days) }} />
      <SyncBar acc={acc} />
      <Panel title="Метод собівартості" side={<Source at={data.transactions?.fetchedAt} />}>
        <Segmented label="Метод" value={method} options={[['fifo', 'FIFO'], ['wac', 'Середня ціна']]} onChange={(m) => costMethodStore.set(m)} />
        <p className="dim">{METHOD_LABELS[method]}. Продаж зіставляється лише з купівлями з історії ESI (близько 30 днів). Якщо купівлі немає, прибуток для цих одиниць не рахується. Податок з продажу береться з журналу гаманця. Брокерські комісії не прив'язані в ESI до предмета, тому вони віднімаються по днях, а не по предметах.</p>
        <dl className="stats">
          <Stat label="Реалізований прибуток" note="після податку, до брокерських"><Isk v={rec.realized} signed /></Stat>
          <Stat label="Продажів без відомої купівлі" tone={rec.unmatchedSales ? 'neg' : undefined}>{rec.unmatchedSales}</Stat>
          <Stat label="Продажів без запису податку">{rec.salesWithoutTax}</Stat>
          <Stat label="Угод корпорації (пропущено)">{rec.skippedCorporate}</Stat>
        </dl>
      </Panel>
      <Panel title="За днями" side={<button type="button" className="btn small" disabled={!fresh.length} onClick={addDays}>{fresh.length ? `Записати в журнал операцій: ${fresh.length}` : 'Усе вже в журналі'}</button>}>
        {days.length ? (
          <div className="table-scroll"><table className="grid"><thead><tr><th>День (UTC)</th><th>Виручка</th><th>Собівартість</th><th>Податок</th><th>Брокерські</th><th>Чистий результат</th></tr></thead>
            <tbody>{days.map((d) => <tr key={d.day}><td>{d.day}{d.unmatched > 0 && <Badge tone="warn">неповно</Badge>}</td><td><Isk v={d.gross} /></td><td><Isk v={d.cost} /></td><td><Isk v={d.salesTax} /></td><td><Isk v={d.brokerFees} /></td><td><Isk v={d.net} signed /></td></tr>)}</tbody>
          </table></div>
        ) : <Empty>Зіставлених продажів немає.</Empty>}
      </Panel>
      <Panel title="За предметами">
        <div className="table-scroll tall"><table className="grid">
          <thead><tr><th>Предмет</th><th>Куплено</th><th>Продано</th><th>Без купівлі</th><th>Реалізовано</th><th>Залишок і його собівартість</th></tr></thead>
          <tbody>{rec.types.map((t) => <tr key={t.typeId}><td><ItemLink id={t.typeId} name={sde().name(t.typeId)} /></td><td className="num">{fmtQty(t.boughtQty)}</td><td className="num">{fmtQty(t.soldQty)}</td><td className={cx('num', t.unmatchedQty > 0 && 'warn')}>{fmtQty(t.unmatchedQty)}</td><td><Isk v={t.matchedQty ? t.realized : null} signed /></td><td>{t.openQty ? <>{fmtQty(t.openQty)} шт., <Isk v={t.openCost} /></> : '—'}</td></tr>)}</tbody>
        </table></div>
      </Panel>
    </>
  );
}

// ---------- assets

export function Assets() {
  const { acc, data } = useActive();
  const s = useStore(settingsStore);
  const prices = useStore(marketStore);
  const [open, setOpen] = useState<number | null>(null);
  const assets = useMemo(() => data?.assets?.value ?? [], [data?.assets]);
  const places = useMemo(() => buildAssetTree(assets, (id) => {
    const b = prices.get(id)?.book.book;
    return b ? { bid: b.buys[0]?.[0] ?? null, ask: b.sells[0]?.[0] ?? null } : null;
  }, s.fees), [assets, prices, s.fees]);
  if (!acc || !data) return <><h1>Майно</h1><NeedCharacter /></>;
  if (!data.assets) return <><h1>Майно</h1><SyncBar acc={acc} />{acc.scopes.includes('esi-assets.read_assets.v1') ? <Empty>Майно ще не синхронізовано.</Empty> : <NeedCharacter group="assets" />}</>;
  const total = totalOf(places);
  const ids = [...typeTotals(assets).keys()];
  const priced = ids.filter((id) => prices.has(id)).length;
  const hub = sde().hub(s.stationId);
  return (
    <>
      <h1>Майно: {acc.name}</h1>
      <RegisterExport spec={{ file: 'assets', build: () => assetsReport(data, places, total, typeTotals(assets), hub.name, (id) => place(data, id), priced) }} />
      <SyncBar acc={acc} />
      <Panel title="Оцінка" side={<Source at={data.assets.fetchedAt} />}>
        <dl className="stats">
          <Stat label="Продати зараз" note={`ордерам на купівлю в ${hub.short}, після податку`}><Isk v={total.immediate} /></Stat>
          <Stat label="Виставити на продаж" note="за найкращою ціною продажу, після податку й брокерських; не гарантія"><Isk v={total.passive} /></Stat>
          <Stat label="Без ціни" note="копії креслень, рідкісні предмети, ціни не завантажено" tone={total.unpriced ? 'neg' : undefined}>{fmtQty(total.unpriced)} з {fmtQty(total.items)}</Stat>
          <Stat label="Ціни завантажено">{priced} з {ids.length} типів</Stat>
        </dl>
        <button type="button" className="btn" onClick={() => void loadPrices(ids.slice(0, 400), 'assets', [])}>Оновити ціни {hub.short}{ids.length > 400 ? ' (перші 400 типів)' : ''}</button>
        <p className="dim">Оцінка за ринком однієї станції. Великі обсяги ринок може не поглинути за такими цінами. Місця зберігання бачите лише ви.</p>
      </Panel>
      <Panel title={`Місця: ${places.length}`}>
        <ul className="places">
          {places.map((p) => (
            <li key={p.locationId}>
              <button type="button" className="row-btn" aria-expanded={open === p.locationId} onClick={() => setOpen(open === p.locationId ? null : p.locationId)}>
                <span className="grow">{place(data, p.locationId)}</span><span className="dim">{fmtQty(p.items)} предм.</span> <Isk v={p.total.immediate} />
              </button>
              {open === p.locationId && <ul className="tree">{p.roots.map((n) => <AssetRow key={n.asset.itemId} n={n} names={data.assetNames?.value ?? {}} />)}</ul>}
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}

function AssetRow({ n, names }: { n: AssetNode; names: Record<string, string> }): ReactNode {
  const name = names[n.asset.itemId];
  return (
    <li>
      <span className="grow">{sde().name(n.asset.typeId)}{name && <span className="dim"> «{name}»</span>}{n.asset.isBpc && <Badge>копія</Badge>}</span>
      <span className="num">{fmtQty(n.asset.qty)}</span> <Isk v={n.total.immediate} />
      {n.children.length > 0 && <ul className="tree">{n.children.map((c) => <AssetRow key={c.asset.itemId} n={c} names={names} />)}</ul>}
    </li>
  );
}

// ---------- omega goal

export function Omega() {
  const { data } = useActive();
  const goal = useStore(omegaStore);
  const now = useStore(clock);
  const budget = useStore(budgetStore);
  const { omegaUntil } = useStore(cloneSettings);
  const [plex, setPlex] = useState<{ ask: number | null; bid: number | null; at: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const set = (p: Partial<typeof goal>) => omegaStore.set((g) => ({ ...g, ...p }));
  const series = useMemo(() => (data?.journal ? balanceSeries(data.journal.value) : []), [data?.journal]);
  const inAssets = plexInAssets(data?.assets?.value ?? null);
  const p = omegaProgress(goal, { plexPrice: plex?.ask ?? null, balance: data?.balance?.value ?? null, tradingBudget: budget.budget, plexInAssets: inAssets, omegaUntil }, series, now);
  const loadPlex = async () => {
    setLoading(true);
    try {
      const r = await regionOrders(esi, PLEX_REGION_ID, PLEX_TYPE_ID);
      const sells = r.orders.filter((o) => !o.is_buy_order).map((o) => o.price);
      const buys = r.orders.filter((o) => o.is_buy_order).map((o) => o.price);
      setPlex({ ask: sells.length ? Math.min(...sells) : null, bid: buys.length ? Math.max(...buys) : null, at: r.fetchedAt });
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    }
    setLoading(false);
  };
  return (
    <>
      <h1>Ціль Omega</h1>
      <RegisterExport spec={{ file: 'omega', build: () => omegaReport(goal, plex, p, data?.balance?.fetchedAt, { inAssets, assetsAt: data?.assets?.fetchedAt ?? null, budget: budget.budget, omegaUntil }) }} />
      <div className="split">
        <Panel title="Підписка">
          <OmegaUntilField id="omega-until-goal" />
          <NumberInput label="PLEX за пакет Omega" value={goal.plexNeeded ?? 0} whole onChange={(v) => set({ plexNeeded: v > 0 ? v : null })}
            hint="Ціну пакета в PLEX дивіться в магазині NES у грі: вона залежить від строку й акцій, тому NEXORA її не вгадує." />
          <NumberInput label="PLEX у сховищі (PLEX Vault)" value={goal.plexOwned} whole onChange={(v) => set({ plexOwned: v })}
            hint="Введено вручну, не перевірено: ESI сховища PLEX не показує." />
          <p className="dim">PLEX у майні персонажа (ESI): {inAssets === null ? 'майно не синхронізовано' : `${fmtQty(inAssets)} шт`}. Це предмети в ангарах, а не сховище.</p>
        </Panel>
        <Panel title="Гроші на Omega">
          <NumberInput label="Відкладено ISK" value={goal.saved} onChange={(v) => set({ saved: v })} suffix="ISK" hint="Сума, яку ви подумки відклали на Omega." />
          <label className="check"><input type="checkbox" checked={goal.savedInWallet} onChange={(e) => set({ savedInWallet: e.target.checked })} /> Ці ISK лежать у гаманці персонажа</label>
          <label className="check"><input type="checkbox" checked={goal.useWallet} onChange={(e) => set({ useWallet: e.target.checked })} /> Рахувати весь баланс гаманця</label>
          {goal.useWallet && <label className="check"><input type="checkbox" checked={goal.excludeTrading} onChange={(e) => set({ excludeTrading: e.target.checked })} /> Без торгового бюджету (<Isk v={budget.budget} /> ISK)</label>}
          <small className="dim">Відкладені гроші в гаманці вже входять у баланс, тому двічі не рахуються. Торговий бюджет теж частина гаманця, а не окремі гроші.</small>
        </Panel>
        <Panel title="Ціна PLEX" side={plex ? <Source at={plex.at} what="Глобальний ринок PLEX" /> : undefined}>
          <dl className="stats">
            <Stat label="Купити зараз" note="найдешевший ордер на продаж"><Isk v={plex?.ask ?? null} /></Stat>
            <Stat label="Найкращий ордер на купівлю"><Isk v={plex?.bid ?? null} /></Stat>
          </dl>
          <button type="button" className="btn" disabled={loading} onClick={() => void loadPlex()}>{loading ? 'Завантажуємо' : 'Оновити ціну PLEX'}</button>
          <p className="dim">PLEX продається на єдиному ринку для всього всесвіту, а не в регіонах.</p>
        </Panel>
      </div>
      <Panel title="Прогрес">
        {p.missing.map((m) => <p key={m} className="notice warn">{m}</p>)}
        {p.warnings.map((m) => <p key={m} className="notice">{m}</p>)}
        <dl className="stats">
          <Stat label="Пакет за ціною зараз" note="оцінка за ринком"><Isk v={p.renewalCost} /></Stat>
          <Stat label="Докупити PLEX" note={`є: сховище ${fmtQty(goal.plexOwned)} (вручну) + майно ${inAssets === null ? '?' : fmtQty(inAssets)} (ESI)`}>{p.plexToBuy === null ? '—' : fmtQty(p.plexToBuy)}</Stat>
          <Stat label="Потрібно ISK"><Isk v={p.targetIsk} /></Stat>
          <Stat label="Є на Omega" note="без подвійного рахунку"><Isk v={p.available} /></Stat>
          <Stat label="Залишилось"><Isk v={p.remaining} /></Stat>
          <Stat label="Прогрес">{p.share === null ? '—' : fmtPct(p.share * 100, 0)}</Stat>
          <Stat label="Темп за 30 днів" note="зміна балансу гаманця за день"><Isk v={p.dailyRate} signed /></Stat>
          <Stat label="Оцінка часу" note="якщо темп збережеться; це не обіцянка">{p.daysLeft === null ? 'невідомо' : p.daysLeft === 0 ? 'ціль досягнута' : `${Math.ceil(p.daysLeft)} дн.`}</Stat>
        </dl>
        {p.share !== null && <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.share * 100)} aria-label="Прогрес Omega"><i style={{ width: `${p.share * 100}%` }} /><span>{fmtPct(p.share * 100, 0)}</span></div>}
        {p.parts.length > 0 && <details><summary>З чого складається «Є на Omega»</summary><ul className="fit">{p.parts.map((x) => <li key={x.label}>{x.label}: <Isk v={x.value} signed /> ISK</li>)}</ul></details>}
      </Panel>
    </>
  );
}
