import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { buildAssetTree, totalOf, typeTotals, type AssetNode } from '../../core/assets';
import type { Account, CharacterData, CloneState } from '../../core/capsuleer';
import { fmtAge, fmtDateTime, fmtPct, fmtPrice, fmtQty, plural } from '../../core/format';
import { omegaProgress, plexInAssets, PLEX_REGION_ID, PLEX_TYPE_ID } from '../../core/omega';
import { competitionFor, FLAG_LABELS, summarizePortfolio, viewOrder, type Competition } from '../../core/portfolio';
import { METHOD_LABELS } from '../../core/reconcile';
import { CONFIDENCE_LABELS, heldUnitCosts, tradingBetween } from '../../core/ledger';
import { useLedger } from '../../state/ledger';
import { groupsOf, isClientId, SCOPE_GROUPS } from '../../core/sso';
import { balanceSeries, CAPITAL_KINDS, PERIOD_LABELS, periodRange, refTypeLabel, summarizeWallet, type PeriodId } from '../../core/wallet';
import { regionOrders } from '../../data/character';
import type { EsiOrder } from '../../core/types';
import { budgetStore, clock, esi, loadPrices, marketStore, sde, settingsStore, toast } from '../../state/app';
import {
  accountsStore, activeStore, authProblem, autoSyncStore, builtInClientId, characterStore, clientId, costMethodStore, login, logout, omegaStore, plexPriceStore, redirectUri, setCloneState, ssoPrefs, syncCharacter, syncState,
} from '../../state/capsuleer';
import { useStore } from '../../state/store';
import { RegisterExport } from '../AiExport';
import { OmegaUntilField } from '../OmegaUntil';
import { cloneSettings } from '../../state/pilot';
import { assetsReport, omegaReport, portfolioReport, walletReport } from '../reports/capsuleer';
import { Badge, Confirm, Empty, Isk, ItemLink, Metric, NumberInput, PageHeader, Panel, Segmented, Select, Stat, cx } from '../components';
import { NavIcon, type IconName } from '../icons';

const portrait = (id: number, size = 64) => `https://images.evetech.net/characters/${id}/portrait?size=${size}`;
const DAY = 86_400_000;

export function useActive(): { acc: Account | null; data: CharacterData | null } {
  const accounts = useStore(accountsStore);
  const active = useStore(activeStore);
  const all = useStore(characterStore);
  const acc = accounts.find((a) => a.characterId === active) ?? null;
  return { acc, data: acc ? (all[acc.characterId] ?? { characterId: acc.characterId }) : null };
}

/** Where a value came from and how old it is. Synchronized data always carries this. */
export function Source({ at, what = 'ESI' }: { at: number | undefined; what?: string }) {
  const now = useStore(clock);
  if (!at) return <small className="dim">{what}: ще не синхронізовано</small>;
  return <small className={cx('dim', now - at > 6 * 3600_000 && 'warn')} title={fmtDateTime(at)}>{what}, отримано {fmtAge(now - at)}</small>;
}

export function NeedCharacter({ group, icon = 'pilot' }: { group?: string; icon?: IconName }) {
  const { acc } = useActive();
  if (!acc) return <Panel><Empty icon={icon} title="Персонажа не підключено" action={<a className="btn primary" href="#/pilot">Підключити персонажа</a>}><p>Ці дані читаються з EVE Online після входу через EVE SSO. NEXORA лише показує їх і рахує.</p></Empty></Panel>;
  const g = SCOPE_GROUPS.find((x) => x.id === group);
  return <Panel><Empty icon={icon} title={`Немає дозволу «${g?.label ?? group}»`} action={<a className="btn primary" href="#/pilot">Додати дозвіл</a>}><p>Персонаж {acc.name} не дав NEXORA читати ці дані. Увійдіть ще раз на сторінці «Пілот» і позначте цю групу.</p></Empty></Panel>;
}

export function SyncBar({ acc }: { acc: Account }) {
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
      <PageHeader icon="pilot" title="Пілот" lead="Хто ви в Новому Едемі зараз: місце, корабель, клон і навчання." actions={acc ? <SyncBar acc={acc} /> : undefined} />
      {problem && <p className="notice danger" role="alert">{problem} <button type="button" className="btn small" onClick={() => authProblem.set(null)}>Закрити</button></p>}
      {acc && data ? <Profile acc={acc} d={data} /> : (
        <Panel>
          <Empty icon="pilot" title="Персонажа не підключено" action={<LoginButton />}>
            <p>Увійдіть своїм обліковим записом EVE Online: NEXORA покаже місце, корабель, навички, гаманець і майно. Реєструвати нічого не потрібно. Вхід на сайті CCP, пароль NEXORA не бачить, і нічого в грі не змінюється.</p>
            {!clientId() && <p className="notice warn">Вхід на цьому сайті тимчасово недоступний: не налаштовано застосунок EVE. Повідомте власника NEXORA.</p>}
          </Empty>
        </Panel>
      )}
      <details className="fold">
        <summary><b>Персонажі й вхід</b> <span className="dim">{accounts.length ? `${accounts.length} ${plural(accounts.length, 'персонаж', 'персонажі', 'персонажів')}, дозволи, вихід, ще один персонаж` : 'що NEXORA зможе читати, власний застосунок EVE'}</span></summary>
        <div className="split">
          <LoginPanel />
          <Panel title="Персонажі" icon="pilot">
            {accounts.length ? (
              <ul className="chars">
                {accounts.map((a) => <CharRow key={a.characterId} a={a} active={a.characterId === acc?.characterId} />)}
              </ul>
            ) : <Empty>Персонажів ще немає.</Empty>}
          </Panel>
        </div>
      </details>
    </>
  );
}

function LoginButton() {
  const prefs = useStore(ssoPrefs);
  return (
    <button type="button" className="btn primary big" disabled={!clientId() || !prefs.groups.length} onClick={() => login(prefs.groups).catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), 'error'))}>
      Увійти через EVE Online
    </button>
  );
}

function LoginPanel() {
  const prefs = useStore(ssoPrefs);
  const [own, setOwn] = useState(prefs.clientId);
  const id = clientId();
  const shared = builtInClientId();
  const toggle = (g: string) => ssoPrefs.set((p) => ({ ...p, groups: p.groups.includes(g) ? p.groups.filter((x) => x !== g) : [...p.groups, g] }));
  return (
    <Panel title="Вхід через EVE Online" icon="pilot">
      <p>Увійдіть своїм обліковим записом EVE: реєструвати нічого не потрібно. Вхід відбувається на сайті CCP, NEXORA не бачить пароля й лише читає дані.</p>
      <LoginButton />
      {!id && <p className="notice warn">Вхід на цьому сайті тимчасово недоступний: не налаштовано застосунок EVE. Повідомте власника NEXORA або вкажіть власний Client ID у розділі «Розширено» нижче.</p>}
      <details>
        <summary>Що NEXORA зможе читати: {prefs.groups.length} з {SCOPE_GROUPS.length}</summary>
        <ul className="checks">
          {SCOPE_GROUPS.map((g) => (
            <li key={g.id}>
              <label><input type="checkbox" checked={prefs.groups.includes(g.id)} onChange={() => toggle(g.id)} /> <b>{g.label}</b></label>
              <small className="dim">{g.what}.{g.note ? ` ${g.note}.` : ''}</small>
            </li>
          ))}
        </ul>
        <small className="dim">Усі дозволи лише на читання. Змінити їх можна будь-коли: увійдіть ще раз з іншим набором.</small>
      </details>
      <details>
        <summary>Розширено: власний застосунок EVE {shared ? '(необов\'язково)' : ''}</summary>
        <p className="dim">{shared ? 'Сайт уже має спільний застосунок, тож це потрібно лише тим, хто хоче вхід через свій. ' : ''}Дані все одно лишаються лише у вашому браузері.</p>
        <ol className="dim">
          <li>Відкрийте developers.eveonline.com, увійдіть і створіть застосунок типу «Authentication & API Access».</li>
          <li>Callback URL: <code>{redirectUri()}</code></li>
          <li>Дозволи: позначте ті, що в списку вище. Жодних інших не потрібно.</li>
          <li>Скопіюйте сюди Client ID. Секрет (Secret Key) не потрібен і нікуди не вводиться.</li>
        </ol>
        <div className="row">
          <input aria-label="Client ID" value={own} onChange={(e) => setOwn(e.target.value)} placeholder="32 символи" />
          <button type="button" className="btn" disabled={!!own && !isClientId(own)} onClick={() => { ssoPrefs.set((p) => ({ ...p, clientId: own.trim() })); toast(own ? 'Client ID збережено' : shared ? 'Використовується спільний застосунок NEXORA' : 'Client ID очищено'); }}>Зберегти</button>
        </div>
        {prefs.clientId && <small className="dim">Зараз використовується ваш власний застосунок. Щоб повернутися до спільного, очистіть поле й збережіть. Уже підключені персонажі продовжать працювати через той застосунок, яким увійшли.</small>}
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

const shipRender = (typeId: number, size = 256) => `https://images.evetech.net/types/${typeId}/render?size=${size}`;

function Profile({ acc, d }: { acc: Account; d: CharacterData }) {
  const now = useStore(clock);
  const queue = d.queue?.value ?? [];
  const lastFinish = queue.reduce<number | null>((m, q) => (q.finish && (!m || q.finish > m) ? q.finish : m), null);
  const training = queue.find((q) => q.finish && q.finish > now) ?? null;
  const skills = d.skills?.value;
  const limited = skills ? skills.skills.filter((x) => x.active < x.level).length : 0;
  const topStandings = [...(d.standings?.value ?? [])].sort((a, b) => Math.abs(b.standing) - Math.abs(a.standing)).slice(0, 10);
  const loc = d.location?.value;
  const docked = loc && (loc.stationId || loc.structureId);
  return (
    <>
      <section className="card pilot-hero">
        <img className="pilot-portrait" src={portrait(acc.characterId, 256)} alt="" width={128} height={128} />
        <div className="pilot-id">
          <div className="pilot-line"><h2>{acc.name}</h2>{acc.cloneState !== 'unknown' && <span className={`clone-tag ${acc.cloneState}`} title="Вказано вручну: ESI не повідомляє стан клону">{acc.cloneState === 'omega' ? 'Omega' : 'Alpha'}</span>}{d.online && <Badge tone={d.online.value ? 'ok' : 'dim'}>{d.online.value ? 'у грі' : 'не в грі'}</Badge>}</div>
          <p className="dim">{d.corporation ? `${d.corporation.value.name} [${d.corporation.value.ticker}]` : 'Корпорація невідома'}{d.alliance ? ` · ${d.alliance.value.name} [${d.alliance.value.ticker}]` : ''}</p>
          <dl className="pilot-facts">
            <div><dt>Система</dt><dd>{loc ? place(d, loc.systemId) : <span className="dim">немає дозволу «Місце»</span>}</dd></div>
            <div><dt>{docked ? 'Станція' : 'Де'}</dt><dd>{loc ? (docked ? place(d, loc.stationId ?? loc.structureId) : 'у космосі') : '—'}</dd></div>
            <div><dt>Статус безпеки</dt><dd className="num">{d.info?.value.securityStatus != null ? d.info.value.securityStatus.toFixed(2) : '—'}</dd></div>
          </dl>
          <Source at={d.location?.fetchedAt ?? d.info?.fetchedAt} />
        </div>
        {d.ship && (
          <figure className="pilot-ship">
            <img src={shipRender(d.ship.value.typeId)} alt="" width={180} height={180} loading="lazy" />
            <figcaption><b>{sde().name(d.ship.value.typeId)}</b><small className="dim">«{d.ship.value.name}»</small></figcaption>
          </figure>
        )}
      </section>
      {acc.cloneState === 'alpha' && limited > 0 && <p className="notice warn">Стан Alpha обмежує {limited} {plural(limited, 'навичку', 'навички', 'навичок')}: вони діють на нижчому рівні. <a href="#/clone">Що зміниться й чим це загрожує</a></p>}
      <div className="metrics">
        <Metric icon="pilot" label="Очки навичок" tone="accent" note={skills ? `${skills.skills.length} ${plural(skills.skills.length, 'навичка', 'навички', 'навичок')}` : 'немає дозволу «Навички»'}>{skills ? fmtQty(skills.totalSp) : '—'}</Metric>
        <Metric icon="bolt" label="Навчається зараз" tone="amber" note={training?.finish ? `рівень ${training.level}, до ${fmtDateTime(training.finish)}` : queue.length ? 'черга на паузі' : 'черга порожня'}>{training ? sde().name(training.skillId) : '—'}</Metric>
        <Metric icon="clone" label="Черга завершиться" note={lastFinish ? fmtDateTime(lastFinish) : undefined}>{lastFinish ? (lastFinish > now ? `через ${Math.ceil((lastFinish - now) / DAY)} дн.` : 'завершена') : '—'}</Metric>
        <Metric icon="plus" label="Нерозподілені очки" note="можна вкласти в будь-яку навичку">{skills ? fmtQty(skills.unallocatedSp) : '—'}</Metric>
      </div>
      <Panel title="Черга навчання" icon="bolt" side={<Source at={d.skills?.fetchedAt} />}>
        {skills ? (
          <>
            {queue.length > 0 ? (
              <ol className="queue">
                {queue.slice(0, 8).map((q) => <li key={`${q.skillId}-${q.level}`}><span className="num dim">{q.position + 1}</span><b>{sde().name(q.skillId)}</b><span className="lvl">{'▰'.repeat(q.level)}{'▱'.repeat(5 - q.level)}</span><small className="dim">{q.finish ? fmtDateTime(q.finish) : 'на паузі'}</small></li>)}
              </ol>
            ) : <Empty>Черга порожня: персонаж нічого не вчить.</Empty>}
            {queue.length > 8 && <details><summary>Уся черга: {queue.length}</summary>
              <div className="table-scroll short"><table className="grid"><thead><tr><th>#</th><th>Навичка</th><th>Рівень</th><th>Завершення</th></tr></thead>
                <tbody>{queue.map((q) => <tr key={`${q.skillId}-${q.level}`}><td className="num">{q.position + 1}</td><td>{sde().name(q.skillId)}</td><td className="num">{q.level}</td><td>{q.finish ? fmtDateTime(q.finish) : 'на паузі'}</td></tr>)}</tbody>
              </table></div></details>}
            <details><summary>Усі вивчені навички</summary>
              <div className="table-scroll short"><table className="grid"><thead><tr><th>Навичка</th><th>Рівень</th><th>Активний</th><th>Очки</th></tr></thead>
                <tbody>{[...skills.skills].sort((a, b) => sde().name(a.skillId).localeCompare(sde().name(b.skillId))).map((s) => <tr key={s.skillId}><td>{sde().name(s.skillId)}</td><td className="num">{s.level}</td><td className={cx('num', s.active < s.level && 'warn')}>{s.active}</td><td className="num">{fmtQty(s.sp)}</td></tr>)}</tbody>
              </table></div>
              <p className="dim">«Активний» нижче за вивчений означає, що навичка обмежена станом Alpha.</p>
            </details>
          </>
        ) : <NeedCharacter group="skills" />}
      </Panel>
      {(topStandings.length > 0 || d.clones) && (
        <details className="fold">
          <summary><b>Репутація й клони</b> <span className="dim">домашня станція, стрибкові клони, головні стосунки з NPC</span></summary>
          <div className="split">
            {d.clones && <Panel title="Клони" icon="clone" side={<Source at={d.clones.fetchedAt} />}><dl className="stats"><Stat label="Домашня станція">{place(d, d.clones.value.homeLocationId)}</Stat><Stat label="Стрибкових клонів">{d.clones.value.jumpClones}</Stat></dl></Panel>}
            {topStandings.length > 0 && (
              <Panel title="Репутація" side={<Source at={d.standings?.fetchedAt} />}>
                <div className="table-scroll"><table className="grid"><tbody>{topStandings.map((s) => <tr key={s.fromId}><td>{place(d, s.fromId)}</td><td className="dim">{s.fromType === 'faction' ? 'фракція' : s.fromType === 'agent' ? 'агент' : 'корпорація NPC'}</td><td className={cx('num', s.standing > 0 ? 'pos' : s.standing < 0 ? 'neg' : '')}>{s.standing.toFixed(2)}</td></tr>)}</tbody></table></div>
              </Panel>
            )}
          </div>
        </details>
      )}
      <p className="dim small-note">Місце персонажа приватне: NEXORA показує його лише тут і нікуди не передає.</p>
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
  const built = useLedger(data);
  const head = (actions?: ReactNode) => <PageHeader icon="wallet" title="Гаманець" lead="Скільки грошей зараз, звідки вони прийшли й куди пішли." actions={actions} />;
  if (!acc || !data) return <>{head()}<NeedCharacter group="wallet" icon="wallet" /></>;
  if (!data.journal && !data.balance) return <>{head(<SyncBar acc={acc} />)}{acc.scopes.includes('esi-wallet.read_character_wallet.v1') ? <Panel><Empty icon="wallet" title="Гаманець ще не синхронізовано"><p>Натисніть «Синхронізувати з ESI» вгорі.</p></Empty></Panel> : <NeedCharacter group="wallet" icon="wallet" />}</>;
  const realized = built ? tradingBetween(built.ledger, range.from, range.to) : null;
  const series = journal ? balanceSeries(journal) : [];
  const lines = summary?.lines ?? [];
  const biggest = Math.max(1, ...lines.map((l) => Math.max(l.in, l.out)));
  const recent = journal ? [...journal].filter((e) => e.date >= range.from && e.date < range.to).sort((a, b) => b.date - a.date) : [];
  return (
    <>
      {head(<SyncBar acc={acc} />)}
      <RegisterExport spec={summary && journal ? { file: 'wallet', build: () => walletReport(data, PERIOD_LABELS[period], range, summary, realized, method, journal) } : null} />
      <div className="toolbar">
        <Segmented label="Період" value={period} options={Object.entries(PERIOD_LABELS) as [PeriodId, string][]} onChange={setPeriod} />
        {period === 'custom' && (
          <>
            <label>Від <input type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} /></label>
            <label>До (включно) <input type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} /></label>
          </>
        )}
        <Source at={data.journal?.fetchedAt} />
      </div>
      {summary?.partial && <p className="notice warn">Журнал гаманця починається пізніше за початок періоду: ESI зберігає записи лише близько 30 днів. Зведення може бути неповним.</p>}
      <div className="metrics">
        <Metric icon="wallet" label="Баланс зараз" note={<Source at={data.balance?.fetchedAt} />}><Isk v={data.balance?.value ?? null} /></Metric>
        {summary && <Metric icon="net" label="Зміна за період" tone={summary.netCashFlow < 0 ? 'neg' : 'pos'} note="усі надходження мінус усі списання"><Isk v={summary.netCashFlow} signed /></Metric>}
        {summary && <Metric icon="income" label="Заробіток" tone="pos" note="нагороди, місії, виплати; без продажів"><Isk v={summary.operatingIn} /></Metric>}
        {summary && <Metric icon="expense" label="Витрати" tone="amber" note="комісії, податки, інше; без купівель"><Isk v={summary.operatingOut} /></Metric>}
        <Metric icon="trading" label="Прибуток торгівлі" tone={realized && realized.net < 0 ? 'neg' : 'accent'} note={realized ? <>{METHOD_LABELS[method].split(':')[0]}, циклів {realized.cycles}, <Badge tone={realized.confidence === 'confirmed' ? 'ok' : 'warn'}>{CONFIDENCE_LABELS[realized.confidence]}</Badge></> : 'у періоді немає закритої торгівлі'}>{realized ? <Isk v={realized.net} signed /> : '—'}</Metric>
      </div>
      {summary && (
        <Panel title="Куди йшли гроші" icon="net" side={<span className="dim">{summary.entries} {plural(summary.entries, 'запис', 'записи', 'записів')}</span>}>
          {lines.length ? (
            <ul className="flows">
              {lines.map((l) => (
                <li key={l.kind} className={cx(CAPITAL_KINDS.has(l.kind) && 'capital')}>
                  <span className="flow-label">{l.label}<small className="dim">{l.count} {plural(l.count, 'запис', 'записи', 'записів')}{CAPITAL_KINDS.has(l.kind) ? ', рух капіталу' : ''}</small></span>
                  <span className="flow-bars">
                    {l.in > 0 && <span className="flow-bar in"><i style={{ width: `${Math.max(2, (l.in / biggest) * 100)}%` }} /><Isk v={l.in} signed /></span>}
                    {l.out > 0 && <span className="flow-bar out"><i style={{ width: `${Math.max(2, (l.out / biggest) * 100)}%` }} /><Isk v={-l.out} signed /></span>}
                  </span>
                </li>
              ))}
            </ul>
          ) : <Empty icon="wallet">У цьому періоді записів немає.</Empty>}
          <p className="dim small">Продаж і купівля лише переміщують капітал між грошима й товаром, тому вони не є заробітком чи витратою. Прибуток торгівлі рахується окремо, деталі на сторінці <a href="#/trading">«Фінанси»</a>.</p>
        </Panel>
      )}
      {journal && (
        <details className="fold">
          <summary><b>Записи журналу</b> <span className="dim">{recent.length} за період{recent.length > 100 ? ', показано 100 останніх' : ''}</span></summary>
          {recent.length ? (
            <div className="table-scroll tall"><table className="grid text2"><thead><tr><th>Час</th><th>Що це</th><th>Сума</th><th>Баланс після</th></tr></thead>
              <tbody>{recent.slice(0, 100).map((e) => <tr key={e.id}><td>{fmtDateTime(e.date)}</td><td title={e.description ? `${e.refType}: ${e.description}` : e.refType}>{refTypeLabel(e.refType, e.amount)}</td><td><Isk v={e.amount} signed /></td><td><Isk v={e.balance} /></td></tr>)}</tbody>
            </table></div>
          ) : <p className="dim">У цьому періоді записів немає.</p>}
          {series.length > 1 && <p className="dim small">Увесь журнал: баланс від <Isk v={series[0]!.balance} /> ({fmtDateTime(series[0]!.time)}) до <Isk v={series.at(-1)!.balance} /> ({fmtDateTime(series.at(-1)!.time)}).</p>}
        </details>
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
  const built = useLedger(data);
  const costs = useMemo(() => (built ? heldUnitCosts(built.ledger) : new Map<number, number>()), [built]);
  const head = (actions?: ReactNode) => <PageHeader icon="portfolio" title="Мої ордери" lead="Ваші ордери в грі: що продається, що купується і де вас перебили." actions={actions} />;
  if (!acc || !data) return <>{head()}<NeedCharacter group="market" icon="portfolio" /></>;
  if (!data.orders) return <>{head(<SyncBar acc={acc} />)}{acc.scopes.includes('esi-markets.read_character_orders.v1') ? <Panel><Empty icon="portfolio" title="Ордери ще не синхронізовано"><p>Натисніть «Синхронізувати з ESI» вгорі.</p></Empty></Panel> : <NeedCharacter group="market" icon="portfolio" />}</>;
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
      {head(<SyncBar acc={acc} />)}
      <RegisterExport spec={{ file: 'portfolio', build: () => portfolioReport(data, views, sum, market?.at ?? null, (id) => place(data, id)) }} />
      <div className="metrics">
        <Metric icon="warn" label="Потребують уваги" tone={sum.attention ? 'amber' : undefined} note={sum.attention ? 'перебиті, старі або майже завершені' : 'усе гаразд'}>{sum.attention}</Metric>
        <Metric icon="income" label="На продаж" tone="accent" note={<>товару на <Isk v={sum.sellValue} /> за цінами ордерів</>}>{sum.sellOrders}</Metric>
        <Metric icon="basket" label="На купівлю" note={<>у ескроу <Isk v={sum.escrow} /></>}>{sum.buyOrders}</Metric>
        <Metric icon="discover" label="Ринок перевірено" note={autoSync ? 'сам щоп\'ять хвилин, поки сторінка відкрита' : 'автооновлення вимкнено на сторінці «Пілот»'}>{market ? fmtAge(now - market.at) : '—'}</Metric>
      </div>
      <Panel title={`Активні ордери: ${orders.length}`} icon="portfolio" side={<><Source at={data.orders.fetchedAt} /><button type="button" className="btn small" disabled={loading || !orders.length} onClick={() => void compare()}>{loading ? 'Завантажуємо ринок' : 'Порівняти з ринком'}</button></>}>
        {orders.length ? (
          <ul className="order-list">
            {views.sort((a, b) => b.flags.length - a.flags.length).map((v) => {
              const pct = v.order.volumeTotal ? (v.filled / v.order.volumeTotal) * 100 : 0;
              const warn = v.flags.some((f) => f !== 'top' && f !== 'partial');
              return (
                <li key={v.order.orderId} className={cx('order-row', warn && 'attention')}>
                  <div className="or-item">
                    <ItemLink id={v.order.typeId} name={sde().name(v.order.typeId)} />
                    <small className="dim">{place(data, v.order.locationId)}</small>
                  </div>
                  <div className="or-side"><Badge tone={v.order.isBuy ? 'info' : 'ok'}>{v.order.isBuy ? 'Купівля' : 'Продаж'}</Badge></div>
                  <div className="or-price">
                    <b className="num" title={`${fmtPrice(v.order.price)} ISK`}>{fmtPrice(v.order.price)}</b>
                    <small className="dim">{v.netPerUnit !== null ? `чисті ${fmtPrice(v.netPerUnit)}` : ''}{v.costPerUnit !== null ? `${v.netPerUnit !== null ? ', ' : ''}собівартість ${fmtPrice(v.costPerUnit)}` : ''}</small>
                  </div>
                  <div className="or-fill">
                    <span className="num">{fmtQty(v.filled)} / {fmtQty(v.order.volumeTotal)}</span>
                    <i className="bar"><i style={{ width: `${pct}%` }} /></i>
                    <small className="dim">до {fmtDateTime(v.expiresAt)}</small>
                  </div>
                  <div className="or-state">
                    {v.flags.length ? v.flags.map((f) => <Badge key={f} tone={f === 'top' ? 'ok' : f === 'partial' ? 'info' : 'warn'}>{FLAG_LABELS[f]}</Badge>) : null}
                    <small className="dim">{v.competition ? <>{v.competition.best !== null ? `найкраща ${fmtPrice(v.competition.best)}` : 'конкурентів немає'}{v.competition.aheadVolume > 0 && `, попереду ${fmtQty(v.competition.aheadVolume)} шт.`}{v.competition.maybeAhead > 0 && `, може бути попереду: ${v.competition.maybeAhead}`}</> : 'з ринком ще не порівняно'}</small>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : <Empty icon="portfolio" title="Активних ордерів немає" action={<a className="btn" href="#/discover">Знайти можливості</a>}><p>Коли ви виставите ордер у грі, він з'явиться тут після синхронізації.</p></Empty>}
        <p className="dim small">Лише підказки: NEXORA ніколи не змінює й не скасовує ордери. «Може бути попереду» означає ордер на купівлю в іншій станції, дальність якого може охоплювати вашу.</p>
      </Panel>
      {history.length > 0 && (
        <details className="fold">
          <summary><b>Завершені ордери</b> <span className="dim">{history.length}</span></summary>
          <div className="table-scroll short"><table className="grid text2"><thead><tr><th>Предмет</th><th>Бік</th><th>Ціна</th><th>Виконано</th><th>Стан</th><th>Виставлено</th></tr></thead>
            <tbody>{[...history].sort((a, b) => b.issued - a.issued).slice(0, 200).map((o) => <tr key={o.orderId}><td>{sde().name(o.typeId)}</td><td>{o.isBuy ? 'купівля' : 'продаж'}</td><td className="num">{fmtPrice(o.price)}</td><td className="num">{fmtQty(o.volumeTotal - o.volumeRemain)} / {fmtQty(o.volumeTotal)}</td><td>{o.state === 'expired' ? 'завершився' : 'скасовано'}</td><td>{fmtDateTime(o.issued)}</td></tr>)}</tbody>
          </table></div>
        </details>
      )}
    </>
  );
}

// ---------- trading performance

// ---------- assets

export function Assets() {
  const { acc, data } = useActive();
  const s = useStore(settingsStore);
  const prices = useStore(marketStore);
  const [open, setOpen] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const assets = useMemo(() => data?.assets?.value ?? [], [data?.assets]);
  const places = useMemo(() => buildAssetTree(assets, (id) => {
    const b = prices.get(id)?.book.book;
    return b ? { bid: b.buys[0]?.[0] ?? null, ask: b.sells[0]?.[0] ?? null } : null;
  }, s.fees), [assets, prices, s.fees]);
  const head = (actions?: ReactNode) => <PageHeader icon="assets" title="Майно" lead="Що у вас є і де, скільки це коштує на ринку зараз." actions={actions} />;
  if (!acc || !data) return <>{head()}<Panel><Empty icon="assets" title="Персонажа не підключено" action={<a className="btn primary" href="#/pilot">Підключити персонажа</a>}><p>Майно читається з ESI з дозволом «Майно». NEXORA лише показує його й оцінює за ринком.</p></Empty></Panel></>;
  if (!data.assets) return <>{head(<SyncBar acc={acc} />)}{acc.scopes.includes('esi-assets.read_assets.v1') ? <Panel><Empty icon="assets" title="Майно ще не синхронізовано"><p>Натисніть «Синхронізувати з ESI» вгорі.</p></Empty></Panel> : <NeedCharacter group="assets" />}</>;
  const total = totalOf(places);
  const ids = [...typeTotals(assets).keys()];
  const priced = ids.filter((id) => prices.has(id)).length;
  const hub = sde().hub(s.stationId);
  const needle = q.trim().toLowerCase();
  const hasMatch = (n: AssetNode): boolean => sde().name(n.asset.typeId).toLowerCase().includes(needle) || n.children.some(hasMatch);
  const shown = needle.length > 1 ? places.filter((p) => place(data, p.locationId).toLowerCase().includes(needle) || p.roots.some(hasMatch)) : places;
  return (
    <>
      {head(<SyncBar acc={acc} />)}
      <RegisterExport spec={{ file: 'assets', build: () => assetsReport(data, places, total, typeTotals(assets), hub.name, (id) => place(data, id), priced) }} />
      <div className="metrics">
        <Metric icon="wallet" label="Продати зараз" tone="pos" note={`ордерам на купівлю в ${hub.short}, після податку`}><Isk v={total.immediate} /></Metric>
        <Metric icon="trading" label="Виставити на продаж" tone="accent" note="за найкращою ціною продажу; не гарантія"><Isk v={total.passive} /></Metric>
        <Metric icon="assets" label="Предметів" note={`${places.length} ${plural(places.length, 'місце', 'місця', 'місць')} зберігання`}>{fmtQty(total.items)}</Metric>
        <Metric icon="warn" label="Без ціни" tone={total.unpriced ? 'amber' : undefined} note={`ціни завантажено для ${priced} з ${ids.length} типів`}>{fmtQty(total.unpriced)}</Metric>
      </div>
      <Panel title="Місця зберігання" icon="assets" side={<><Source at={data.assets.fetchedAt} /><button type="button" className="btn small" onClick={() => void loadPrices(ids.slice(0, 400), 'assets', [])}>Оновити ціни {hub.short}{ids.length > 400 ? ' (перші 400)' : ''}</button></>}>
        <input type="search" className="ref-search" aria-label="Пошук у майні" placeholder="Знайти предмет або станцію" value={q} onChange={(e) => setQ(e.target.value)} />
        {shown.length ? (
          <ul className="places">
            {shown.map((p) => {
              const expanded = open === p.locationId || (needle.length > 1 && shown.length <= 3);
              return (
                <li key={p.locationId} className={cx(expanded && 'open')}>
                  <button type="button" className="row-btn place-row" aria-expanded={expanded} onClick={() => setOpen(open === p.locationId ? null : p.locationId)}>
                    <span className="place-icon"><NavIcon name="assets" /></span>
                    <span className="grow">{place(data, p.locationId)}</span><span className="dim">{fmtQty(p.items)} предм.</span> <Isk v={p.total.immediate} />
                  </button>
                  {expanded && <ul className="tree">{p.roots.filter((n) => needle.length < 2 || hasMatch(n) || place(data, p.locationId).toLowerCase().includes(needle)).map((n) => <AssetRow key={n.asset.itemId} n={n} names={data.assetNames?.value ?? {}} />)}</ul>}
                </li>
              );
            })}
          </ul>
        ) : <Empty icon="search">Нічого не знайдено за «{q}».</Empty>}
        <p className="dim small-note">Оцінка за ринком однієї станції: великі обсяги ринок може не поглинути за такими цінами. Місця зберігання бачите лише ви.</p>
      </Panel>
    </>
  );
}

function AssetRow({ n, names }: { n: AssetNode; names: Record<string, string> }): ReactNode {
  const name = names[n.asset.itemId];
  return (
    <li>
      <span className="grow asset-name"><img src={`https://images.evetech.net/types/${n.asset.typeId}/icon?size=32`} alt="" width={22} height={22} loading="lazy" />{sde().name(n.asset.typeId)}{name && <span className="dim"> «{name}»</span>}{n.asset.isBpc && <Badge>копія</Badge>}</span>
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
      if (sells.length) plexPriceStore.set({ ask: Math.min(...sells), at: r.fetchedAt });
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    }
    setLoading(false);
  };
  return (
    <>
      <PageHeader icon="omega" title="Omega" lead="Скільки ще потрібно на наступну Omega і як швидко ви туди дійдете." actions={<button type="button" className="btn" disabled={loading} onClick={() => void loadPlex()}>{loading ? 'Завантажуємо' : 'Оновити ціну PLEX'}</button>} />
      <RegisterExport spec={{ file: 'omega', build: () => omegaReport(goal, plex, p, data?.balance?.fetchedAt, { inAssets, assetsAt: data?.assets?.fetchedAt ?? null, budget: budget.budget, omegaUntil }) }} />
      <section className="card omega-card omega-page">
        <div className="omega-top">
          <svg className="omega-mark" viewBox="0 0 48 48" aria-hidden="true"><path d="M24 3 42 13.5v21L24 45 6 34.5v-21z" /><path d="M17 33h5v-3a8 8 0 1 1 4 0v3h5" /></svg>
          <div className="grow">
            <h2>{omegaUntil ? `Omega до ${fmtDateTime(omegaUntil)}` : 'Дату кінця Omega не вказано'}</h2>
            <small className="dim">{omegaUntil ? `${Math.max(0, Math.ceil((omegaUntil - now) / DAY))} дн., вказано вручну` : 'ESI її не дає: вкажіть нижче'}</small>
          </div>
          <strong className="omega-share">{p.share === null ? '—' : fmtPct(p.share * 100, 0)}</strong>
        </div>
        <div className="meter big" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.share === null ? 0 : Math.round(p.share * 100)} aria-label="Прогрес Omega"><span style={{ width: `${Math.min(100, (p.share ?? 0) * 100)}%` }} /></div>
        <dl className="omega-nums">
          <div><dt>Потрібно ISK</dt><dd><Isk v={p.targetIsk} /></dd></div>
          <div><dt>Є на Omega</dt><dd><Isk v={p.available} /></dd></div>
          <div><dt>Залишилось</dt><dd><Isk v={p.remaining} /></dd></div>
          <div><dt>Докупити PLEX</dt><dd>{p.plexToBuy === null ? '—' : fmtQty(p.plexToBuy)}</dd></div>
          <div><dt>Темп за 30 днів</dt><dd><Isk v={p.dailyRate} signed /> <small className="dim">за день</small></dd></div>
          <div><dt>Оцінка часу</dt><dd>{p.daysLeft === null ? 'невідомо' : p.daysLeft === 0 ? 'ціль досягнута' : `${Math.ceil(p.daysLeft)} дн.`}</dd></div>
        </dl>
        {p.missing.length > 0 && <div className="notice warn"><b>Щоб порахувати, бракує:</b><ul>{p.missing.map((m) => <li key={m}>{m}</li>)}</ul></div>}
        {p.warnings.map((m) => <p key={m} className="notice">{m}</p>)}
        {p.parts.length > 0 && <details><summary>З чого складається «Є на Omega»</summary><ul className="fit">{p.parts.map((x) => <li key={x.label}>{x.label}: <Isk v={x.value} signed /> ISK</li>)}</ul></details>}
        <small className="dim">Пакет за ціною зараз: <Isk v={p.renewalCost} /> ISK (оцінка за ринком). Оцінка часу діє, лише якщо темп збережеться; це не обіцянка.</small>
      </section>
      <div className="split three">
        <Panel title="Підписка" icon="omega">
          <OmegaUntilField id="omega-until-goal" />
          <NumberInput label="PLEX за пакет Omega" value={goal.plexNeeded ?? 0} whole onChange={(v) => set({ plexNeeded: v > 0 ? v : null })}
            hint="Ціну пакета в PLEX дивіться в магазині NES у грі: вона залежить від строку й акцій, тому NEXORA її не вгадує." />
          <NumberInput label="PLEX у сховищі (PLEX Vault)" value={goal.plexOwned} whole onChange={(v) => set({ plexOwned: v })}
            hint="Введено вручну, не перевірено: ESI сховища PLEX не показує." />
          <p className="dim">PLEX у майні персонажа (ESI): {inAssets === null ? 'майно не синхронізовано' : `${fmtQty(inAssets)} шт`}. Це предмети в ангарах, а не сховище.</p>
        </Panel>
        <Panel title="Гроші на Omega" icon="wallet">
          <NumberInput label="Відкладено ISK" value={goal.saved} onChange={(v) => set({ saved: v })} suffix="ISK" hint="Сума, яку ви подумки відклали на Omega." />
          <label className="check"><input type="checkbox" checked={goal.savedInWallet} onChange={(e) => set({ savedInWallet: e.target.checked })} /> Ці ISK лежать у гаманці персонажа</label>
          <label className="check"><input type="checkbox" checked={goal.useWallet} onChange={(e) => set({ useWallet: e.target.checked })} /> Рахувати весь баланс гаманця</label>
          {goal.useWallet && <label className="check"><input type="checkbox" checked={goal.excludeTrading} onChange={(e) => set({ excludeTrading: e.target.checked })} /> Без торгового бюджету (<Isk v={budget.budget} /> ISK)</label>}
          <small className="dim">Відкладені гроші в гаманці вже входять у баланс, тому двічі не рахуються. Торговий бюджет теж частина гаманця.</small>
        </Panel>
        <Panel title="Ціна PLEX" icon="trading" side={plex ? <Source at={plex.at} what="Глобальний ринок" /> : undefined}>
          <dl className="stats">
            <Stat label="Купити зараз" note="найдешевший ордер на продаж"><Isk v={plex?.ask ?? null} /></Stat>
            <Stat label="Ордер на купівлю"><Isk v={plex?.bid ?? null} /></Stat>
          </dl>
          <p className="dim">PLEX продається на єдиному ринку для всього всесвіту, а не в регіонах.</p>
        </Panel>
      </div>
    </>
  );
}
