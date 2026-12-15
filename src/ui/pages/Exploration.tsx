import { useMemo } from 'react';
import type { Space } from '../../core/intel/common';
import { ANALYZERS, HACK_RULES, HACK_SHIPS, SUBSYSTEM_LABELS, SUBSYSTEMS, virusOf } from '../../core/intel/hacking';
import { searchReference } from '../../core/intel/search';
import { SCAN_LEVELS, SCAN_STEPS, SCAN_TIPS, SIGNATURES } from '../../core/intel/signatures';
import { SITE_KIND_LABELS, SITES, UNARMED_LABELS, type Site, type SiteKind } from '../../core/intel/sites';
import { SURVIVAL } from '../../core/intel/survival';
import { CATEGORY_LABELS, categoryOf, destinationText, INDICATORS, originText, SIZES, sizeOf, WH_RULES, WORMHOLES, type Category, type Wormhole } from '../../core/intel/wormholes';
import { fmtQty } from '../../core/format';
import { focusGasSite, refQuery } from '../../state/app';
import { createStore, useStore } from '../../state/store';
import { Badge, Empty, NumberInput, Panel, Segmented, Select, SubNav } from '../components';
import { Facts, RefRow, Sources, spacesText, ThreatBadge } from '../intel';
import { Loot } from './Loot';

const TABS = [
  ['signatures', 'Сигнатури'], ['sites', 'Relic і data'], ['wormholes', 'Червоточини'], ['hacking', 'Злом'], ['survival', 'Виживання'], ['loot', 'Оцінка здобичі'],
] as const;
type Tab = (typeof TABS)[number][0];

export function Exploration({ arg }: { arg: string }) {
  const tab: Tab = TABS.some(([t]) => t === arg) ? (arg as Tab) : 'signatures';
  const q = useStore(refQuery);
  return (
    <>
      <div className="page-head">
        <div><h1>Розвідка</h1><p>Назва зі сканера або код червоточини одразу дає ризики й план дій.</p></div>
      </div>
      <input type="search" className="ref-search" aria-label="Пошук у довіднику" placeholder="Назва сайту, код червоточини, підсистема злому" autoComplete="off" value={q} onChange={(e) => refQuery.set(e.target.value)} />
      {q.trim().length > 1 ? <Results q={q} /> : (
        <>
          <SubNav label="Розділи розвідки" items={TABS.map(([t, l]) => [`exploration/${t}`, l] as const)} current={`exploration/${tab}`} />
          {tab === 'signatures' && <Signatures />}
          {tab === 'sites' && <Sites />}
          {tab === 'wormholes' && <Wormholes />}
          {tab === 'hacking' && <Hacking />}
          {tab === 'survival' && <Survival />}
          {tab === 'loot' && <Loot />}
        </>
      )}
    </>
  );
}

function Results({ q }: { q: string }) {
  const r = useMemo(() => searchReference(q), [q]);
  const total = r.sites.length + r.wormholes.length + r.other.length;
  return (
    <Panel title="Знайдено" side={<button type="button" className="link" onClick={() => refQuery.set('')}>Очистити пошук</button>}>
      {total === 0 && (
        <Empty>
          <p>У довіднику немає такої назви.</p>
          <p>Невідомий сайт вважайте небезпечним. Пошук розуміє назву англійською повністю або частинами, зокрема з назвою фракції.</p>
        </Empty>
      )}
      <div className="refs">
        {r.wormholes.map((w) => <WormholeRow key={w.code} w={w} open={r.wormholes.length === 1} />)}
        {r.sites.map((s) => <SiteRow key={s.id} s={s} open={r.sites.length <= 3} />)}
        {r.other.map((o) => (
          <RefRow key={o.kind + o.title} name={o.title} marks={<><Badge>{o.kind}</Badge>{o.threat && <ThreatBadge v={o.threat} />}</>} open={total <= 3}>
            <p>{o.text}</p><p><a href={`#/${o.path}`} onClick={() => { refQuery.set(''); if (o.focus) focusGasSite(o.focus); }}>Відкрити розділ</a></p>
          </RefRow>
        ))}
      </div>
    </Panel>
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
      {groups.length === 0 && <Panel><Empty>За цими умовами сайтів у довіднику немає.</Empty></Panel>}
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

const virus = createStore({ analyzer: 0, skill: 3, ship: 5, rigs: 0 });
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

const done = createStore<ReadonlySet<string>>(new Set());

function Survival() {
  const set = useStore(done);
  const all = SURVIVAL.reduce((n, g) => n + g.items.length, 0);
  const toggle = (id: string) => done.set((s) => {
    const next = new Set(s);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  return (
    <>
      <Panel title="Чекліст вильоту" side={<><span className="dim">{set.size} з {all}</span><button type="button" className="link" disabled={set.size === 0} onClick={() => done.set(new Set())}>Почати заново</button></>}>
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
