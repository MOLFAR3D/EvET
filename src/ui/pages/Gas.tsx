import { useMemo } from 'react';
import { sumIsk, valueOfVolume } from '../../core/finance';
import { fmtPrice, fmtQty } from '../../core/format';
import type { SourceId } from '../../core/intel/common';
import { findGasSites, GAS_SITES, GAS_TIER_LABELS, SLEEPER_DELAY_MINUTES, type GasSite } from '../../core/intel/gas';
import { GAS_KIND_LABELS, GAS_KINDS, GAS_SKILL, GASES, burstEffect, gasModulesFor, gasYield, MINING_SHIPS, planSite, priceIds, type GasKind } from '../../core/mining';
import { batch, cancelBatch, clock, gasQuery, go, loadPrices, marketStore, miningStore, type MiningPrefs } from '../../state/app';
import { PilotFields, pilotValues, usePilot, type PilotValues } from '../SkillSource';
import { BoostFields } from '../Boost';
import { usePageExport } from '../AiExport';
import { fact, isk, num } from '../../core/report';
import { boostFacts, fitFacts, marketFacts, marketSources, missingFromRows, pilotFacts, resourceTable, type Built } from '../reports/mining';
import { useStore } from '../../state/store';
import { Badge, Empty, ModeSwitch, NumberInput, Panel, Progress, Segmented, Select, Stat, SubNav, PageHeader } from '../components';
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
  usePageExport(tab === 'sites' ? null : { file: tab === 'calc' ? 'gas-calc' : 'gas-prices', build: () => (tab === 'calc' ? gasCalcReport(p) : gasPricesReport(p)) });
  return (
    <>
      <PageHeader icon="gas" title="Газ" lead="Туманності k-space і резервуари червоточин: що в них, чим небезпечні, скільки дадуть за поточними цінами." actions={tab === 'calc' ? <ModeSwitch page="gas" /> : undefined} />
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
    <Panel icon="gas" title="Газові сайти" side={<span className="dim">{list.length} з {GAS_SITES.length}</span>}>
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

const gasSetup = (p: MiningPrefs) => {
  const ship = MINING_SHIPS.find((s) => s.id === p.gasShipId) ?? MINING_SHIPS[0]!;
  const modules = gasModulesFor(ship);
  const module = modules.find((m) => m.id === p.gasModuleId) ?? modules[0] ?? null;
  const skillNames = [...new Set([GAS_SKILL, ...ship.gasTimeSkills.map((s) => s[0]), ...ship.required.map((s) => s[0]), ...(module?.required.map((s) => s[0]) ?? [])])];
  return { ship, modules, module, skillNames };
};

/** Everything the calculator shows, from one place: the page and its export use the same numbers. */
function gasState(p: MiningPrefs, prices: ReadonlyMap<number, number | null>, pilot: PilotValues) {
  const { ship, modules, module, skillNames } = gasSetup(p);
  const site = GAS_SITES.find((s) => s.id === p.gasSiteId) ?? GAS_SITES[0]!;
  const boost = p.boost?.on ? burstEffect(p.boost) : null;
  const y = module ? gasYield({ ship, module, count: p.gasCount ?? 8, skills: pilot.skills, implants: pilot.implants, rigs: p.rigs, boost }) : null;
  const clouds = cloudsOf(site, prices);
  const wh = site.kind === 'fullerite';
  const plan = y ? planSite(clouds, y, wh ? SLEEPER_DELAY_MINUTES[0] : null) : null;
  const perHourIsk = y && plan && plan.minutes ? valueOfVolume(1, plan.value / (plan.minutes / 60)) : null;
  return { ship, modules, module, skillNames, pilot, site, y, clouds, wh, plan, perHourIsk, boost };
}

function gasCalcReport(p: MiningPrefs): Built {
  const rows = resourceRows(GASES, marketStore.get(), clock.get());
  const prices = new Map(rows.map((r) => [r.r.id, r.best]));
  const st = gasState(p, prices, pilotValues(gasSetup(p).skillNames));
  const { ship, module, skillNames, pilot, site, y, clouds, wh, plan, perHourIsk, boost } = st;
  const name = (id: number) => GASES.find((g) => g.id === id)?.name ?? `#${id}`;
  return {
    module: { id: 'gas-calc', title: `збір газу: ${site.name}` },
    parameters: [
      ...fitFacts(ship, module, y?.count ?? 0, [], false).filter((f) => !f.label.startsWith('Покращення')),
      fact('Скільки модулів попросив гравець', p.gasCount, p.gasCount === null ? 'default' : 'user', undefined, p.gasCount === null ? 'не вказано: беремо максимум' : undefined),
      ...pilotFacts(skillNames, pilot, p.skills, 'gas', y?.extras ?? null), ...boostFacts(boost ? { ...boost, crit: 0 } : null), ...marketFacts(),
      fact('Сайт', `${site.name} (${GAS_KIND_LABELS[site.kind]})`, 'user'),
    ],
    sections: [
      {
        title: 'Збір', facts: y ? [
          fact('За цикл одного модуля', num(y.perCycle, 2), 'calculated', 'м³'), fact('Цикл', num(y.cycle, 2), 'calculated', 'с'),
          fact('Модулів враховано', y.count, 'calculated', undefined, `не більше рівня ${GAS_SKILL} і місць корабля (${y.limit})`),
          fact('До трюму за годину', num(y.perHour, 0), 'calculated', 'м³'), fact('З хмари за годину', num(y.drainPerHour, 0), 'calculated', 'м³', 'разом із залишком, що згорає'),
          fact('Частка, що доходить до трюму', num(y.share * 100, 1), 'calculated', '%'), fact('Трюм заповниться', y.fillMinutes === null ? null : num(y.fillMinutes, 1), 'calculated', 'хв'),
        ] : [fact('Збір', null, 'missing', undefined, `${ship.name} не має місць для газових модулів`)],
      },
      {
        title: 'Сайт', facts: plan ? [
          fact('Сайт буде порожній за', plan.minutes === null ? null : num(plan.minutes, 1), 'calculated', 'хв'),
          fact('Газу до трюму з сайту', num(plan.m3, 0), 'calculated', 'м³'),
          fact('Потенційна вартість сайту', plan.unpriced ? null : isk(plan.value), plan.unpriced ? 'missing' : 'calculated', 'ISK', plan.unpriced ? `немає ціни для ${plan.unpriced} хмар` : undefined),
          ...(wh ? [fact(`За ${SLEEPER_DELAY_MINUTES[0]} хв до Sleepers`, plan.unpriced ? null : isk(plan.valueInTime), 'calculated', 'ISK', `${num(plan.m3InTime, 0)} м³, дорожчі хмари першими`)] : []),
          fact('Потенційно за годину на сайті', plan.unpriced || perHourIsk === null ? null : isk(perHourIsk), 'calculated', 'ISK'),
        ] : [],
        tables: [{ title: 'Хмари сайту', origin: 'static', note: 'Обсяги з таблиць вікі EVE University; ціни з ринку ESI.', columns: ['Газ', 'м³ у хмарі', 'ISK/м³ (краща форма, продаж у ордери купівлі)'], rows: clouds.map((c) => [name(c.typeId), num(c.m3, 0), num(c.iskPerM3)]) }],
        text: [`Де: ${site.where}. Небезпека: ${site.hazard}.${site.damage ? ` Вибух хмари: ${site.damage}.` : ''}${site.sleepers ? ` Sleepers: ${site.sleepers.count ?? '?'} шт., DPS ${site.sleepers.dps ?? '?'}.` : ''}`],
      },
    ],
    sources: [...marketSources(rows), { name: 'EVE University Wiki: газові сайти', url: 'https://wiki.eveuniversity.org/Gas_cloud_harvesting' }],
    warnings: [...(site.conflict ? [site.conflict] : []), ...(wh ? [`Sleepers приходять зазвичай через ${SLEEPER_DELAY_MINUTES[0]}–${SLEEPER_DELAY_MINUTES[1]} хвилин.`] : []), ...(y?.missing.length ? [`Бракує навичок: ${y.missing.map(([s, l]) => `${s} ${l}`).join(', ')}.`] : [])],
    missing: [...missingFromRows(rows.filter((r) => clouds.some((c) => c.typeId === r.r.id))), ...(pilot.skillsFrom ? [] : ['Навички не з гри: введені вручну або межі Alpha.'])],
    methodology: [
      'Цикл = базовий × (1 − роль корабля) × Π(1 − бонус навички × рівень) × Π(1 − імпланти газу). До трюму за годину = модулі × м³ за цикл × 3600 / цикл.',
      'Залишок: частка циклу, що згорає (шанс × множник), зменшує, скільки газу сайт дасть, а не скільки приходить за цикл. Це припущення, вікі не описує точної механіки.',
      'Хмари збираються від дорожчої ISK/м³ до дешевшої. Якщо загальна кількість сайту менша за суму хмар, хмари зменшено пропорційно.',
    ],
    limitations: ['Без перельоту, розвантаження, бустів і інших гравців на сайті.', 'У сайтах із вибухами хмар потрібен танк, це не враховано.'],
    request: 'Проаналізуйте цей звіт NEXORA про збір газу. Перевірте розрахунок циклу, кількості модулів і вартості сайту, оцініть ризик (Sleepers, вибухи хмар, інші гравці) і чи варто брати інший корабель, модуль або сайт.',
    payload: { site: site.id, yield: y, plan },
  };
}

function gasPricesReport(p: MiningPrefs): Built {
  const rows = resourceRows(GASES.filter((g) => g.kind === p.gasKind), marketStore.get(), clock.get());
  return {
    module: { id: 'gas-prices', title: `вартість газу: ${GAS_KIND_LABELS[p.gasKind]}` },
    parameters: marketFacts(),
    sections: [{ title: 'Газ за ISK/м³', tables: [resourceTable(rows, null, GAS_KIND_LABELS[p.gasKind])] }],
    sources: marketSources(rows),
    missing: missingFromRows(rows),
    methodology: ['ISK/м³ = найкраща ціна ордера купівлі після податку / об\'єм одиниці. Стиснена форма перерахована на м³ сирого газу, бо стиснення зберігає кількість одиниць.'],
    request: 'Проаналізуйте ціни газу з цього звіту NEXORA. Який газ вигідніше збирати й продавати, сирим чи стисненим, з урахуванням ліквідності й свіжості цін? Які ризики?',
  };
}

function Calculator() {
  const p = useStore(miningStore);
  const prices = useGasPrices();
  const pilot = usePilot(gasSetup(p).skillNames);
  const { ship, modules, module, skillNames, site, y, clouds, wh, plan, perHourIsk } = gasState(p, prices, pilot);
  return (
    <>
      <Panel icon="fleet" title="Корабель і пілот">
        <div className="fields">
          <Select label="Корабель" value={ship.id} options={MINING_SHIPS.map((s) => [s.id, s.name] as const)} onChange={(gasShipId) => set({ gasShipId, gasCount: null })} />
          <Select label="Модуль" value={module?.id ?? 0} options={modules.length ? modules.map((m) => [m.id, m.name] as const) : [[0, 'немає придатних'] as const]} onChange={(gasModuleId) => set({ gasModuleId })} />
          <NumberInput label={`Скільки модулів${y ? `, можна до ${y.limit}` : ''}`} whole min={0} max={8} value={p.gasCount ?? y?.limit ?? 0} onChange={(n) => set({ gasCount: n })} />
          <Select label="Сайт" value={site.id} options={GAS_SITES.map((s) => [s.id, `${s.name} (${GAS_KIND_LABELS[s.kind]})`] as const)} onChange={(gasSiteId) => set({ gasSiteId })} />
        </div>
        <PilotFields page="gas" names={skillNames} kind="gas" ship={ship} pilot={pilot} />
        <BoostFields gas />
        <p className="dim">Один газовий модуль на кожен рівень {GAS_SKILL}. Scoop ставиться в турель, Harvester лише на баржі.</p>
      </Panel>
      {!module || !y ? <Panel><Empty>{ship.name} не має місця для газових модулів.</Empty></Panel> : (
        <Panel icon="gas" title="Збір" side={<PriceButton />}>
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
            Вартість за найкращою з двох форм, сирою чи стисненою, у ордери купівлі після податку. Хмари з недорогим газом рахуються останніми. Імпланти газу й бустер флоту скорочують цикл. Не враховано: бустери-препарати,
            переліт, розвантаження, інших гравців на сайті. У сайтах із вибухами хмар потрібен танк. Це оцінка за поточними цінами, а не обіцянка доходу.
          </p>
        </Panel>
      )}
    </>
  );
}
