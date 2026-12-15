import { useMemo } from 'react';
import { sumIsk, valueOfVolume } from '../../core/finance';
import { fmtPrice, fmtQty } from '../../core/format';
import type { SourceId } from '../../core/intel/common';
import { findGasSites, GAS_SITES, GAS_TIER_LABELS, SLEEPER_DELAY_MINUTES, type GasSite } from '../../core/intel/gas';
import { ALPHA_LIMITS, GAS_KIND_LABELS, GAS_KINDS, GAS_SKILL, GASES, gasModulesFor, gasYield, MINING_SHIPS, planSite, priceIds, type GasKind } from '../../core/mining';
import { batch, cancelBatch, clock, gasQuery, go, loadPrices, marketStore, miningStore, type MiningPrefs } from '../../state/app';
import { SkillSource } from '../SkillSource';
import { useStore } from '../../state/store';
import { Badge, Empty, NumberInput, Panel, Progress, Segmented, Select, Stat, SubNav } from '../components';
import { Facts, RefRow, Sources, spacesText, ThreatBadge } from '../intel';
import { resourceRows, ResourceTable } from './Mining';

const TABS = [['sites', 'Сайти'], ['prices', 'Вартість'], ['calc', 'Калькулятор']] as const;
type Tab = (typeof TABS)[number][0];
const set = (patch: Partial<MiningPrefs>) => miningStore.set((x) => ({ ...x, ...patch }));
const volumeOf = new Map(GASES.map((g) => [g.id, g.volume]));
const SOURCE_IDS: SourceId[] = ['gas', ...new Set(GAS_SITES.filter((s) => s.kind === 'fullerite').map((s) => s.source))];

/** ISK per m³ of raw gas, the better form sold to buy orders now. */
function useGasPrices(): ReadonlyMap<number, number | null> {
  const data = useStore(marketStore);
  const now = useStore(clock);
  return useMemo(() => new Map(resourceRows(GASES, data, now).map((r) => [r.r.id, r.best])), [data, now]);
}

/**
 * Clouds of a site in m³. When the source total is smaller than its clouds, every cloud shrinks in proportion,
 * so that estimates never exceed what the source promises.
 */
function cloudsOf(s: GasSite, prices: ReadonlyMap<number, number | null>) {
  const raw = s.clouds.map((c) => ({ typeId: c.typeId, units: c.units ?? 0 }));
  const sum = raw.reduce((n, c) => n + c.units, 0);
  const k = s.units !== null && sum > 0 ? Math.min(1, s.units / sum) : 1;
  return raw.map((c) => ({ typeId: c.typeId, m3: c.units * k * volumeOf.get(c.typeId)!, iskPerM3: prices.get(c.typeId) ?? null }));
}

function PriceButton() {
  const b = useStore(batch);
  const running = b.running && b.owner === 'gas';
  const ids = priceIds(GASES);
  return (
    <>
      <button type="button" className="btn" onClick={() => (running ? cancelBatch() : void loadPrices(ids, 'gas', []))}>{running ? 'Зупинити' : `Оновити ціни газу (${ids.length})`}</button>
      {running && <Progress done={b.done} total={b.total} label={`Завантажено ${b.done} з ${b.total}`} />}
    </>
  );
}

export function Gas({ arg }: { arg: string }) {
  const tab: Tab = TABS.some(([t]) => t === arg) ? (arg as Tab) : 'sites';
  const p = useStore(miningStore);
  return (
    <>
      <div className="page-head">
        <div><h1>Газ</h1><p>Туманності k-space і резервуари червоточин: що в них, чим небезпечні, скільки дадуть за поточними цінами.</p></div>
      </div>
      <SubNav label="Розділи газу" items={TABS.map(([t, l]) => [`gas/${t}`, l] as const)} current={`gas/${tab}`} />
      {tab === 'sites' && <Sites />}
      {tab === 'prices' && <ResourceTable<GasKind> owner="gas" list={GASES} kinds={GAS_KINDS} labels={GAS_KIND_LABELS} kind={p.gasKind} setKind={(gasKind) => set({ gasKind })} />}
      {tab === 'calc' && <Calculator />}
    </>
  );
}

// ---------- sites

function Sites() {
  const p = useStore(miningStore);
  const q = useStore(gasQuery);
  const prices = useGasPrices();
  const list = useMemo(() => (q.trim().length > 1 ? findGasSites(q) : GAS_SITES).filter((s) => p.gasFilter === 'all' || s.kind === p.gasFilter), [q, p.gasFilter]);
  const priced = [...prices.values()].some((v) => v !== null);
  return (
    <Panel title="Газові сайти" side={<span className="dim">{list.length} з {GAS_SITES.length}</span>}>
      <div className="toolbar">
        <Segmented label="Газ" value={p.gasFilter} options={[['all', 'Усі'], ...GAS_KINDS.map((k) => [k, GAS_KIND_LABELS[k]] as const)]} onChange={(gasFilter) => set({ gasFilter })} />
        <input type="search" className="ref-search" aria-label="Пошук газового сайту" placeholder="Назва зі сканера, регіон або газ" autoComplete="off" value={q} onChange={(e) => gasQuery.set(e.target.value)} />
        <PriceButton />
      </div>
      {!priced && <p className="dim">Вартість сайтів з'явиться після оновлення цін. Кількість газу й небезпеки видно й без мережі.</p>}
      {list.length === 0 ? <Empty>Такого газового сайту в довіднику немає. Невідомий сайт вважайте небезпечним.</Empty> : (
        <div className="refs two">
          {list.map((s) => <SiteRow key={s.id} s={s} prices={prices} open={list.length <= 2} />)}
        </div>
      )}
      <Sources ids={SOURCE_IDS}>Таблиці перенесено командою <code>npm run gas</code>. Перелік регіонів туманностей у джерелі неповний.</Sources>
    </Panel>
  );
}

function SiteRow({ s, prices, open }: { s: GasSite; prices: ReadonlyMap<number, number | null>; open: boolean }) {
  const clouds = cloudsOf(s, prices);
  const m3 = clouds.reduce((n, c) => n + c.m3, 0);
  const value = clouds.every((c) => c.iskPerM3 !== null) ? sumIsk(clouds.map((c) => valueOfVolume(c.m3, c.iskPerM3))) : null;
  const gases = [...new Map(s.clouds.map((c) => [c.gas, s.clouds.filter((x) => x.gas === c.gas)])).entries()];
  return (
    <RefRow name={s.name} marks={<><Badge>{GAS_KIND_LABELS[s.kind]}</Badge><ThreatBadge v={s.threat} /></>} open={open}>
      <Facts rows={[
        ['Де', s.tier === 'nebula' ? s.where : `${GAS_TIER_LABELS[s.tier]}`],
        ['Простір', spacesText(s.spaces)],
        ['Хмари', gases.map(([gas, list]) => `${gas}: ${list.map((c) => (c.units === null ? '?' : fmtQty(c.units))).join(' + ')} од.`).join('; ')],
        ['Разом', s.units === null ? 'невідомо' : `${fmtQty(s.units)} од., ${fmtQty(Math.round(m3))} м³`],
        ['Небезпека', s.hazard],
        s.sleepers && ['Sleepers', [s.sleepers.count && `${s.sleepers.count} кораблів`, s.sleepers.dps && `разом ${fmtQty(s.sleepers.dps)} DPS`, s.sleepers.neut && `нейтралізатори ${s.sleepers.neut} GJ/с`, s.sleepers.waves && s.sleepers.waves > 1 && `${s.sleepers.waves} хвилі`].filter(Boolean).join(', ')],
        ['Потенційна вартість', value === null ? 'потрібні ціни всіх газів сайту' : `${fmtPrice(value)} ISK, якщо зібрати все без залишку й продати в ордери купівлі`],
      ]} />
      {s.conflict && <p className="notice warn">{s.conflict}</p>}
      <p><button type="button" className="link" onClick={() => { set({ gasSiteId: s.id }); go('gas', 'calc'); }}>Порахувати збір цього сайту</button></p>
    </RefRow>
  );
}

// ---------- calculator

function Calculator() {
  const p = useStore(miningStore);
  const prices = useGasPrices();
  const ship = MINING_SHIPS.find((s) => s.id === p.gasShipId) ?? MINING_SHIPS[0]!;
  const modules = gasModulesFor(ship);
  const module = modules.find((m) => m.id === p.gasModuleId) ?? modules[0] ?? null;
  const skillNames = [...new Set([GAS_SKILL, ...ship.gasTimeSkills.map((s) => s[0]), ...ship.required.map((s) => s[0]), ...(module?.required.map((s) => s[0]) ?? [])])];
  const level = (n: string) => p.skills[n] ?? ALPHA_LIMITS[n] ?? 0;
  const skills = Object.fromEntries(skillNames.map((n) => [n, level(n)]));
  const site = GAS_SITES.find((s) => s.id === p.gasSiteId) ?? GAS_SITES[0]!;
  const y = module ? gasYield({ ship, module, count: p.gasCount ?? 8, skills }) : null;
  const clouds = cloudsOf(site, prices);
  const wh = site.kind === 'fullerite';
  const plan = y ? planSite(clouds, y, wh ? SLEEPER_DELAY_MINUTES[0] : null) : null;
  const perHourIsk = y && plan && plan.minutes ? valueOfVolume(1, plan.value / (plan.minutes / 60)) : null;
  return (
    <>
      <Panel title="Корабель і модулі">
        <div className="fields">
          <Select label="Корабель" value={ship.id} options={MINING_SHIPS.map((s) => [s.id, s.name] as const)} onChange={(gasShipId) => set({ gasShipId, gasCount: null })} />
          <Select label="Модуль" value={module?.id ?? 0} options={modules.length ? modules.map((m) => [m.id, m.name] as const) : [[0, 'немає придатних'] as const]} onChange={(gasModuleId) => set({ gasModuleId })} />
          <NumberInput label={`Скільки модулів${y ? `, можна до ${y.limit}` : ''}`} whole min={0} max={8} value={p.gasCount ?? y?.limit ?? 0} onChange={(n) => set({ gasCount: n })} />
          <Select label="Сайт" value={site.id} options={GAS_SITES.map((s) => [s.id, `${s.name} (${GAS_KIND_LABELS[s.kind]})`] as const)} onChange={(gasSiteId) => set({ gasSiteId })} />
        </div>
        <div className="fields">
          <SkillSource names={skillNames} />
          {skillNames.map((n) => <NumberInput key={n} label={`${n}${ALPHA_LIMITS[n] !== undefined ? `, Alpha до ${ALPHA_LIMITS[n]}` : ''}`} whole min={0} max={5} value={level(n)} onChange={(v) => set({ skills: { ...p.skills, [n]: v } })} />)}
        </div>
        <p className="dim">Один газовий модуль на кожен рівень {GAS_SKILL}. Scoop ставиться в турель, Harvester лише на баржі.</p>
      </Panel>
      {!module || !y ? <Panel><Empty>{ship.name} не має місця для газових модулів.</Empty></Panel> : (
        <Panel title="Збір" side={<PriceButton />}>
          <dl className="stats">
            <Stat label="За цикл одного модуля" note={`цикл ${fmtQty(Math.round(y.cycle * 10) / 10)} с`}>{fmtQty(Math.round(y.perCycle * 10) / 10)} м³</Stat>
            <Stat label="За годину" note={`${y.count} ${y.count === 1 ? 'модуль' : 'модулі'}`}>{fmtQty(Math.round(y.perHour))} м³</Stat>
            <Stat label="Трюм заповниться" note={`${fmtQty(Math.round(y.hold))} м³`}>{y.fillMinutes === null ? '—' : `${fmtQty(Math.round(y.fillMinutes))} хв`}</Stat>
            <Stat label="Сайт буде порожній" note={y.share < 1 ? `до трюму дійде ${fmtQty(Math.round(y.share * 100))}% газу, решта згорає залишком` : 'без залишку'}>{plan?.minutes == null ? '—' : `${fmtQty(Math.round(plan.minutes))} хв`}</Stat>
          </dl>
          {plan && (
            <dl className="stats">
              <Stat label="Отримаєте з сайту" note={`${fmtQty(Math.round(plan.m3))} м³`} tone="accent">{plan.unpriced ? '—' : `${fmtPrice(plan.value)} ISK`}</Stat>
              {wh && <Stat label={`За ${SLEEPER_DELAY_MINUTES[0]} хв до Sleepers`} note={`${fmtQty(Math.round(plan.m3InTime))} м³, дорожчі хмари першими`}>{plan.unpriced ? '—' : `${fmtPrice(plan.valueInTime)} ISK`}</Stat>}
              <Stat label="Потенційно за годину на сайті" note="без перельоту й розвантаження">{plan.unpriced || perHourIsk === null ? '—' : `${fmtPrice(perHourIsk)} ISK`}</Stat>
            </dl>
          )}
          {plan && plan.unpriced > 0 && <p className="notice info">Немає ціни для {plan.unpriced} з {clouds.length} хмар. Оновіть ціни газу.</p>}
          {(p.gasCount ?? 0) > y.limit && <p className="notice warn">Поставити можна лише {y.limit}: стільки дозволяють {GAS_SKILL} і корабель. Порахую з {y.limit}.</p>}
          {y.missing.length > 0 && <p className="notice warn">Не вистачає навичок: {y.missing.map(([s, l]) => `${s} ${l}`).join(', ')}.</p>}
          {site.conflict && <p className="notice warn">{site.conflict}</p>}
          {wh && <p className="notice warn">Sleepers приходять зазвичай через {SLEEPER_DELAY_MINUTES[0]}–{SLEEPER_DELAY_MINUTES[1]} хвилин. Рахуйте на нижню межу й ідіть раніше.</p>}
          <p className="dim">
            Вартість за найкращою з двох форм, сирою чи стисненою, у ордери купівлі після податку. Хмари з недорогим газом рахуються останніми. Не враховано: бусти,
            імпланти, переліт, розвантаження, інших гравців на сайті. У сайтах із вибухами хмар потрібен танк. Це оцінка за поточними цінами, а не обіцянка доходу.
          </p>
        </Panel>
      )}
    </>
  );
}
