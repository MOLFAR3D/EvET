import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CharacterData } from '../../core/capsuleer';
import { fmtAge, fmtDateTime, fmtQty, plural } from '../../core/format';
import { reconstructFleet, type ShipFit } from '../../core/fleet';
import { ACCESS_LABELS, ACCESS_SOURCES, agentAccess, type AccessStatus } from '../../core/missions/access';
import { DEFAULT_AGENT_FILTER, displaySecurity, findAgents, secBand, type AgentData, type AgentFilter, type AgentView } from '../../core/missions/agents';
import { DEFAULT_MISSION_FILTER, enemyFactions, searchMissions, type MissionData, type MissionFilter } from '../../core/missions/data';
import {
  emptyRun, groupRuns, linkWallet, MIN_RUNS_FOR_RANK, OUTCOME_LABELS, runError, runResult, suggestWallet, typed, type Amount, type GroupStats, type MissionRun, type RunOutcome,
} from '../../core/missions/journal';
import { FIELD_LABELS, guessMapping, IMPORT_FIELDS, observationsFor, parseCsv, parseJsonTable, previewImport, type ImportBatch, type ImportField } from '../../core/missions/importer';
import { lpRate, valueOffers, type LpPrice, type LpSale } from '../../core/missions/lp';
import {
  CATEGORY_LABELS, coverage, DAMAGE_LABELS, EWAR_LABELS, VERIFICATION_LABELS, WARP_EWAR, type DamageType, type Mission, type MissionCategory,
} from '../../core/missions/model';
import { damageText, dronesFor, missionAdvice, ownedCounts, shipPrep, type CombatData } from '../../core/missions/prep';
import { CONFIDENCE_LABELS, type Confidence } from '../../core/ledger';
import { sumIsk } from '../../core/finance';
import { parseNumber } from '../../core/parseNumber';
import { batch, clock, currentHub, loadPrices, marketStore, toast, tradeSettingsStore } from '../../state/app';
import { accountsStore, activeStore, characterStore } from '../../state/capsuleer';
import {
  agents as agentsLoader, combat as combatLoader, favouriteMissions, hydrateMissions, importsStore, loadOffers, missions as missionsLoader, offersError, offersStore, recentMissions, runsStore,
  toggleFavourite, viewedMission,
} from '../../state/missions';
import { loadPilotData, pilotDataStore, pilotName } from '../../state/pilot';
import { localStore, useStore } from '../../state/store';
import { RegisterExport } from '../AiExport';
import { briefingReport, journalReport } from '../reports/missions';
import { Badge, Confirm, cx, Empty, Isk, Metric, PageHeader, Panel, Segmented, Select, Stat } from '../components';

// ---------- shared


function useLoaded<T>(l: { store: { get(): T | null; subscribe(f: () => void): () => void }; error: { get(): string | null; subscribe(f: () => void): () => void }; load: () => Promise<T> }): { data: T | null; error: string | null; retry: () => void } {
  const data = useStore(l.store as never) as T | null;
  const error = useStore(l.error as never) as string | null;
  useEffect(() => { void l.load().catch(() => undefined); }, [l]);
  return { data, error, retry: () => void l.load().catch(() => undefined) };
}
const Loading = ({ what, error, retry }: { what: string; error: string | null; retry: () => void }) => (
  <Panel>{error ? <p className="notice danger" role="alert">{error} <button type="button" className="btn small" onClick={retry}>Спробувати ще</button></p> : <Empty icon="missions">Завантажуємо {what}…</Empty>}</Panel>
);

function useActive(): { name: string | null; id: number | null; data: CharacterData | null; clone: 'alpha' | 'omega' | null } {
  const accounts = useStore(accountsStore);
  const active = useStore(activeStore);
  const all = useStore(characterStore);
  const acc = accounts.find((a) => a.characterId === active) ?? null;
  return { name: acc?.name ?? null, id: acc?.characterId ?? null, data: acc ? all[acc.characterId] ?? null : null, clone: acc && acc.cloneState !== 'unknown' ? acc.cloneState : null };
}

const DMG_TONE: Record<DamageType, string> = { em: 'dmg-em', thermal: 'dmg-th', kinetic: 'dmg-ki', explosive: 'dmg-ex' };
const Damage = ({ v }: { v: readonly DamageType[] | null }) =>
  v === null ? <span className="dim">невідомо</span> : <span className="dmg">{v.map((d) => <b key={d} className={DMG_TONE[d]}>{DAMAGE_LABELS[d]}</b>)}</span>;
const CONF_TONE: Record<Confidence, 'ok' | 'warn' | 'bad'> = { confirmed: 'ok', estimated: 'warn', incomplete: 'bad' };
const ConfBadge = ({ c }: { c: Confidence }) => <Badge tone={CONF_TONE[c]}>{CONFIDENCE_LABELS[c]}</Badge>;
const VERIF_TONE = { verified: 'ok', sourced: 'info', conflict: 'warn', unverified: 'dim' } as const;
const levelText = (m: Mission) => `${m.level ? `L${m.level}` : 'рівень ?'}${m.variant ? ` · ${m.variant}` : ''}`;

// ---------- search and briefing

const filterStore = localStore<MissionFilter>('nexora.missions.filter', (v) => {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<MissionFilter>;
  return { ...DEFAULT_MISSION_FILTER, levels: Array.isArray(o.levels) ? o.levels.filter((x) => typeof x === 'number') : [], categories: Array.isArray(o.categories) ? (o.categories.filter((x) => x in CATEGORY_LABELS) as MissionCategory[]) : [], enemy: typeof o.enemy === 'string' ? o.enemy : null, clone: o.clone === 'alpha' || o.clone === 'omega' ? o.clone : null, ewar: o.ewar === 'warp' ? 'warp' : null };
});
const flightStore = localStore<boolean>('nexora.missions.flight', (v) => v === true);

export function Missions({ arg }: { arg: string }) {
  const { data, error, retry } = useLoaded(missionsLoader);
  const flying = useStore(flightStore);
  return (
    <div className={cx('missions', flying && 'flying')}>
      <PageHeader icon="missions" title="Місії" lead={flying ? undefined : 'Знайдіть місію з вікна агента: брифінг скаже, кого бити, яку шкоду тримати і чи годиться ваш корабель.'}
        actions={<button type="button" className={flying ? 'btn primary' : 'btn'} aria-pressed={flying} onClick={() => flightStore.set(!flying)} title="Лише пошук і стислий брифінг, для телефону під час гри">{flying ? 'Вийти з режиму польоту' : 'У польоті'}</button>} />
      {!data ? <Loading what="базу місій" error={error} retry={retry} /> : <SearchAndBrief db={data} arg={arg} flying={flying} />}
    </div>
  );
}

function SearchAndBrief({ db, arg, flying }: { db: MissionData; arg: string; flying: boolean }) {
  const [query, setQuery] = useState('');
  const f = useStore(filterStore);
  const favs = useStore(favouriteMissions);
  const recent = useStore(recentMissions);
  const selected = db.byId.get(arg) ?? null;
  const results = useMemo(() => (query.trim().length > 1 || f.levels.length || f.categories.length || f.enemy || f.clone || f.ewar ? searchMissions(db.missions, { ...f, query }) : []), [db, f, query]);
  const enemies = useMemo(() => enemyFactions(db.missions).filter((e) => db.missions.filter((m) => m.enemies.includes(e)).length >= 5), [db]);
  useEffect(() => { if (selected) viewedMission(selected.id); }, [selected]);
  const set = (p: Partial<MissionFilter>) => filterStore.set({ ...f, ...p });
  const open = (id: string) => { location.hash = `#/missions/${id}`; };
  const pick = (ids: string[]) => ids.map((id) => db.byId.get(id)).filter((m): m is Mission => !!m);
  return (
    <div className={cx('mission-layout', selected && 'has-brief')}>
      <section className="mission-find" aria-label="Пошук місії">
        <input type="search" className="ref-search" aria-label="Назва місії" placeholder="Назва місії: англійською чи як у клієнті" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus={!selected} />
        {!flying && (
          <div className="mission-filters">
            <div className="chips" role="group" aria-label="Рівень">
              {[1, 2, 3, 4, 5].map((l) => <button key={l} type="button" aria-pressed={f.levels.includes(l)} onClick={() => set({ levels: f.levels.includes(l) ? f.levels.filter((x) => x !== l) : [...f.levels, l] })}>L{l}</button>)}
            </div>
            <Select label="Категорія" value={f.categories[0] ?? ''} options={[['', 'Усі'], ...Object.entries(CATEGORY_LABELS)] as [string, string][]} onChange={(v) => set({ categories: v ? [v as MissionCategory] : [] })} hint="Тип місії, як його групує EVE University Wiki." />
            <Select label="Ворог" value={f.enemy ?? ''} options={[['', 'Будь-який'], ...enemies.map((e) => [e, e] as [string, string])]} onChange={(v) => set({ enemy: v || null })} hint="Фракція NPC у місії." />
            <Select label="Клон" value={f.clone ?? ''} options={[['', 'Будь-який'], ['alpha', 'Доступні Alpha'], ['omega', 'Усі (Omega)']]} onChange={(v) => set({ clone: (v || null) as MissionFilter['clone'] })} hint="Alpha-клон бере місії лише до рівня 3 (CCP)." />
            <Select label="Блок варпу" value={f.ewar ?? ''} options={[['', 'Не важливо'], ['warp', 'Лише зі scram/disrupt']]} onChange={(v) => set({ ewar: v === 'warp' ? 'warp' : null })} hint="Показати місії, де NPC можуть не дати вам відварпити." />
          </div>
        )}
        {results.length > 0 ? (
          <ul className="mission-results" aria-label="Знайдені місії">
            {results.slice(0, 60).map((m) => (
              <li key={m.id}><a href={`#/missions/${m.id}`} aria-current={m.id === selected?.id ? 'true' : undefined}>
                <b>{m.name}</b> <span className="dim">{levelText(m)}</span>
                <span className="mr-tags">{m.ewar?.some((e) => WARP_EWAR.has(e)) && <Badge tone="warn">блок варпу</Badge>}{m.omegaOnly && <Badge tone="dim">Omega</Badge>}<Damage v={m.damageDealt} /></span>
              </a></li>
            ))}
            {results.length > 60 && <li className="dim">Ще {results.length - 60}: уточніть пошук.</li>}
          </ul>
        ) : query.trim().length > 1 ? (
          <Empty><p>У базі немає такої місії. База містить лише сторінки EVE University Wiki: див. «База й імпорт».</p></Empty>
        ) : !selected && (
          <div className="mission-picks">
            {pick(favs).length > 0 && <><h3>Обрані</h3><div className="sig-picks">{pick(favs).map((m) => <button key={m.id} type="button" className="chip-btn" onClick={() => open(m.id)}>{m.name} <span className="dim">{levelText(m)}</span></button>)}</div></>}
            {pick(recent).length > 0 && <><h3>Нещодавно</h3><div className="sig-picks">{pick(recent).map((m) => <button key={m.id} type="button" className="chip-btn" onClick={() => open(m.id)}>{m.name} <span className="dim">{levelText(m)}</span></button>)}</div></>}
            {!favs.length && !recent.length && <p className="dim">У базі {fmtQty(db.missions.length)} {plural(db.missions.length, 'місія', 'місії', 'місій')}. Почніть вводити назву або оберіть рівень.</p>}
          </div>
        )}
      </section>
      {selected && <Briefing m={selected} db={db} flying={flying} favourite={favs.includes(selected.id)} />}
    </div>
  );
}

function Briefing({ m, db, flying, favourite }: { m: Mission; db: MissionData; flying: boolean; favourite: boolean }) {
  const me = useActive();
  const runs = useStore(runsStore);
  const imports = useStore(importsStore);
  const corp = useMemo(() => observationsFor(imports, m.id), [imports, m.id]);
  const comb = useLoaded(combatLoader);
  const pd = useStore(pilotDataStore);
  useEffect(() => { void hydrateMissions(); if (me.data?.assets) void loadPilotData().catch(() => undefined); }, [me.data?.assets]);
  const advice = useMemo(() => missionAdvice(m), [m]);
  const warp = m.ewar?.filter((e) => WARP_EWAR.has(e)) ?? [];
  const mine = useMemo(() => groupRuns(runs.filter((r) => r.missionId === m.id), () => m.id)[0] ?? null, [runs, m.id]);
  const cloneNote = m.omegaOnly === null ? 'Рівень невідомий' : !m.omegaOnly ? 'Доступна Alpha й Omega' : me.clone === 'alpha' ? 'Недоступна вашому Alpha-клону' : 'Лише Omega';
  const variants = db.missions.filter((x) => x.name === m.name && x.id !== m.id);
  const fleet = useMemo((): ShipFit[] => (pd && me.data?.assets ? reconstructFleet(me.data.assets.value, pd, pilotName, me.data.assetNames?.value).filter((f) => f.assembled) : []), [pd, me.data?.assets, me.data?.assetNames]);
  const [shipId, setShipId] = useState<number | null>(null);
  const ship = fleet.find((f) => f.itemId === shipId) ?? fleet.find((f) => me.data?.ship && f.typeId === me.data.ship.value.typeId) ?? null;
  const prep = comb.data && ship ? shipPrep(ship, m, comb.data, ownedCounts(fleet)) : null;
  const spec = useMemo(() => ({
    file: `mission-${m.id}`,
    build: () => briefingReport({
      mission: m, advice, access: null,
      ship: ship && prep ? { name: ship.name ? `${ship.hull} «${ship.name}»` : ship.hull, notes: [...prep.weapons.map((w) => `${w.count}× ${w.name}: ${w.loaded ? `заряджено ${w.loaded.name}` : 'не заряджено'}; краще ${w.best.slice(0, 2).map((b) => b.name).join(', ') || '—'}`), ...prep.notes.map((n) => `${n.title}: ${n.text}`)] } : null,
      history: mine, lpRate: null,
    }),
  }), [m, advice, ship, prep, mine]);
  return (
    <article className="mission-brief" aria-label={`Брифінг: ${m.name}`}>
      <RegisterExport spec={spec} />
      <header className="brief-head">
        <div>
          <h2>{m.name}</h2>
          <p className="dim">{levelText(m)} · {CATEGORY_LABELS[m.category]}{m.type ? ` · ${m.type}` : ''}{m.names.ru ? ` · ${m.names.ru}` : ''}</p>
        </div>
        <div className="row">
          <button type="button" className={favourite ? 'btn primary small' : 'btn small'} aria-pressed={favourite} onClick={() => toggleFavourite(m.id)}>{favourite ? '★ В обраних' : '☆ В обрані'}</button>
          <a className="btn small" href={`#/mission-journal/new:${m.id}`}>Записати запуск</a>
        </div>
      </header>
      <dl className="brief-key">
        <div><dt>Мета</dt><dd>{m.objective ?? <span className="dim">невідомо</span>}</dd></div>
        <div><dt>Ворог</dt><dd>{m.enemies.join(', ') || <span className="dim">невідомо</span>}</dd></div>
        <div><dt>Тримати опір до</dt><dd><Damage v={m.damageDealt} /></dd></div>
        <div><dt>Бити</dt><dd><Damage v={m.damageToDeal} /></dd></div>
        <div className={warp.length ? 'alert' : undefined}><dt>Блок варпу</dt><dd>{m.ewar === null ? <span className="dim">невідомо</span> : warp.length ? <b>{warp.map((e) => EWAR_LABELS[e]).join(', ')}</b> : 'не позначено'}</dd></div>
        <div><dt>Інший EWAR</dt><dd>{m.ewar === null ? <span className="dim">невідомо</span> : m.ewar.filter((e) => !WARP_EWAR.has(e)).map((e) => EWAR_LABELS[e]).join(', ') || 'не позначено'}</dd></div>
        <div className={m.omegaOnly && me.clone === 'alpha' ? 'alert' : undefined}><dt>Клон</dt><dd>{cloneNote}</dd></div>
        {m.shipLimits && <div className="alert"><dt>Обмеження кораблів</dt><dd>{m.shipLimits}</dd></div>}
      </dl>
      {m.pockets && (
        <details className="fold" open={flying}>
          <summary><b>Кишені, хвилі й тригери</b> <span className="dim">{m.pockets.length} {plural(m.pockets.length, 'кишеня', 'кишені', 'кишень')}</span></summary>
          {m.pockets.map((p, i) => (
            <div key={i} className="pocket"><h4>{p.title}</h4><ul>{p.notes.map((n, j) => <li key={j} className={cx(n.startsWith('▸') && 'wave', /тригер/i.test(n) && 'trigger', /Warp|scram|disrupt/i.test(n) && 'warp')}>{n.replace(/^▸ /, '')}</li>)}</ul></div>
          ))}
        </details>
      )}
      {m.blitz && <details className="fold"><summary><b>Бліц</b> <span className="dim">як пройти швидше</span></summary><p>{m.blitz}</p></details>}
      {!flying && (
        <>
          <details className="fold" open>
            <summary><b>Підготовка корабля</b> <span className="dim">опір, шкода, EWAR{ship ? `, ${ship.hull}` : ''}</span></summary>
            <ul className="advice">{advice.map((a, i) => <li key={i} className={a.tone}><b>{a.title}.</b> {a.text}</li>)}</ul>
            {m.shipSuggestion && <p><b>Порада джерела:</b> {m.shipSuggestion}</p>}
            {fleet.length > 0 ? (
              <>
                <Select label="Корабель з ангару" value={ship?.itemId ?? 0} options={fleet.map((f) => [f.itemId, f.name ? `${f.hull} «${f.name}»` : f.hull] as [number, string])} onChange={(v) => setShipId(v)} hint="Зібрані кораблі з майна персонажа. Типово той, на якому персонаж зараз." />
                {prep && <ShipPrepView prep={prep} />}
              </>
            ) : (
              <p className="dim">{me.name ? 'Майно персонажа ще не синхронізовано: порада без вашого корабля.' : 'Підключіть персонажа, щоб перевірити свої кораблі.'}</p>
            )}
            {comb.data && m.damageToDeal && <DroneHint c={comb.data} m={m} />}
          </details>
          {mine && (
            <details className="fold">
              <summary><b>Мої результати</b> <span className="dim">{mine.runs} {plural(mine.runs, 'запуск', 'запуски', 'запусків')}</span></summary>
              <dl className="stats">
                <Stat label="Виконано">{mine.completed} з {mine.runs}</Stat>
                <Stat label="Чисто разом"><Isk v={mine.net} /></Stat>
                <Stat label="ISK/год" note={mine.runs < MIN_RUNS_FOR_RANK ? 'замало запусків' : undefined}><Isk v={mine.iskPerHour} /></Stat>
                <Stat label="LP (не ISK)">{fmtQty(mine.lp)}</Stat>
              </dl>
            </details>
          )}
          {corp.length > 0 && (
            <details className="fold" open>
              <summary><b>Дані корпорації</b> <span className="dim">не перевірені, окремо від бази</span></summary>
              <ul>{corp.map((o, i) => (
                <li key={i}><b>{o.source}</b> <span className="dim">({fmtDateTime(o.importedAt)})</span>:{' '}
                  {[o.damageDealt && `шкода NPC ${o.damageDealt.map((d) => DAMAGE_LABELS[d]).join(', ')}`, o.damageToDeal && `бити ${o.damageToDeal.map((d) => DAMAGE_LABELS[d]).join(', ')}`,
                    o.ewar?.length && `EWAR ${o.ewar.map((e) => EWAR_LABELS[e]).join(', ')}`, o.ship && `корабель ${o.ship}`, o.iskPerHour !== null && `${fmtQty(o.iskPerHour)} ISK/год`, o.minutes !== null && `${o.minutes} хв`, o.notes].filter(Boolean).join('; ')}</li>
              ))}</ul>
            </details>
          )}
          {variants.length > 0 && (
            <details className="fold"><summary><b>Інші варіанти</b> <span className="dim">{variants.length}</span></summary>
              <div className="sig-picks">{variants.map((v) => <a key={v.id} className="chip-btn" href={`#/missions/${v.id}`}>{levelText(v)}</a>)}</div>
            </details>
          )}
          <details className="fold">
            <summary><b>Джерела й перевірка</b> <Badge tone={VERIF_TONE[m.verification]}>{VERIFICATION_LABELS[m.verification]}</Badge></summary>
            <ul>{m.sources.map((s, i) => <li key={i}>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.title}</a> : s.title}{s.revision ? `, ревізія ${s.revision}` : ''}, прочитано {s.retrieved}{s.license ? `. ${s.license}` : ''}</li>)}</ul>
            {m.page && <p className="dim">Сторінку востаннє редагували {m.page.edited.slice(0, 10)}.</p>}
            {m.limitations.length > 0 && <ul className="dim">{m.limitations.map((l, i) => <li key={i}>{l}</li>)}</ul>}
            <p className="dim">Нагорода, бонус і LP залежать від агента й системи, тому база їх не зберігає.</p>
          </details>
        </>
      )}
    </article>
  );
}

function ShipPrepView({ prep }: { prep: ReturnType<typeof shipPrep> }) {
  return (
    <div className="ship-prep">
      {prep.weapons.length > 0 && (
        <div className="table-scroll"><table className="grid">
          <thead><tr><th>Зброя</th><th>Заряджено</th><th>Краще для місії</th></tr></thead>
          <tbody>{prep.weapons.map((w) => (
            <tr key={w.id}><td>{w.count}× {w.name}</td><td className={w.loaded && w.loaded.fitness < 0.3 ? 'neg' : undefined}>{w.loaded?.name ?? '—'}</td>
              <td>{w.best.slice(0, 3).map((b) => `${b.name}${b.owned ? ` (є ${fmtQty(b.owned)})` : ''}`).join(', ') || '—'}</td></tr>
          ))}</tbody>
        </table></div>
      )}
      {prep.drones.length > 0 && <p>Дрони в кораблі: {prep.drones.map((d) => `${d.qty}× ${d.name}${d.fitness < 0.5 ? ' (не та шкода)' : ''}`).join(', ')}</p>}
      <ul className="advice">{prep.notes.map((n, i) => <li key={i} className={n.tone}><b>{n.title}.</b> {n.text}</li>)}</ul>
    </div>
  );
}

function DroneHint({ c, m }: { c: CombatData; m: Mission }) {
  const list = dronesFor(m.damageToDeal ?? [], c).slice(0, 6);
  if (!list.length) return null;
  return <p className="dim">Дрони з потрібною шкодою: {list.map((d) => `${d.name} (${damageText(d.damage)})`).join(', ')}.</p>;
}

// ---------- journal

const DT = (ms: number | null) => (ms === null ? '' : new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16));
const fromDT = (s: string): number | null => (s ? Date.parse(s) || null : null);
const newRunId = () => `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function Money({ label, value, onChange, hint }: { label: string; value: number | null; onChange: (v: number | null) => void; hint?: string }) {
  const [text, setText] = useState(value === null ? '' : String(value));
  useEffect(() => setText(value === null ? '' : String(value)), [value]);
  const bad = text.trim() !== '' && parseNumber(text) === null;
  return (
    <label className={cx('field', bad && 'invalid')}>
      <span>{label}</span>
      <span className="input"><input inputMode="decimal" aria-label={label} value={text} placeholder="невідомо" onChange={(e) => setText(e.target.value)} onBlur={() => { const n = text.trim() ? parseNumber(text) : null; if (!bad) onChange(n !== null && n >= 0 ? n : null); }} /><em>ISK</em></span>
      {hint && <small className="hint">{hint}</small>}
      {bad && <small className="hint neg">Введіть число або залиште порожнім.</small>}
    </label>
  );
}

export function MissionJournal({ arg }: { arg: string }) {
  const runs = useStore(runsStore);
  const db = useLoaded(missionsLoader);
  const me = useActive();
  const [editing, setEditing] = useState<MissionRun | null>(null);
  const [remove, setRemove] = useState<MissionRun | null>(null);
  const now = useStore(clock);
  useEffect(() => { void hydrateMissions(); }, []);
  const handled = useRef('');
  useEffect(() => {
    // "new:<mission id>" from a briefing opens the form once; the address is left as it is, because changing it
    // would remount the page and lose the form.
    if (!arg.startsWith('new') || handled.current === arg || (arg.length > 4 && !db.data)) return;
    handled.current = arg;
    const m = db.data?.byId.get(arg.slice(4));
    const ship = me.data?.ship?.value;
    setEditing({ ...emptyRun(newRunId(), Date.now()), characterId: me.id, missionId: m?.id ?? null, missionName: m?.name ?? '', level: m?.level ?? null, ship: ship ? pilotName(ship.typeId) : '' });
  }, [arg, db.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const sorted = [...runs].sort((a, b) => b.startedAt - a.startedAt);
  const save = (r: MissionRun) => {
    const err = runError(r);
    if (err) return toast(err, 'error');
    runsStore.set((l) => (l.some((x) => x.id === r.id) ? l.map((x) => (x.id === r.id ? r : x)) : [r, ...l]));
    setEditing(null);
    if (arg) location.hash = '#/mission-journal';
    toast('Запуск збережено.');
  };
  const groups = useMemo(() => allGroups(runs, db.data), [runs, db.data]);
  const spec = useMemo(() => (runs.length ? { file: 'mission-journal', build: () => journalReport(sorted, groups) } : null), [runs, groups]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <PageHeader icon="mission-journal" title="Журнал місій" lead="ESI не показує місії, тож запуски записуєте ви. Нагороду й баунті можна підтягнути з гаманця: тоді вони підтверджені й не рахуються двічі."
        actions={<button type="button" className="btn primary" onClick={() => setEditing({ ...emptyRun(newRunId(), Date.now()), characterId: me.id })}>Новий запуск</button>} />
      <RegisterExport spec={spec} />
      {editing && <RunForm run={editing} db={db.data} journal={me.data?.journal?.value ?? null} runs={runs} onSave={save} onCancel={() => setEditing(null)} />}
      {!runs.length && !editing ? (
        <Panel><Empty icon="mission-journal" title="Ще немає жодного запуску" action={<a className="btn primary" href="#/missions">Знайти місію</a>}><p>Відкрийте брифінг місії й натисніть «Записати запуск», або створіть запуск тут.</p></Empty></Panel>
      ) : runs.length > 0 && (
        <Panel icon="mission-journal" title={`Запуски: ${runs.length}`}>
          <div className="table-scroll"><table className="grid">
            <thead><tr><th>Місія</th><th>Корабель</th><th>Результат</th><th>Коли</th><th>Хв</th><th>Отримано</th><th>Не продано</th><th>Витрати</th><th>Чисто</th><th>ISK/год</th><th>LP</th><th>Довіра</th><th /></tr></thead>
            <tbody>{sorted.map((r) => {
              const x = runResult(r);
              return (
                <tr key={r.id}>
                  <td>{r.missionId ? <a href={`#/missions/${r.missionId}`}>{r.missionName}</a> : r.missionName}{r.level ? <span className="dim"> L{r.level}</span> : null}</td>
                  <td>{r.ship || '—'}{r.shipLost && <Badge tone="bad">втрачено</Badge>}</td>
                  <td>{OUTCOME_LABELS[r.outcome]}</td>
                  <td>{fmtDateTime(r.startedAt)}</td>
                  <td className="num">{x.minutes === null ? (r.outcome === 'running' ? fmtAge(now - r.startedAt) : '—') : Math.round(x.minutes)}</td>
                  <td><Isk v={x.realized} /></td><td><Isk v={x.unrealized} /></td><td><Isk v={x.expenses + x.losses} /></td>
                  <td className={x.net < 0 ? 'neg' : undefined}><Isk v={x.net} /></td><td><Isk v={x.iskPerHour} /></td><td className="num">{x.lp ? fmtQty(x.lp) : '—'}</td>
                  <td><span title={x.notes.join(' ')}><ConfBadge c={x.confidence} /></span></td>
                  <td><div className="actions"><button type="button" className="btn small" onClick={() => setEditing(r)}>Змінити</button><button type="button" className="btn small" onClick={() => setRemove(r)}>Видалити</button></div></td>
                </tr>
              );
            })}</tbody>
          </table></div>
          <p className="dim">LP не входять у суми: це потенційна вартість до обміну й продажу. «Не продано» — ваша оцінка здобичі, що ще лежить у ангарі.</p>
        </Panel>
      )}
      {remove && <Confirm title="Видалити запуск?" confirm="Видалити" danger onClose={() => setRemove(null)} onConfirm={() => { runsStore.set((l) => l.filter((x) => x.id !== remove.id)); setRemove(null); }}><p>{remove.missionName}, {fmtDateTime(remove.startedAt)}. Відновити можна лише з резервної копії.</p></Confirm>}
    </>
  );
}

function RunForm({ run, db, journal, runs, onSave, onCancel }: { run: MissionRun; db: MissionData | null; journal: import('../../core/capsuleer').WalletEntry[] | null; runs: MissionRun[]; onSave: (r: MissionRun) => void; onCancel: () => void }) {
  const [r, setR] = useState(run);
  useEffect(() => setR(run), [run]);
  const set = (p: Partial<MissionRun>) => setR((x) => ({ ...x, ...p }));
  const amt = (k: 'reward' | 'bonus' | 'bounties') => (v: number | null) => set({ [k]: typed(v) } as Partial<MissionRun>);
  const [q, setQ] = useState('');
  const found = db && q.trim().length > 1 ? searchMissions(db.missions, { ...DEFAULT_MISSION_FILTER, query: q }).slice(0, 8) : [];
  const sugg = journal ? suggestWallet(r, journal, runs) : [];
  const res = runResult(r);
  const linked = (a: Amount) => (a.refs.length ? ` (гаманець: ${a.refs.length} ${plural(a.refs.length, 'запис', 'записи', 'записів')})` : '');
  return (
    <Panel icon="mission-journal" title={runs.some((x) => x.id === r.id) ? 'Змінити запуск' : 'Новий запуск'}>
      <div className="fields">
        <label className="field"><span>Місія</span><span className="input"><input aria-label="Місія" value={r.missionName} onChange={(e) => { set({ missionName: e.target.value, missionId: null }); setQ(e.target.value); }} placeholder="Назва місії" /></span>
          {r.missionId && <small className="hint">З бази: <a href={`#/missions/${r.missionId}`}>брифінг</a></small>}</label>
        <Select label="Рівень" value={r.level ?? 0} options={[[0, 'невідомо'], [1, 'L1'], [2, 'L2'], [3, 'L3'], [4, 'L4'], [5, 'L5']]} onChange={(v) => set({ level: v || null })} hint="Рівень агента, що дав місію." />
        <Select label="Результат" value={r.outcome} options={Object.entries(OUTCOME_LABELS) as [RunOutcome, string][]} onChange={(outcome) => set({ outcome, completedAt: outcome === 'running' ? null : r.completedAt ?? Date.now() })} hint="Чим закінчився запуск." />
        <label className="field"><span>Корабель</span><span className="input"><input aria-label="Корабель" value={r.ship} onChange={(e) => set({ ship: e.target.value })} placeholder="Наприклад, Drake" /></span></label>
        <label className="field"><span>Початок</span><span className="input"><input aria-label="Початок" type="datetime-local" value={DT(r.startedAt)} onChange={(e) => set({ startedAt: fromDT(e.target.value) ?? r.startedAt })} /></span></label>
        <label className="field"><span>Кінець</span><span className="input"><input aria-label="Кінець" type="datetime-local" value={DT(r.completedAt)} onChange={(e) => set({ completedAt: fromDT(e.target.value) })} /></span></label>
        <label className="field"><span>Дорога й підготовка, хв</span><span className="input"><input aria-label="Дорога й підготовка, хв" inputMode="numeric" value={r.overheadMinutes || ''} onChange={(e) => set({ overheadMinutes: Math.max(0, Number(e.target.value) || 0) })} /></span><small className="hint">Політ до агента й назад, ремонт, закупівля. Рахується лише в другій ISK/год.</small></label>
      </div>
      {found.length > 0 && !r.missionId && <div className="sig-picks">{found.map((m) => <button key={m.id} type="button" className="chip-btn" onClick={() => { set({ missionId: m.id, missionName: m.name, level: m.level }); setQ(''); }}>{m.name} <span className="dim">{levelText(m)}</span></button>)}</div>}
      <h3>Гроші</h3>
      <div className="fields">
        <Money label={`Нагорода${linked(r.reward)}`} value={r.reward.value} onChange={amt('reward')} />
        <Money label={`Бонус за час${linked(r.bonus)}`} value={r.bonus.value} onChange={amt('bonus')} />
        <Money label={`Баунті${linked(r.bounties)}`} value={r.bounties.value} onChange={amt('bounties')} hint="Приходять пакетами раз на 20 хв." />
        <label className="field"><span>LP</span><span className="input"><input aria-label="LP" inputMode="numeric" value={r.lp ?? ''} onChange={(e) => set({ lp: e.target.value ? Math.max(0, Number(e.target.value) || 0) : null })} placeholder="невідомо" /></span><small className="hint">Не ISK: у дохід не входять.</small></label>
        <Money label="Здобич: оцінка" value={r.lootEstimate} onChange={(lootEstimate) => set({ lootEstimate })} hint="Що лежить у ангарі, за вашою оцінкою (є «Оцінка здобичі» в Розвідці)." />
        <Money label="Здобич: продано за" value={r.lootSold} onChange={(lootSold) => set({ lootSold })} hint="Після продажу оцінка більше не рахується." />
        <Money label="Сальваж: оцінка" value={r.salvageEstimate} onChange={(salvageEstimate) => set({ salvageEstimate })} />
        <Money label="Сальваж: продано за" value={r.salvageSold} onChange={(salvageSold) => set({ salvageSold })} />
        <Money label="Витрати" value={r.expenses} onChange={(expenses) => set({ expenses })} hint="Боєприпаси, дрони, ремонт." />
      </div>
      <label className="check"><input type="checkbox" checked={r.shipLost} onChange={(e) => set({ shipLost: e.target.checked })} /> Корабель втрачено</label>
      {r.shipLost && <div className="fields"><Money label="Вартість втрати" value={r.lossValue} onChange={(lossValue) => set({ lossValue })} hint="Корабель і фіт мінус страховка." /></div>}
      {sugg.length > 0 && (
        <div className="notice info">
          <b>Знайдено в гаманці за час запуску:</b>
          <ul>{sugg.map((s) => <li key={s.field}>{s.field === 'reward' ? 'Нагорода' : s.field === 'bonus' ? 'Бонус' : 'Баунті'}: <Isk v={s.total} /> <ConfBadge c={s.confidence} /> <span className="dim">{s.why}</span> <button type="button" className="btn small" onClick={() => setR((x) => linkWallet(x, s.field, s.entries))}>Взяти з гаманця</button></li>)}</ul>
        </div>
      )}
      <label className="field"><span>Нотатки</span><textarea rows={3} value={r.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
      <label className="field"><span>Фіт (EFT, необов'язково)</span><textarea rows={3} value={r.fit} onChange={(e) => set({ fit: e.target.value })} /></label>
      <dl className="stats">
        <Stat label="Чисто"><Isk v={res.net} /></Stat>
        <Stat label="ISK/год"><Isk v={res.iskPerHour} /></Stat>
        <Stat label="З дорогою"><Isk v={res.iskPerHourTotal} /></Stat>
        <Stat label="Довіра"><ConfBadge c={res.confidence} /></Stat>
      </dl>
      {res.notes.length > 0 && <ul className="dim">{res.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      <div className="row"><button type="button" className="btn primary" onClick={() => onSave(r)}>Зберегти</button><button type="button" className="btn" onClick={onCancel}>Скасувати</button></div>
    </Panel>
  );
}

// ---------- personal analytics

function allGroups(runs: readonly MissionRun[], db: MissionData | null) {
  const faction = (r: MissionRun) => (r.missionId ? db?.byId.get(r.missionId)?.enemies[0] ?? null : null);
  return {
    byMission: groupRuns(runs, (r) => `${r.missionName}${r.level ? ` L${r.level}` : ''}`),
    byShip: groupRuns(runs, (r) => r.ship || null),
    byLevel: groupRuns(runs, (r) => (r.level ? `Рівень ${r.level}` : null)),
    byFaction: groupRuns(runs, faction),
    byMonth: groupRuns(runs, (r) => new Date(r.startedAt).toISOString().slice(0, 7)),
  };
}

function GroupTable({ title, rows, sort }: { title: string; rows: GroupStats[]; sort: (a: GroupStats, b: GroupStats) => number }) {
  if (!rows.length) return null;
  return (
    <Panel title={title}>
      <div className="table-scroll"><table className="grid">
        <thead><tr><th>Група</th><th>Запусків</th><th>Виконано</th><th>Провали</th><th>Втрати</th><th>Чисто</th><th>ISK/год</th><th>Сер. чисто</th><th>Найшвидше, хв</th><th>Витрати</th><th>LP</th></tr></thead>
        <tbody>{[...rows].sort(sort).map((g) => (
          <tr key={g.key} className={g.runs < MIN_RUNS_FOR_RANK ? 'thin' : undefined}>
            <td>{g.key}{g.runs < MIN_RUNS_FOR_RANK && <span className="dim" title="Рейтинг з менш ніж 3 запусків не показовий"> *</span>}</td>
            <td className="num">{g.runs}</td><td className="num">{g.completed}</td><td className="num">{g.failed || '—'}</td><td className="num">{g.losses || '—'}</td>
            <td className={g.net < 0 ? 'neg' : undefined}><Isk v={g.net} /></td><td><Isk v={g.iskPerHour} /></td><td><Isk v={g.avgNet} /></td>
            <td className="num">{g.fastest === null ? '—' : Math.round(g.fastest)}</td><td><Isk v={g.expenses} /></td><td className="num">{g.lp ? fmtQty(g.lp) : '—'}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </Panel>
  );
}

export function MissionStats() {
  const runs = useStore(runsStore);
  const db = useLoaded(missionsLoader);
  useEffect(() => { void hydrateMissions(); }, []);
  const g = useMemo(() => allGroups(runs, db.data), [runs, db.data]);
  const finished = runs.filter((r) => r.outcome !== 'running');
  const ranked = g.byMission.filter((x) => x.runs >= MIN_RUNS_FOR_RANK && x.iskPerHour !== null).sort((a, b) => b.iskPerHour! - a.iskPerHour!);
  const spec = useMemo(() => (runs.length ? { file: 'mission-stats', build: () => journalReport(runs, g) } : null), [runs, g]);
  const byHour = (a: GroupStats, b: GroupStats) => (b.iskPerHour ?? -Infinity) - (a.iskPerHour ?? -Infinity);
  return (
    <>
      <PageHeader icon="mission-stats" title="Моя статистика місій" lead="Лише ваші записані запуски. Рейтинг з менш ніж 3 запусків позначено зірочкою: він ще не показовий." />
      <RegisterExport spec={spec} />
      {!finished.length ? (
        <Panel><Empty icon="mission-stats" title="Ще немає завершених запусків" action={<a className="btn primary" href="#/mission-journal">Відкрити журнал</a>}><p>Статистика будується з журналу місій. Теоретичних рейтингів тут немає.</p></Empty></Panel>
      ) : (
        <>
          <div className="metrics">
            <Metric icon="mission-journal" label="Завершено запусків">{finished.length}</Metric>
            <Metric icon="income" label="Чисто разом" note="без LP"><Isk v={sumIsk(finished.map((r) => runResult(r).net))} /></Metric>
            <Metric icon="bolt" label="Найкраща ISK/год" note={ranked[0] ? ranked[0].key : `треба ${MIN_RUNS_FOR_RANK}+ запуски однієї місії`}>{ranked[0] ? <Isk v={ranked[0].iskPerHour} /> : '—'}</Metric>
            <Metric icon="warn" label="Втрачено кораблів" tone={finished.some((r) => r.shipLost) ? 'neg' : undefined}>{finished.filter((r) => r.shipLost).length}</Metric>
          </div>
          <GroupTable title="Місії: за ISK/год" rows={g.byMission} sort={byHour} />
          <GroupTable title="Кораблі" rows={g.byShip} sort={byHour} />
          <GroupTable title="Фракція ворога" rows={g.byFaction} sort={byHour} />
          <GroupTable title="Рівень" rows={g.byLevel} sort={(a, b) => a.key.localeCompare(b.key)} />
          <GroupTable title="Помісячно" rows={g.byMonth} sort={(a, b) => b.key.localeCompare(a.key)} />
          <GroupTable title="Найбільші витрати" rows={g.byMission.filter((x) => x.expenses > 0)} sort={(a, b) => b.expenses - a.expenses} />
          <GroupTable title="Провали й втрати" rows={g.byMission.filter((x) => x.failed || x.losses)} sort={(a, b) => b.losses - a.losses || b.failed - a.failed} />
        </>
      )}
    </>
  );
}

// ---------- agents

const agentFilterStore = localStore<AgentFilter>('nexora.agents.filter', (v) => ({ ...DEFAULT_AGENT_FILTER, ...(v && typeof v === 'object' ? v : {}), query: '' }) as AgentFilter);
const DIVISIONS: [string, string][] = [['', 'Усі'], ['Security', 'Безпека'], ['Distribution', 'Доставка'], ['Mining', 'Видобуток'], ['R&D', 'Дослідження']];
const ACCESS_TONE: Record<AccessStatus, 'ok' | 'warn' | 'bad' | 'dim'> = { open: 'ok', standing: 'warn', blocked: 'bad', clone: 'warn', unknown: 'dim' };

export function Agents() {
  const { data, error, retry } = useLoaded(agentsLoader);
  return (
    <>
      <PageHeader icon="agents" title="Агенти" lead="Усі агенти з даних CCP: де сидять, якого рівня й відділу. Доступність рахується з репутації вашого персонажа." />
      {!data ? <Loading what="довідник агентів" error={error} retry={retry} /> : <AgentDirectory d={data} />}
    </>
  );
}

function AgentDirectory({ d }: { d: AgentData }) {
  const [query, setQuery] = useState('');
  const f = useStore(agentFilterStore);
  const me = useActive();
  const standings = me.data?.standings?.value ?? null;
  const set = (p: Partial<AgentFilter>) => agentFilterStore.set({ ...f, ...p });
  const { rows, total } = useMemo(() => findAgents(d, { ...f, query }, 150), [d, f, query]);
  const factions = useMemo(() => [...d.factions].filter(([id]) => [...d.corporations.values()].some((c) => c.factionId === id)).sort((a, b) => a[1].localeCompare(b[1])), [d]);
  return (
    <>
      <Panel>
        <div className="fields">
          <label className="field"><span>Пошук</span><span className="input"><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Ім'я, корпорація, система, регіон" /></span></label>
          <Select label="Рівень" value={f.level ?? 0} options={[[0, 'Усі'], [1, 'L1'], [2, 'L2'], [3, 'L3'], [4, 'L4'], [5, 'L5']]} onChange={(v) => set({ level: v || null })} hint="Рівень агента: від нього залежать складність і потрібна репутація." />
          <Select label="Відділ" value={f.division ?? ''} options={DIVISIONS} onChange={(v) => set({ division: v || null })} hint="Безпека дає бойові місії, Доставка кур'єрські, Видобуток шахтарські." />
          <Select label="Фракція" value={f.factionId ?? 0} options={[[0, 'Усі'], ...factions] as [number, string][]} onChange={(v) => set({ factionId: v || null })} hint="Фракція корпорації агента." />
          <Select label="Безпека" value={f.sec ?? ''} options={[['', 'Будь-яка'], ['high', 'Highsec'], ['low', 'Lowsec'], ['null', 'Nullsec']]} onChange={(v) => set({ sec: (v || null) as AgentFilter['sec'] })} hint="Безпека системи агента, як її показує гра." />
        </div>
        <label className="check"><input type="checkbox" checked={f.missionGiversOnly} onChange={(e) => set({ missionGiversOnly: e.target.checked })} /> Лише ті, хто дає місії гравцям</label>
        <p className="dim">{fmtQty(total)} {plural(total, 'агент', 'агенти', 'агентів')}{total > rows.length ? `, показано ${rows.length}` : ''}. Дані SDE {d.build}.
          {me.name ? (standings ? ` Доступність для ${me.name}.` : ` ${me.name}: репутацію не отримано, потрібен дозвіл «Репутація».`) : ' Підключіть персонажа, щоб бачити доступність.'}</p>
      </Panel>
      <Panel>
        <div className="table-scroll"><table className="grid agents-table">
          <thead><tr><th>Агент</th><th>Рівень</th><th>Відділ</th><th>Корпорація</th><th>Система</th><th>Безпека</th><th>Станція</th><th>Доступ</th></tr></thead>
          <tbody>{rows.map((a) => <AgentRow key={a.id} a={a} standings={standings} clone={me.clone} known={!!me.name} />)}</tbody>
        </table></div>
        <p className="dim">Правила доступу: <a href={ACCESS_SOURCES[0].url} target="_blank" rel="noreferrer">{ACCESS_SOURCES[0].title}</a>, <a href={ACCESS_SOURCES[1].url} target="_blank" rel="noreferrer">{ACCESS_SOURCES[1].title}</a>. Стан клону вказуєте ви: ESI його не повідомляє.</p>
      </Panel>
    </>
  );
}

function AgentRow({ a, standings, clone, known }: { a: AgentView; standings: { fromId: number; fromType: string; standing: number }[] | null; clone: 'alpha' | 'omega' | null; known: boolean }) {
  const acc = known ? agentAccess(a, standings, clone) : null;
  const sec = a.security === null ? null : displaySecurity(a.security);
  return (
    <tr>
      <td>{a.name}{a.locator && <span className="dim" title="Агент-локатор"> ⌖</span>}<br /><small className="dim">{a.type}</small></td>
      <td className="num">{a.level}</td>
      <td>{a.division ?? '—'}</td>
      <td>{a.corporation}<br /><small className="dim">{a.faction ?? ''}</small></td>
      <td>{a.system ?? '—'}<br /><small className="dim">{a.region ?? ''}</small></td>
      <td className={cx('num', a.security !== null && `sec-${secBand(a.security)}`)}>{sec === null ? '—' : sec.toFixed(1)}</td>
      <td className="wrap">{a.station ?? 'у космосі'}</td>
      <td>{acc ? <span title={acc.notes.join(' ')}><Badge tone={ACCESS_TONE[acc.status]}>{ACCESS_LABELS[acc.status]}</Badge>{acc.required !== null && acc.effective !== null && <small className="dim"> {acc.effective.toFixed(2)} / {acc.required.toFixed(2)}</small>}</span> : '—'}</td>
    </tr>
  );
}

// ---------- LP store

export function LpStore() {
  const ag = useLoaded(agentsLoader);
  const offers = useStore(offersStore);
  const err = useStore(offersError);
  const prices = useStore(marketStore);
  const b = useStore(batch);
  const s = useStore(tradeSettingsStore);
  const [corp, setCorp] = useState<number>(0);
  const [sale, setSale] = useState<LpSale>('sell-order');
  const [loading, setLoading] = useState(false);
  const corps = useMemo(() => (ag.data ? [...ag.data.corporations].sort((x, y) => x[1].name.localeCompare(y[1].name)).map(([id, c]) => [id, c.name] as [number, string]) : []), [ag.data]);
  const state = corp ? offers.get(corp) : undefined;
  const now = Date.now();
  const priceOf = (id: number): LpPrice | undefined => {
    const p = prices.get(id);
    if (!p) return undefined;
    const days = p.history?.days ?? [];
    const cut = new Date(now - 30 * 86_400_000).toISOString().slice(0, 10);
    const vol = days.filter((d) => d.date >= cut).reduce((a, d) => a + d.volume, 0) / 30;
    return { sell: p.book.book.sells[0]?.[0] ?? null, buy: p.book.book.buys[0]?.[0] ?? null, dailyVolume: p.history ? vol : null };
  };
  const values = useMemo(() => (state ? valueOffers(state.offers, priceOf, s.fees, sale) : []), [state, prices, s.fees, sale]); // eslint-disable-line react-hooks/exhaustive-deps
  const rate = lpRate(values);
  const load = async () => {
    if (!corp) return;
    setLoading(true);
    try {
      const st = await loadOffers(corp);
      const ids = [...new Set(st.offers.flatMap((o) => [o.typeId, ...o.required.map((r) => r.typeId)]))];
      await loadPrices(ids, 'missions');
    } catch { /* shown below */ } finally { setLoading(false); }
  };
  const name = (id: number) => pilotName(id);
  return (
    <>
      <PageHeader icon="lp-store" title="Магазин LP" lead={`Скільки може коштувати 1 LP корпорації за поточними ордерами в ${currentHub().short}. Це потенційна вартість: LP стануть ISK лише після обміну й продажу.`} />
      {!ag.data ? <Loading what="список корпорацій" error={ag.error} retry={ag.retry} /> : (
        <Panel>
          <div className="fields">
            <Select label="Корпорація" value={corp} options={[[0, 'Оберіть корпорацію'], ...corps]} onChange={setCorp} hint="Корпорація, чиї LP ви заробляєте в місіях." />
            <Segmented label="Як продавати" value={sale} options={[['sell-order', 'Ордером на продаж'], ['instant', 'Одразу покупцям']]} onChange={setSale} />
          </div>
          <div className="row"><button type="button" className="btn primary" disabled={!corp || loading || b.running} onClick={() => void load()}>{loading ? 'Завантажуємо…' : 'Завантажити пропозиції й ціни'}</button></div>
          {err && <p className="notice danger">{err}</p>}
        </Panel>
      )}
      {state && (
        <Panel title={`Пропозиції: ${state.offers.length}`} side={<span className="dim">ESI, отримано {fmtAge(now - state.fetchedAt)}</span>}>
          {!state.offers.length ? <Empty><p>У цієї корпорації немає магазину LP.</p></Empty> : (
            <>
              <dl className="stats">
                <Stat label="Орієнтир за 1 LP" note="медіана 5 найкращих, що ринок прийме за день">{rate === null ? '—' : <Isk v={Math.round(rate)} />}</Stat>
                <Stat label="Податок / брокер" note="з торгового профілю">{s.fees.salesTax}% / {sale === 'sell-order' ? `${s.fees.sellBroker}%` : '—'}</Stat>
              </dl>
              <div className="table-scroll"><table className="grid">
                <thead><tr><th>Предмет</th><th>LP</th><th>ISK</th><th>Інші предмети</th><th>Виручка</th><th>Прибуток</th><th>ISK/LP</th><th>Днів обсягу</th></tr></thead>
                <tbody>{values.slice(0, 80).map((v) => (
                  <tr key={v.offer.offerId}>
                    <td>{v.offer.quantity > 1 ? `${fmtQty(v.offer.quantity)}× ` : ''}{name(v.offer.typeId)}</td>
                    <td className="num">{fmtQty(v.offer.lp)}</td><td><Isk v={v.offer.isk} /></td>
                    <td className="wrap">{v.offer.required.map((r) => `${fmtQty(r.quantity)}× ${name(r.typeId)}`).join(', ') || '—'}</td>
                    <td><Isk v={v.proceeds} /></td><td className={v.profit !== null && v.profit < 0 ? 'neg' : undefined}><Isk v={v.profit} /></td>
                    <td className="num" title={v.missing.join(', ')}>{v.iskPerLp === null ? <span className="dim">—</span> : Math.round(v.iskPerLp)}</td>
                    <td className={cx('num', v.daysOfVolume !== null && v.daysOfVolume > 1 && 'neg')}>{v.daysOfVolume === null ? '—' : v.daysOfVolume < 0.1 ? '<0,1' : v.daysOfVolume.toFixed(1)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
              <p className="dim">Ціни: найкращий ордер у хабі. «Днів обсягу» — скільки днів торгів хабу займе продаж цієї кількості: понад 1 означає, що продати швидко не вийде; «—» означає, що історію торгів ще не завантажено, і така пропозиція не входить в орієнтир.</p>
            </>
          )}
        </Panel>
      )}
    </>
  );
}

// ---------- coverage, sources and corporation import

export function MissionDataPage() {
  const { data, error, retry } = useLoaded(missionsLoader);
  return (
    <>
      <PageHeader icon="mission-data" title="База місій і імпорт" lead="Що є в базі, звідки воно, наскільки свіже. Сюди ж імпортуються дані корпорації: вони зберігаються окремо від бази." />
      {!data ? <Loading what="базу місій" error={error} retry={retry} /> : <><Coverage db={data} /><Importer db={data} /></>}
    </>
  );
}

function Coverage({ db }: { db: MissionData }) {
  const c = useMemo(() => coverage(db.missions), [db]);
  const pct = (n: number) => `${Math.round((n / Math.max(1, c.total)) * 100)}%`;
  const row = (label: string, n: number): ReactNode => <tr key={label}><td>{label}</td><td className="num">{fmtQty(n)}</td><td className="num">{pct(n)}</td></tr>;
  return (
    <div className="split">
      <Panel icon="mission-data" title={`У базі ${fmtQty(c.total)} ${plural(c.total, 'місія', 'місії', 'місій')}`}>
        <div className="table-scroll"><table className="grid">
          <thead><tr><th>Що відомо</th><th>Місій</th><th>Частка</th></tr></thead>
          <tbody>
            {row('Ворог', c.known.enemies)}
            {row('Шкода NPC', c.known.damageDealt)}
            {row('Шкода по NPC', c.known.damageToDeal)}
            {row('EWAR', c.known.ewar)}
            {row('Мета', c.known.objective)}
            {row('Кишені й хвилі', c.known.pockets)}
          </tbody>
        </table></div>
        <div className="table-scroll"><table className="grid">
          <thead><tr><th>Категорія</th><th>Місій</th></tr></thead>
          <tbody>{Object.entries(c.byCategory).map(([k, n]) => <tr key={k}><td>{CATEGORY_LABELS[k as MissionCategory]}</td><td className="num">{n}</td></tr>)}
            {Object.entries(c.byLevel).sort().map(([k, n]) => <tr key={`l${k}`}><td>Рівень {k}</td><td className="num">{n}</td></tr>)}</tbody>
        </table></div>
        <p className="dim">Це не всі місії гри: лише ті, що мають сторінку на EVE University Wiki. Повного переліку місій CCP не публікує, тому повноту бази перевірити неможливо.</p>
      </Panel>
      <Panel title="Джерела й ліцензії">
        <ul>{db.sources.map((s) => <li key={s.id}>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.title}</a> : s.title}{s.revision ? ` (${s.revision})` : ''}: прочитано {s.retrieved}. <span className="dim">{s.license}</span></li>)}</ul>
        <dl className="stats">
          <Stat label="Зібрано">{db.builtAt.slice(0, 10)}</Stat>
          {Object.entries(c.verification).filter(([, n]) => n).map(([k, n]) => <Stat key={k} label={VERIFICATION_LABELS[k as keyof typeof VERIFICATION_LABELS]}>{fmtQty(n)}</Stat>)}
        </dl>
        <p className="dim">«З джерела» означає, що факт узято з однієї сторінки вікі й з грою не звірено. Тексти брифінгів CCP у базу не копіюються. Тип шкоди часто взято з типового для фракції: про це сказано в картці місії.</p>
        <p className="dim">Оновлення бази: <code>npm run missions</code> (читає вікі через її відкритий API, 50 сторінок на запит, раз на секунду).</p>
      </Panel>
    </div>
  );
}

function Importer({ db }: { db: MissionData }) {
  return <ImporterBody db={db} />;
}

function ImporterBody({ db }: { db: MissionData }) {
  const imports = useStore(importsStore);
  const [table, setTable] = useState<string[][] | null>(null);
  const [file, setFile] = useState('');
  const [source, setSource] = useState('');
  const [mapping, setMapping] = useState<(ImportField | null)[]>([]);
  const [undo, setUndo] = useState<ImportBatch | null>(null);
  useEffect(() => { void hydrateMissions(); }, []);
  const preview = useMemo(() => (table ? previewImport(table, mapping, db.missions) : null), [table, mapping, db]);
  const read = async (f: File) => {
    try {
      const text = await f.text();
      const t = /\.json$/i.test(f.name) ? parseJsonTable(text) : parseCsv(text);
      if (t.length < 2) throw new Error('У файлі немає рядків з даними.');
      setTable(t);
      setFile(f.name);
      setMapping(guessMapping(t[0]!));
    } catch (e) {
      toast(`Не вдалося прочитати файл: ${e instanceof Error ? e.message : String(e)}`, 'error');
    }
  };
  const commit = () => {
    if (!preview || !source.trim()) return;
    const batchRec: ImportBatch = { id: `imp-${Date.now().toString(36)}`, source: source.trim(), file, importedAt: Date.now(), observations: preview.observations };
    importsStore.set((l) => [batchRec, ...l]);
    setTable(null);
    toast(`Імпортовано ${preview.observations.length} рядків від «${batchRec.source}».`);
  };
  return (
    <Panel icon="mission-data" title="Імпорт даних корпорації">
      <p>CSV, JSON або таблиця, збережена як CSV. Рядки стануть спостереженнями корпорації: вони видні в брифінгу окремо й нічого в базі не змінюють. Кожен імпорт можна видалити цілком.</p>
      <label className="field"><span>Файл</span><input type="file" accept=".csv,.tsv,.txt,.json" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = ''; }} /></label>
      {table && preview && (
        <>
          <label className="field"><span>Джерело (назва корпорації чи таблиці)</span><span className="input"><input value={source} onChange={(e) => setSource(e.target.value)} placeholder="Обов'язково" /></span></label>
          <h3>Колонки</h3>
          <div className="fields">
            {table[0]!.map((h, i) => (
              <Select key={i} label={h || `Колонка ${i + 1}`} value={mapping[i] ?? ''} options={[['', 'Не брати'], ...IMPORT_FIELDS.map((f) => [f, FIELD_LABELS[f]] as [string, string])]} onChange={(v) => setMapping((m) => { const n = [...m]; n[i] = (v || null) as ImportField | null; return n; })} hint="Що означає ця колонка." />
            ))}
          </div>
          <dl className="stats">
            <Stat label="Рядків буде імпортовано">{preview.observations.length}</Stat>
            <Stat label="Знайдено в базі">{preview.observations.filter((o) => o.missionId).length}</Stat>
            <Stat label="Повтори">{preview.duplicates}</Stat>
            <Stat label="Розбіжності з базою">{preview.conflicts.length}</Stat>
          </dl>
          {preview.problems.length > 0 && <details className="fold" open={preview.problems.some((p) => p.level === 'error')}><summary><b>Зауваження</b> <span className="dim">{preview.problems.length}</span></summary><ul>{preview.problems.slice(0, 100).map((p, i) => <li key={i} className={p.level === 'error' ? 'neg' : undefined}>Рядок {p.row}: {p.text}</li>)}</ul></details>}
          {preview.conflicts.length > 0 && (
            <details className="fold" open><summary><b>Розбіжності</b> <span className="dim">дані корпорації не замінять базу, обидва значення буде видно</span></summary>
              <div className="table-scroll"><table className="grid"><thead><tr><th>Рядок</th><th>Місія</th><th>Поле</th><th>Корпорація</th><th>База</th></tr></thead>
                <tbody>{preview.conflicts.map((c, i) => <tr key={i}><td className="num">{c.row}</td><td>{db.byId.get(c.missionId)?.name}</td><td>{c.field}</td><td>{c.corp}</td><td>{c.database}</td></tr>)}</tbody></table></div>
            </details>
          )}
          <div className="row"><button type="button" className="btn primary" disabled={!source.trim() || !preview.observations.length} onClick={commit}>Імпортувати</button><button type="button" className="btn" onClick={() => setTable(null)}>Скасувати</button></div>
        </>
      )}
      {imports.length > 0 && (
        <>
          <h3>Імпортовано</h3>
          <ul>{imports.map((b) => <li key={b.id}>{b.source} <span className="dim">({b.file}, {fmtDateTime(b.importedAt)}, {b.observations.length} рядків)</span> <button type="button" className="btn small" onClick={() => setUndo(b)}>Відкотити</button></li>)}</ul>
        </>
      )}
      <p className="dim">Таблицю GG.UA ще не надано: її не імпортовано.</p>
      {undo && <Confirm title="Відкотити імпорт?" confirm="Видалити імпорт" danger onClose={() => setUndo(null)} onConfirm={() => { importsStore.set((l) => l.filter((x) => x.id !== undo.id)); setUndo(null); }}><p>Буде видалено всі {undo.observations.length} рядків від «{undo.source}». База місій не зміниться.</p></Confirm>}
    </Panel>
  );
}

