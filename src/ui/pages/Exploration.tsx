import { useMemo } from 'react';
import type { Space } from '../../core/intel/common';
import { ANALYZERS, HACK_RULES, HACK_SHIPS, SUBSYSTEM_LABELS, SUBSYSTEMS, virusOf } from '../../core/intel/hacking';
import { searchReference } from '../../core/intel/search';
import { SCAN_LEVELS, SCAN_STEPS, SCAN_TIPS, SIGNATURES } from '../../core/intel/signatures';
import { SITE_KIND_LABELS, SITES, UNARMED_LABELS, type Site, type SiteKind } from '../../core/intel/sites';
import { SURVIVAL } from '../../core/intel/survival';
import { CATEGORY_LABELS, categoryOf, destinationText, INDICATORS, originText, SIZES, sizeOf, WH_RULES, WORMHOLES, type Category, type Wormhole } from '../../core/intel/wormholes';
import { fmtAge, fmtQty, plural } from '../../core/format';
import { ADVANCED_HACKERS, shipVerdict, T1_HACKERS, VERDICT_LABELS, type Verdict } from '../../core/intel/expedition';
import { summarizeOperations } from '../../core/operations';
import { focusGasSite, operationStore, refQuery, sde } from '../../state/app';
import { accountsStore, activeShip, activeSkillLevels, activeStore, characterStore } from '../../state/capsuleer';
import { pilotName } from '../../state/pilot';
import { createStore, localStore, useStore } from '../../state/store';
import { Badge, Empty, Isk, NumberInput, Panel, Segmented, Select, SubNav, PageHeader } from '../components';
import { Facts, RefRow, Sources, spacesText, ThreatBadge } from '../intel';
import { Loot } from './Loot';
import { usePageExport } from '../AiExport';
import { explorationReport } from '../reports/exploration';

const TABS = [
  ['signatures', 'Сигнатури'], ['sites', 'Relic і data'], ['wormholes', 'Червоточини'], ['hacking', 'Злом'], ['survival', 'Виживання'], ['loot', 'Оцінка здобичі'],
] as const;
type Tab = (typeof TABS)[number][0];
const virus = createStore({ analyzer: 0, skill: 3, ship: 5, rigs: 0 });

/** Phone mode for flying: only the search and the card. Remembered. */
const inFlightStore = localStore<boolean>('nexora.inflight', (v) => v === true);

export function Exploration({ arg }: { arg: string }) {
  const tab: Tab = TABS.some(([t]) => t === arg) ? (arg as Tab) : 'signatures';
  const q = useStore(refQuery);
  const flying = useStore(inFlightStore);
  const searching = q.trim().length > 1;
  usePageExport({ file: 'exploration', build: () => buildExport(q) });
  return (
    <div className={flying ? 'explore flying' : 'explore'}>
      <PageHeader icon="exploration" title="Розвідка" lead={flying ? undefined : 'Введіть назву зі сканера або код червоточини: картка скаже, наскільки небезпечно, чи можна на Alpha і чи годиться ваш корабель.'} actions={<button type="button" className={flying ? 'btn primary' : 'btn'} aria-pressed={flying} onClick={() => inFlightStore.set(!flying)} title="Лише пошук і картка, для телефону під час польоту">{flying ? 'Вийти з режиму польоту' : 'У польоті'}</button>} />
      <section className="explore-find" aria-label="Що я знайшов">
        {!flying && <h2 className="part">1. Що я знайшов</h2>}
        <input type="search" className="ref-search" aria-label="Пошук сигнатури" placeholder="Назва сайту, код червоточини, підсистема злому" autoComplete="off" value={q} onChange={(e) => refQuery.set(e.target.value)} autoFocus={flying} />
        {searching ? <Results q={q} /> : (
          <div className="sig-picks">
            {SIGNATURES.map((s) => <button key={s.id} type="button" className="chip-btn" onClick={() => refQuery.set(s.name)}>{s.name} <ThreatBadge v={s.threat} /></button>)}
          </div>
        )}
      </section>
      {!flying && (
        <>
          <section aria-label="Мій виліт">
            <h2 className="part">2. Мій виліт</h2>
            <Expedition />
          </section>
          <details className="ref-library" open={TABS.some(([t]) => t === arg)}>
            <summary><h2 className="part">3. Довідник</h2><span className="dim">сигнатури, сайти, червоточини, злом, виживання, оцінка здобичі</span></summary>
            <SubNav label="Розділи довідника" items={TABS.map(([t, l]) => [`exploration/${t}`, l] as const)} current={`exploration/${tab}`} />
            {tab === 'signatures' && <Signatures />}
            {tab === 'sites' && <Sites />}
            {tab === 'wormholes' && <Wormholes />}
            {tab === 'hacking' && <Hacking />}
            {tab === 'survival' && <Survival />}
            {tab === 'loot' && <Loot />}
          </details>
        </>
      )}
    </div>
  );
}

function Results({ q }: { q: string }) {
  const r = useMemo(() => searchReference(q), [q]);
  const total = r.sites.length + r.wormholes.length + r.other.length;
  const sig = SIGNATURES.find((s) => s.name.toLowerCase() === q.trim().toLowerCase());
  return (
    <Panel icon="discover" title="Знайдено" side={<button type="button" className="link" onClick={() => refQuery.set('')}>Очистити</button>}>
      {sig && <SignatureCard s={sig} />}
      {total === 0 && !sig && (
        <Empty>
          <p>У довіднику немає такої назви.</p>
          <p>Невідомий сайт вважайте небезпечним. Пошук розуміє назву англійською повністю або частинами, зокрема з назвою фракції.</p>
        </Empty>
      )}
      <div className="refs">
        {r.sites.length <= 3 && r.sites.map((s) => <SiteCard key={s.id} s={s} />)}
        {r.wormholes.map((w) => <WormholeRow key={w.code} w={w} open={r.wormholes.length === 1} />)}
        {r.sites.length > 3 && r.sites.map((s) => (
          <RefRow key={s.id} name={s.name} marks={<><Badge>{SITE_KIND_LABELS[s.kind]}</Badge>{s.level && <Badge>Рівень {s.level}</Badge>}<ThreatBadge v={s.threat} /></>}><SiteFacts s={s} /></RefRow>
        ))}
        {!sig && r.other.map((o) => (
          <RefRow key={o.kind + o.title} name={o.title} marks={<><Badge>{o.kind}</Badge>{o.threat && <ThreatBadge v={o.threat} />}</>} open={total <= 3}>
            <p>{o.text}</p><p><a href={`#/${o.path}`} onClick={() => { refQuery.set(''); if (o.focus) focusGasSite(o.focus); }}>Відкрити розділ</a></p>
          </RefRow>
        ))}
      </div>
    </Panel>
  );
}

function SignatureCard({ s }: { s: (typeof SIGNATURES)[number] }) {
  return (
    <article className="intel-card">
      <header><h3>{s.name}</h3><ThreatBadge v={s.threat} /></header>
      <p>{s.contents}</p>
      <Facts rows={[['Що потрібно', s.equipment], ['Небезпеки', s.hazards], ['Alpha', s.alpha]]} />
      {s.link && <p><a href={`#/${s.link}`}>{s.linkText}</a></p>}
    </article>
  );
}

const VERDICT_TONE: Record<Verdict, 'ok' | 'warn' | 'bad' | 'dim'> = { good: 'ok', ok: 'warn', poor: 'bad', unknown: 'dim' };

/** The intelligence card: what it is, how dangerous, Alpha, the current ship, what to know, the reward. */
function SiteCard({ s }: { s: Site }) {
  return (
    <article className="intel-card">
      <header>
        <h3>{s.name}</h3>
        <span className="marks"><Badge>{SITE_KIND_LABELS[s.kind]}</Badge>{s.level && <Badge>Рівень {s.level}</Badge>}<ThreatBadge v={s.threat} /></span>
      </header>
      <SiteFacts s={s} />
    </article>
  );
}

function SiteFacts({ s }: { s: Site }) {
  useStore(characterStore);
  const ops = useStore(operationStore);
  const ship = activeShip();
  const sig = SIGNATURES.find((x) => x.id === s.kind);
  const verdict = ship ? shipVerdict(s.kind, s.unarmed, ship.name, sde().groupPath(ship.typeId)) : null;
  const mine = useMemo(() => summarizeOperations(ops).kinds.find((k) => k.kind === 'exploration') ?? null, [ops]);
  return (
      <Facts rows={[
        ['Небезпека', <>{UNARMED_LABELS[s.unarmed]}. {s.hazard}</>],
        ['NPC', s.npc],
        ['Alpha', sig?.alpha ?? 'Немає даних.'],
        ['Ваш корабель', verdict ? <><Badge tone={VERDICT_TONE[verdict.verdict]}>{VERDICT_LABELS[verdict.verdict]}</Badge> {verdict.text}{verdict.alphaNote && <> <b>{verdict.alphaNote}</b></>} <small className="dim">({ship!.name} з ESI, {fmtAge(Date.now() - ship!.at)}; фіт не перевірено)</small></> : <span className="dim">Невідомо: підключіть персонажа з дозволом на місцезнаходження.</span>],
        sig && ['Що взяти', sig.equipment],
        ['Нагорода', <>{sig?.contents ?? ''}{s.containers ? ` Контейнерів: ${s.containers}.` : ''} {mine ? <span className="dim">Ваші записи «Дослідження космосу»: {mine.count} {plural(mine.count, 'виліт', 'вильоти', 'вильотів')}, разом <Isk v={mine.net} signed />{mine.netPerHour !== null ? <>, <Isk v={mine.netPerHour} signed /> за годину</> : ''}.</span> : <span className="dim">Ціну здобичі наперед NEXORA не вгадує. Запишіть виліт у журнал операцій, і тут з'явиться ваш досвід.</span>}</>],
        ['Де', `${spacesText(s.spaces)}${s.where ? `. ${s.where}` : ''}`],
        s.tip && ['Порада', s.tip],
      ]} />
  );
}

const SKILLS = ['Hacking', 'Archaeology'] as const;

/** Same inputs as the cards and the sortie panel, read at the moment of export. */
function buildExport(q: string) {
  const r = searchReference(q);
  const ship = activeShip();
  const skills = activeSkillLevels(SKILLS, pilotName);
  const v = virus.get();
  const a = ANALYZERS[v.analyzer]!;
  const level = skills ? Math.max(skills.levels.Hacking ?? 0, skills.levels.Archaeology ?? 0) : v.skill;
  const bonus = ship ? (T1_HACKERS.has(ship.name) ? HACK_SHIPS[0].bonus : ADVANCED_HACKERS.has(ship.name) ? HACK_SHIPS[1].bonus : 0) : v.ship;
  const out = virusOf(a.coherence, a.strength, level, bonus, v.rigs);
  const acc = accountsStore.get().find((x) => x.characterId === activeStore.get()) ?? null;
  return explorationReport({
    query: q,
    sites: r.sites,
    wormholes: r.wormholes,
    ship: ship ? { name: ship.name, path: sde().groupPath(ship.typeId), at: ship.at } : null,
    cloneState: acc?.cloneState ?? null,
    virus: { analyzer: a.name, coherence: out.coherence, strength: out.strength, skill: level, skillFromEsi: !!skills },
    checklist: { done: surviveStore.get().length, all: SURVIVAL.reduce((n, g) => n + g.items.length, 0) },
    mine: summarizeOperations(operationStore.get()).kinds.find((k) => k.kind === 'exploration') ?? null,
  });
}

function Expedition() {
  useStore(characterStore);
  const v = useStore(virus);
  const ship = activeShip();
  const skills = activeSkillLevels(SKILLS, pilotName);
  const accounts = useStore(accountsStore);
  const active = useStore(activeStore);
  const acc = accounts.find((a) => a.characterId === active) ?? null;
  const a = ANALYZERS[v.analyzer]!;
  const level = skills ? Math.max(skills.levels.Hacking ?? 0, skills.levels.Archaeology ?? 0) : v.skill;
  const bonus = ship ? (T1_HACKERS.has(ship.name) ? HACK_SHIPS[0].bonus : ADVANCED_HACKERS.has(ship.name) ? HACK_SHIPS[1].bonus : 0) : v.ship;
  const out = virusOf(a.coherence, a.strength, level, bonus, v.rigs);
  const checked = useStore(surviveStore);
  const all = SURVIVAL.reduce((n, g) => n + g.items.length, 0);
  return (
    <div className="split">
      <Panel icon="fleet" title="Корабель і клон" side={<a className="link" href="#/operations">Записати виліт</a>}>
        <dl className="lines">
          <div><dt>Корабель</dt><dd>{ship ? `${ship.name}, ${fmtAge(Date.now() - ship.at)}` : <span className="dim">невідомо (потрібен вхід і дозвіл на місцезнаходження)</span>}</dd></div>
          <div><dt>Бонус до злому</dt><dd>{ship ? (bonus ? `+${bonus} virus strength` : 'немає') : '—'}</dd></div>
          <div><dt>Клон</dt><dd>{!acc ? '—' : acc.cloneState === 'unknown' ? 'не вказано' : `${acc.cloneState === 'omega' ? 'Omega' : 'Alpha'}, вказано вручну`}</dd></div>
          {acc?.cloneState === 'alpha' && <div><dt>Межі Alpha</dt><dd>Hacking і Archaeology до III, лише аналізатори I, без Covert Ops. <a href="#/clone">Деталі</a></dd></div>}
        </dl>
      </Panel>
      <Panel icon="bolt" title="Мій вірус" side={<a className="link" href="#/exploration/hacking">Злом детально</a>}>
        <div className="fields">
          <Select label="Аналізатор" value={v.analyzer} options={ANALYZERS.map((x, i) => [i, x.name] as const)} onChange={(analyzer) => virus.set({ ...v, analyzer })} />
          <NumberInput label="Риги T1 на coherence" whole max={3} value={v.rigs} onChange={(rigs) => virus.set({ ...v, rigs })} />
        </div>
        <dl className="lines big"><div><dt>Coherence</dt><dd>{out.coherence}</dd></div><div><dt>Strength</dt><dd>{out.strength}</dd></div></dl>
        <p className="dim">{skills ? `Навичка ${level} з ESI (${skills.who}).` : `Навичка ${level}: введена на вкладці «Злом», персонажа не підключено.`} {ship ? 'Бонус корабля з поточного корабля.' : ''}</p>
      </Panel>
      <Panel icon="ok" title="Чекліст" side={<a className="link" href="#/exploration/survival">{checked.length} з {all}</a>}>
        <ul className="tips">{SURVIVAL.flatMap((g) => g.items).filter((i) => i.level === 'danger').slice(0, 5).map((i) => <li key={i.title}><b>{i.title}.</b> {i.text}</li>)}</ul>
      </Panel>
    </div>
  );
}

// ---------- signatures

function Signatures() {
  return (
    <>
      <div className="split wide-left">
        <Panel title="Що показав сканер">
          <div className="refs">
            {SIGNATURES.map((s) => (
              <RefRow key={s.id} name={s.name} marks={<ThreatBadge v={s.threat} />} open>
                <p>{s.contents}</p>
                <Facts rows={[['Спорядження', s.equipment], ['Небезпеки', s.hazards], ['Alpha', s.alpha]]} />
                {s.link && <p><a href={`#/${s.link}`}>{s.linkText}</a></p>}
              </RefRow>
            ))}
          </div>
        </Panel>
        <div className="stack">
          <Panel title="Сила сигналу">
            <dl className="lines">{SCAN_STEPS.map(([at, text]) => <div key={at}><dt>{text}</dt><dd>{at}</dd></div>)}</dl>
            <h3>Потрібна сила зондів</h3>
            <dl className="lines">{SCAN_LEVELS.map(([l, v]) => <div key={l}><dt>Рівень {l}</dt><dd>{v}</dd></div>)}</dl>
          </Panel>
          <Panel title="Сканування"><ul className="tips">{SCAN_TIPS.map((t) => <li key={t}>{t}</li>)}</ul></Panel>
        </div>
      </div>
      <Sources ids={['signatures', 'sites']}>Назви, які показує російський клієнт, у статичних даних CCP для сигнатур не опубліковані, тому тут вони англійські.</Sources>
    </>
  );
}

// ---------- sites

const SPACE_OPTIONS = [['all', 'Усюди'], ['high', 'Highsec'], ['low', 'Lowsec'], ['null', 'Nullsec'], ['wh', 'W-space']] as const;
const KIND_OPTIONS = [['all', 'Усі типи'], ['relic', 'Relic'], ['data', 'Data'], ['combat', 'Combat']] as const;
const siteFilter = createStore<{ space: 'all' | Space; kind: 'all' | SiteKind; unarmed: boolean }>({ space: 'all', kind: 'all', unarmed: false });

function SiteRow({ s, open }: { s: Site; open?: boolean }) {
  return (
    <RefRow name={s.name} open={open} marks={<><Badge>{SITE_KIND_LABELS[s.kind]}</Badge>{s.level && <Badge>Рівень {s.level}</Badge>}<ThreatBadge v={s.threat} /></>}>
      <Facts rows={[
        ['Фрегат без зброї', UNARMED_LABELS[s.unarmed]], ['NPC', s.npc], ['Небезпеки', s.hazard], s.containers && ['Контейнери', s.containers],
        ['Де', `${spacesText(s.spaces)}${s.where ? `. ${s.where}` : ''}`], s.tip && ['Порада', s.tip],
      ]} />
    </RefRow>
  );
}

function Sites() {
  const f = useStore(siteFilter);
  const set = (p: Partial<typeof f>) => siteFilter.set({ ...f, ...p });
  const groups = useMemo(() => {
    const out = new Map<string, Site[]>();
    for (const s of SITES) {
      // A site whose location no source names stays visible under every filter.
      if ((f.space !== 'all' && s.spaces.length > 0 && !s.spaces.includes(f.space)) || (f.kind !== 'all' && s.kind !== f.kind) || (f.unarmed && s.unarmed !== 'yes')) continue;
      out.set(s.group, [...(out.get(s.group) ?? []), s]);
    }
    return [...out];
  }, [f]);
  return (
    <>
      <p className="notice warn">Жоден сайт не є безпечним. «Без NPC» означає лише те, що сам сайт не стріляє. Мисливець може прилетіти на будь-який з них.</p>
      <Panel>
        <div className="toolbar">
          <Segmented label="Простір" value={f.space} options={SPACE_OPTIONS} onChange={(space) => set({ space })} />
          <Segmented label="Тип" value={f.kind} options={KIND_OPTIONS} onChange={(kind) => set({ kind })} />
          <label className="check"><input type="checkbox" checked={f.unarmed} onChange={(e) => set({ unarmed: e.target.checked })} /> Лише ті, що можна пройти без зброї</label>
        </div>
        <dl className="facts naming">
          <div><dt>Highsec</dt><dd>Local (data), Crumbling (relic)</dd></div><div><dt>Lowsec</dt><dd>Regional (data), Decayed (relic)</dd></div>
          <div><dt>Nullsec і C1–C3</dt><dd>Central (data), Ruined (relic)</dd></div><div><dt>Завжди бій</dt><dd>Unsecured (data), Forgotten (relic)</dd></div>
        </dl>
      </Panel>
      {groups.map(([group, list]) => (
        <Panel key={group} title={group} side={<span className="dim">{list.length}</span>}><div className="refs two">{list.map((s) => <SiteRow key={s.id} s={s} />)}</div></Panel>
      ))}
      {groups.length === 0 && <Panel><Empty icon="exploration">За цими умовами сайтів у довіднику немає.</Empty></Panel>}
      <Sources ids={['sites', 'siteList', 'ghost', 'cache']}>Фракція в назві піратського сайту завжди місцева: Angel, Blood Raider, Guristas, Sansha, Serpentis. Вікі згадує нерозібране повідомлення про NPC на «спокійному» сайті, тож тримайте вихід напоготові.</Sources>
    </>
  );
}

// ---------- wormholes

const FROM_OPTIONS = [['all', 'Будь-де'], ['HS', 'Highsec'], ['LS', 'Lowsec'], ['NS', 'Nullsec'], ['C1', 'C1'], ['C2', 'C2'], ['C3', 'C3'], ['C4', 'C4'], ['C5', 'C5'], ['C6', 'C6'], ['Thera', 'Thera'], ['Pochven', 'Pochven']] as const;
const TO_OPTIONS = [['all', 'Куди завгодно'], ...Object.entries(CATEGORY_LABELS)] as [('all' | Category), string][];
const holeFilter = createStore<{ from: (typeof FROM_OPTIONS)[number][0]; to: 'all' | Category }>({ from: 'all', to: 'all' });
const tons = (v: number) => `${fmtQty(v)} т`;

function WormholeRow({ w, open }: { w: Wormhole; open?: boolean }) {
  const size = sizeOf(w.jumpMass);
  return (
    <RefRow name={w.code} open={open} marks={<><Badge tone="info">{originText(w)} → {destinationText(w)}</Badge><Badge>{size.label}</Badge></>}>
      <Facts rows={[
        ['Куди веде', destinationText(w)], ['Звідки', originText(w)], ['Час життя', `до ${w.lifetime} год`], ['Корабель до', `${tons(w.jumpMass)}: ${size.ships}`],
        ['Загальна маса', `${tons(w.totalMass)} ±10%`], w.regeneration > 0 && ['Відновлення маси', `${tons(w.regeneration)} за добу`], ['Колір ореолу', size.aura],
      ]} />
    </RefRow>
  );
}

function Wormholes() {
  const f = useStore(holeFilter);
  const list = useMemo(() => WORMHOLES.filter((w) => (f.from === 'all' || w.from?.split(' ').includes(f.from)) && (f.to === 'all' || categoryOf(w.target) === f.to)), [f]);
  return (
    <>
      <div className="split wide-left">
        <Panel title="Show Info: чи варто заходити">
          {INDICATORS.map((g) => (
            <div key={g.group}>
              <h3>{g.group}</h3>
              <ul className="signs">{g.rows.map((r) => <li key={r.text}><ThreatBadge v={r.level}>{r.text}</ThreatBadge><span>{r.meaning}</span></li>)}</ul>
            </div>
          ))}
        </Panel>
        <div className="stack">
          <Panel title="Розмір за кольором ореолу">
            <dl className="facts">{SIZES.map((s) => <div key={s.id}><dt>{s.label}, {s.aura}</dt><dd>{s.ships}</dd></div>)}</dl>
          </Panel>
          <Panel title="Правила виживання"><ul className="tips">{WH_RULES.map((t) => <li key={t}>{t}</li>)}</ul></Panel>
        </div>
      </div>
      <Panel title="Усі типи" side={<span className="dim">{list.length} з {WORMHOLES.length}</span>}>
        <div className="toolbar">
          <Select label="Я зараз у" value={f.from} options={FROM_OPTIONS} onChange={(from) => holeFilter.set({ ...f, from })} />
          <Select label="Веде до" value={f.to} options={TO_OPTIONS} onChange={(to) => holeFilter.set({ ...f, to })} />
        </div>
        <div className="table-scroll tall">
          <table className="grid">
            <thead><tr><th>Код</th><th>Звідки</th><th>Куди</th><th>Розмір</th><th>Час, год</th><th>Маса стрибка, т</th><th>Загальна маса, т</th></tr></thead>
            <tbody>
              {list.map((w) => (
                <tr key={w.code}>
                  <th scope="row"><button type="button" className="link" onClick={() => refQuery.set(w.code)}>{w.code}</button></th>
                  <td>{originText(w)}</td><td>{destinationText(w)}</td><td>{sizeOf(w.jumpMass).label}</td><td>{w.lifetime}</td><td>{fmtQty(w.jumpMass)}</td><td>{fmtQty(w.totalMass)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {list.length === 0 && <Empty>Такої пари в довіднику немає.</Empty>}
      </Panel>
      <Sources ids={['sde', 'whAttributes', 'wormholes']}>Час, маси та клас призначення взяті зі статичних даних CCP. Простір, де тип з'являється, є лише у вікі.</Sources>
    </>
  );
}

// ---------- hacking


const SHIP_OPTIONS = [[0, 'Без бонусу'], [HACK_SHIPS[0].bonus, HACK_SHIPS[0].name], [HACK_SHIPS[1].bonus, HACK_SHIPS[1].name]] as [number, string][];

function Hacking() {
  const v = useStore(virus);
  const a = ANALYZERS[v.analyzer]!;
  const out = virusOf(a.coherence, a.strength, v.skill, v.ship, v.rigs);
  return (
    <>
      <div className="split wide-left">
        <Panel title="Що відкрилося на полі">
          <ul className="signs">
            {SUBSYSTEMS.map((s) => (
              <li key={s.name}>
                <Badge tone={s.kind === 'defense' ? 'bad' : s.kind === 'utility' ? 'ok' : s.kind === 'core' ? 'info' : 'warn'}>{s.name}</Badge>
                <span><i className="dim">{SUBSYSTEM_LABELS[s.kind]}.</i> {s.effect} <b>{s.advice}</b></span>
              </li>
            ))}
          </ul>
        </Panel>
        <div className="stack">
          <Panel title="Мій вірус">
            <div className="fields">
              <Select label="Аналізатор" value={v.analyzer} options={ANALYZERS.map((x, i) => [i, x.name] as const)} onChange={(analyzer) => virus.set({ ...v, analyzer })} />
              <Select label="Корабель" value={v.ship} options={SHIP_OPTIONS} onChange={(ship) => virus.set({ ...v, ship })} />
              <NumberInput label="Hacking або Archaeology" whole max={5} value={v.skill} onChange={(skill) => virus.set({ ...v, skill })} />
              <NumberInput label="Риги T1 на coherence" whole max={3} value={v.rigs} onChange={(rigs) => virus.set({ ...v, rigs })} />
            </div>
            <dl className="lines big"><div><dt>Coherence</dt><dd>{out.coherence}</dd></div><div><dt>Strength</dt><dd>{out.strength}</dd></div><div><dt>Слотів допомоги</dt><dd>{a.slots}</dd></div></dl>
            <p className="dim">Навичка модуля: {a.skill}. {a.alpha ? 'Доступний Alpha.' : 'Потребує рівня V, для Alpha недоступний.'} Межа Alpha: Hacking III, Archaeology III. Риги: Memetic Algorithm Bank для data, Emission Scope Sharpener для relic.</p>
          </Panel>
          <Panel title="Як ходити полем"><ul className="tips">{HACK_RULES.map((t) => <li key={t}>{t}</li>)}</ul></Panel>
        </div>
      </div>
      <Sources ids={['sde', 'hacking']}>Параметри аналізаторів зі статичних даних CCP, поведінка підсистем і правила поля з вікі.</Sources>
    </>
  );
}

// ---------- survival

/** Ticked checklist items, kept between visits. */
const surviveStore = localStore<string[]>('nexora.survival', (v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []));

function Survival() {
  const list = useStore(surviveStore);
  const set = new Set(list);
  const all = SURVIVAL.reduce((n, g) => n + g.items.length, 0);
  const toggle = (id: string) => surviveStore.set((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  return (
    <>
      <Panel title="Чекліст вильоту" side={<><span className="dim">{set.size} з {all}</span><button type="button" className="link" disabled={set.size === 0} onClick={() => surviveStore.set([])}>Почати заново</button></>}>
        <div className="checklists">
          {SURVIVAL.map((g) => (
            <section key={g.title}>
              <h3>{g.title}</h3>
              {g.items.map((i) => (
                <label key={i.title} className={`checkrow ${i.level}`}>
                  <input type="checkbox" checked={set.has(i.title)} onChange={() => toggle(i.title)} /><span><b>{i.title}</b> {i.text}</span>
                </label>
              ))}
            </section>
          ))}
        </div>
      </Panel>
      <Sources ids={['signatures', 'wormholes', 'sites']}>Порядок дій і темп D-Scan це поради, а не механіка гри.</Sources>
    </>
  );
}
