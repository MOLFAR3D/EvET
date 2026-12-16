import { useEffect, useMemo } from 'react';
import { valueOfVolume } from '../../core/finance';
import { fmtAge, fmtDateTime, fmtPct, fmtPrice, fmtQty } from '../../core/format';
import {
  ALPHA_LIMITS, CRYSTAL_GRADES, crystalCycles, crystalFor, crystalGradeLabel, type CrystalGrade, type MiningCrystal, type MiningModule, ICE_SKILL, ICE_UPGRADES, MINING_IMPLANTS, iceModulesFor, iceYield, isBarge, isDeepCore, minesKind, MINING_SHIPS, MINING_UPGRADES, moduleSlots, ORE_KIND_LABELS, ORE_KINDS, oreModulesFor, ORES, oreYield, priceIds, YIELD_SKILLS,
  type OreKind, type Resource,
} from '../../core/mining';
import { compressedPerRawM3, valueResource, type ResourceValue } from '../../core/resource';
import { batch, cancelBatch, clock, currentHub, loadPrices, marketStore, miningStore, settingsStore, showCached, type MarketInput, type MiningPrefs } from '../../state/app';
import { PilotFields, usePilot } from '../SkillSource';
import { BoostFields, useBoost } from '../Boost';
import { usePageExport } from '../AiExport';
import { fact, num } from '../../core/report';
import { boostFacts, fitFacts, marketFacts, marketSources, MINING_LIMITS, MINING_METHOD, missingFromRows, pilotFacts, rateOf, resourceTable, type Built, type PerHour } from '../reports/mining';
import { activeShip, characterStore } from '../../state/capsuleer';
import { useStore } from '../../state/store';
import { Badge, Empty, ExpertOnly, ItemLink, LiquidityBadge, ModeSwitch, NumberInput, Panel, Progress, Select, Stat, PageHeader } from '../components';
import { RefRow, Sources, spacesText } from '../intel';
import { ORE_CHECKED, ORE_WHERE } from '../../core/intel/oreLocations';
import { SOURCES } from '../../core/intel/common';

export interface ResourceRow {
  r: Resource<string>;
  raw: ResourceValue | null;
  compressed: ResourceValue | null;
  /** ISK per m³ of the raw resource, sold to buy orders now, in the better of the two forms. */
  best: number | null;
  bestForm: 'raw' | 'compressed' | null;
  /** Through a sell order at the current best price, better form. */
  order: number | null;
  problem: string | null;
}

const value = (id: number | null, volume: number | null, data: ReadonlyMap<number, MarketInput>, now: number) => {
  const d = id === null ? undefined : data.get(id);
  return d && volume ? valueResource(volume, d.book, d.history, settingsStore.get(), now) : null;
};

export function resourceRows(list: readonly Resource<string>[], data: ReadonlyMap<number, MarketInput>, now: number): ResourceRow[] {
  return list.map((r) => {
    const raw = value(r.id, r.volume, data, now);
    const compressed = value(r.compressedId, r.compressedVolume, data, now);
    const c = compressedPerRawM3(compressed, r.volume);
    const cOrder = compressed?.netOrderM3 == null || !r.compressedVolume ? null : (compressed.netOrderM3 * r.compressedVolume) / r.volume;
    const rawNow = raw?.netM3 ?? null;
    const bestForm: ResourceRow['bestForm'] = rawNow === null && c === null ? null : (c ?? -Infinity) > (rawNow ?? -Infinity) ? 'compressed' : 'raw';
    const order = Math.max(raw?.netOrderM3 ?? -Infinity, cOrder ?? -Infinity);
    const problem = [r.id, r.compressedId].map((id) => (id === null ? undefined : data.get(id)?.problem)).find(Boolean) ?? null;
    return { r, raw, compressed, best: bestForm === 'compressed' ? c : rawNow, bestForm, order: Number.isFinite(order) ? order : null, problem };
  }).sort((a, b) => (b.best ?? -1) - (a.best ?? -1) || a.r.name.localeCompare(b.r.name));
}

const M3 = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 4 });
const FRESH = { fresh: ['Актуальні', 'ok'], aging: ['З кешу', 'info'], stale: ['Застарілі', 'warn'] } as const;
function Age({ row, now }: { row: ResourceRow; now: number }) {
  const v = row.bestForm === 'compressed' ? row.compressed : row.raw ?? row.compressed;
  if (!v) return <span className="dim">немає</span>;
  const [label, tone] = FRESH[row.problem ? 'stale' : v.freshness];
  return <Badge tone={tone} title={`${row.problem ?? ''} Ордери від ESI ${fmtDateTime(v.at)}`.trim()}>{label}, {fmtAge(now - v.at)}</Badge>;
}

interface Props<K extends string> {
  owner: 'ore' | 'gas';
  /** Without a title the page draws its own heading. */
  title?: string;
  lead?: string;
  list: readonly Resource<K>[];
  kinds: readonly K[];
  labels: Record<K, string>;
  kind: K;
  setKind: (k: K) => void;
  /** m³ an hour of the chosen fit, or of the fit per ore (crystals): adds the potential ISK an hour of each row. */
  m3PerHour?: PerHour;
}


export function ResourceTable<K extends string>({ owner, title, lead, list, kinds, labels, kind, setKind, m3PerHour = null }: Props<K>) {
  const data = useStore(marketStore);
  const settings = useStore(settingsStore);
  const b = useStore(batch);
  const now = useStore(clock);
  const shown = useMemo(() => list.filter((r) => r.kind === kind), [list, kind]);
  const ids = useMemo(() => priceIds(shown), [shown]);
  const key = ids.join();
  useEffect(() => void showCached(ids), [key]);
  const rows = useMemo(() => resourceRows(shown, data, now), [shown, data, now, settings]);
  const running = b.running && b.owner === owner;
  const loaded = rows.filter((r) => r.raw || r.compressed).length;
  const stale = rows.filter((r) => r.problem || r.raw?.freshness === 'stale' || r.compressed?.freshness === 'stale').length;
  return (
    <>
      {title && (
        <PageHeader icon={owner === 'gas' ? 'gas' : 'ore'} title={title} lead={lead} />
      )}
      <Panel icon="trading" title="Вартість за м³" side={<span className="dim">ринок {currentHub().short}</span>}>
        <div className="toolbar">
          <Select label="Група" value={kind} options={kinds.map((k) => [k, labels[k]] as const)} onChange={setKind} />
          <button type="button" className="btn primary" onClick={() => (running ? cancelBatch() : void loadPrices(ids, owner))}>{running ? 'Зупинити' : `Оновити ціни (${ids.length})`}</button>
        </div>
        {running && <Progress done={b.done} total={b.total} label={`Завантажено ${b.done} з ${b.total}`} />}
        {stale > 0 && <p className="notice warn">Застарілі або збережені дані в {stale} з {rows.length} рядків. Наведіть на позначку віку, щоб побачити причину. Оцінки за ними можуть не збігатися з ринком.</p>}
        {typeof m3PerHour === 'number' && <p className="dim">«Потенційно ISK/год»: {fmtQty(Math.round(m3PerHour))} м³ за годину з налаштування вище, продані кращою формою в ордери купівлі зараз. Без перельоту й розвантаження.</p>}
        {typeof m3PerHour === 'function' && <p className="dim">«Потенційно ISK/год»: м³ за годину з налаштування вище з кристалом, що підходить саме до цієї руди, продані кращою формою в ордери купівлі зараз. Наведіть на суму, щоб побачити м³ за годину. Без перельоту й розвантаження.</p>}
        <p className="dim">
          «Зараз» це продаж у найкращий ордер купівлі після податку {settings.fees.salesTax}%. Стиснена руда перерахована на м³ сирої: одиниця зберігає кількість, змінюється лише об'єм.
          «Через ордер» враховує ще брокера {settings.fees.sellBroker}% і не гарантує продажу. Усе це потенційна вартість, а не прибуток.
        </p>
        {loaded === 0 ? <Empty icon={owner === 'gas' ? 'gas' : 'ore'}>Цін ще немає. Натисніть «Оновити ціни»: ордери з'являться за кілька секунд, історія для тренду й ліквідності довантажується повільніше.</Empty> : (
          <div className="table-scroll">
            <table className="grid">
              <thead>
                <tr><th>Ресурс</th>{m3PerHour !== null && <th>Потенційно ISK/год</th>}<th>м³ за од.</th><th>Сира зараз, ISK/м³</th><th>Стиснена зараз, ISK/м³ сирої</th><th>Краща форма</th><th>Через ордер, ISK/м³</th><th>Тренд 30 днів</th><th>Ліквідність</th><th>Дані</th></tr>
              </thead>
              <tbody>
                {rows.map((x) => {
                  const lead = x.bestForm === 'compressed' ? x.compressed : x.raw;
                  return (
                    <tr key={x.r.id}>
                      <th scope="row"><ItemLink id={x.r.id} name={x.r.name} /></th>
                      {m3PerHour !== null && (() => { const r = rateOf(m3PerHour, x.r.id); return <td className="accent" title={r === null ? undefined : `${fmtQty(Math.round(r))} м³ за годину`}>{r === null ? '—' : fmtPrice(valueOfVolume(r, x.best))}</td>; })()}
                      <td>{M3.format(x.r.volume)}</td>
                      <td>{fmtPrice(x.raw?.netM3 ?? null)}</td>
                      <td>{x.r.compressedId ? fmtPrice(compressedPerRawM3(x.compressed, x.r.volume)) : <span className="dim">немає</span>}</td>
                      <td>{x.bestForm === null ? '—' : x.bestForm === 'compressed' ? 'Стиснена' : 'Сира'}</td>
                      <td>{fmtPrice(x.order)}</td>
                      <td>{lead?.trend30 == null ? '—' : fmtPct(lead.trend30)}</td>
                      <td><LiquidityBadge v={lead?.liquidity ?? 'none'} /></td>
                      <td><Age row={x} now={now} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Sources ids={owner === 'ore' ? ['sde', 'esi', 'ore'] : ['sde', 'esi', 'gas']}>
          {owner === 'ore' ? 'Де шукати кожну руду, дивіться в блоці «Де шукати» нижче.' : 'Де ростуть хмари, описано за посиланням і в розвідці.'}
        </Sources>
      </Panel>
    </>
  );
}

const skillsOf = (p: MiningPrefs, ice: boolean) => {
  const ship = MINING_SHIPS.find((s) => s.id === p.shipId) ?? MINING_SHIPS[0]!;
  const fits = ice ? iceModulesFor(ship) : oreModulesFor(ship);
  // A module the ship cannot fit is replaced by the first one it can, so the numbers never mix hulls and tools.
  const module = fits.find((m) => m.id === (ice ? p.iceModuleId : p.moduleId)) ?? fits[0] ?? null;
  const own = ice ? [ICE_SKILL, ...ship.iceTimeSkills.map((s) => s[0])] : [...YIELD_SKILLS, ...ship.oreSkills.map((s) => s[0]), ...ship.oreTimeSkills.map((s) => s[0])];
  const names = [...new Set([...own, ...ship.holdSkills.map((s) => s[0]), ...ship.required.map((s) => s[0]), ...(module?.required.map((s) => s[0]) ?? [])])];
  return { ship, module, fits, names };
};

/** Ship, modules, skills, implants and rigs of the ore page, and what they mine in an hour. */
function useFit(ice: boolean) {
  const p = useStore(miningStore);
  const { ship, module, fits, names } = skillsOf(p, ice);
  const pilot = usePilot(names);
  const count = Math.min(p.count ?? moduleSlots(ship), moduleSlots(ship));
  const boost = useBoost();
  const common = { ship, count, skills: pilot.skills, implants: pilot.implants, rigs: p.rigs, boost };
  const ore = module && !ice ? oreYield({ ...common, module, upgrades: p.upgrades }) : null;
  const icy = module && ice ? iceYield({ ...common, module, upgrades: p.iceUpgrades }) : null;
  // Mercoxit yields nothing to a module that is not a deep core one.
  const blocked = !ice && module !== null && !minesKind(module, p.oreKind);
  // With crystals the yield depends on the ore: each row gets the crystal of its family, as loaded in the game.
  const grade = !ice && module?.charges.length && p.crystal ? p.crystal : null;
  const perOre = (id: number): number | null => {
    if (!module || ice) return null;
    const r = ORES.find((o) => o.id === id);
    if (r && !minesKind(module, r.kind as OreKind)) return null;
    const v = grade ? oreYield({ ...common, module, upgrades: p.upgrades, crystal: crystalFor(module, id, grade) }).perHour : ore?.perHour ?? null;
    return v && v > 0 ? v : null;
  };
  // One crystal of the shown ore group, for the headline numbers: all families of a grade share their figures.
  const sample = grade && module ? ORES.filter((r) => r.kind === p.oreKind).map((r) => crystalFor(module, r.id, grade)).find((c) => c !== null) ?? null : null;
  const crystalYield = sample && module ? oreYield({ ...common, module, upgrades: p.upgrades, crystal: sample }) : null;
  const rate: PerHour = ice ? (icy && icy.perHour > 0 ? icy.perHour : null) : !ore || ore.perHour <= 0 ? null : grade ? perOre : blocked ? null : ore.perHour;
  return { p, ship, module, fits, names, pilot, count, ore, icy, y: ore ?? icy, boost, blocked, grade, rate, crystalYield };
}

function FitPanel({ fit, ice }: { fit: ReturnType<typeof useFit>; ice: boolean }) {
  const { p, ship, module, fits, names, pilot, count, ore, icy, y, boost, blocked } = fit;
  const set = (patch: Partial<MiningPrefs>) => miningStore.set((x) => ({ ...x, ...patch }));
  useStore(characterStore);
  const current = activeShip();
  const currentFit = current ? MINING_SHIPS.find((s) => s.id === current.typeId) : undefined;
  const upgrades = ice ? ICE_UPGRADES : MINING_UPGRADES;
  const chosen = ice ? p.iceUpgrades : p.upgrades;
  const toggle = (id: number) => {
    const next = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id].slice(-3);
    set(ice ? { iceUpgrades: next } : { upgrades: next });
  };
  const extras = y?.extras;
  // Implants of the clone meant for other work (gas on the ore page) are simply not used, not a problem.
  const kind = ice ? 'ice' : 'ore';
  const dropped = (extras?.dropped ?? []).filter((n) => (MINING_IMPLANTS.find((x) => x.name === n)?.kind ?? kind) === kind);
  return (
    <Panel icon="fleet" title="Корабель і пілот" side={<span className="dim">{ice ? 'лід' : 'руда'}</span>}>
      <div className="fields">
        <Select label="Корабель" value={ship.id} options={MINING_SHIPS.map((s) => [s.id, s.name] as const)} onChange={(shipId) => set({ shipId, count: null })} />
        {module && <Select label="Модуль" value={module.id} options={fits.map((m) => [m.id, m.name] as const)} onChange={(id) => set(ice ? { iceModuleId: id } : { moduleId: id })} />}
        <NumberInput label="Скільки модулів" whole min={0} max={moduleSlots(ship)} value={count} onChange={(n) => set({ count: n })} />
        {!ice && module && module.charges.length > 0 && <Select label="Кристал" value={p.crystal} options={[['', 'Без кристала'], ...CRYSTAL_GRADES.map((g) => [g, crystalGradeLabel(g)] as const)]} onChange={(crystal) => set({ crystal })} hint="Модулі Modulated заряджають кристал під родину руди. NEXORA для кожної руди в таблиці бере кристал її родини цього типу. Type A: звичайний видобуток; B: більше відходів, коротший цикл; C: мало руди й багато відходів." />}
      </div>
      {currentFit && currentFit.id !== ship.id && <p className="dim">Зараз пілот у {currentFit.name} ({current!.name}). <button type="button" className="btn small" onClick={() => set({ shipId: currentFit.id, count: null })}>Рахувати для нього</button></p>}
      {!module && <p className="notice warn">{ship.name} не має місць для {ice ? 'інструментів льоду' : 'цих модулів'}.</p>}
      <p className="dim">{isBarge(ship) ? `Баржі й ексгумери ставлять ${ice ? 'Ice Harvester' : 'strip miner'} у верхні слоти: їх ${ship.highSlots}.` : `Модулі стоять на турелях: їх ${ship.turrets}.`} Бонуси корабля, імплантів і ригів взято з SDE.</p>
      <ExpertOnly page="ore" what="Покращення в нижніх слотах" changed={chosen.length > 0} summary={`Покращень ${chosen.length}`}>
        <div className="chips" role="group" aria-label={ice ? 'Ice Harvester Upgrade' : 'Mining Laser Upgrade'}>
          {upgrades.map((u) => <button key={u.id} type="button" aria-pressed={chosen.includes(u.id)} onClick={() => toggle(u.id)}>{u.name} {ice ? '−' : '+'}{u.bonus}%</button>)}
        </div>
      </ExpertOnly>
      <PilotFields page="ore" names={names} kind={ice ? 'ice' : 'ore'} ship={ship} pilot={pilot} />
      <BoostFields />
      {blocked && <p className="notice warn">Mercoxit добувають лише модулі Deep Core ({oreModulesFor(ship).filter(isDeepCore).map((m) => m.name).join(', ') || 'на цьому кораблі їх немає'}). Потрібна навичка Deep Core Mining, недоступна клонам Alpha. З обраним модулем ISK на годину не рахується.</p>}
      {y && (
        <dl className="stats">
          {ore && <Stat label="За цикл одного модуля" note={`цикл ${fmtQty(Math.round(ore.cycle * 10) / 10)} с${boost ? ' з бустом' : ''}${fit.crystalYield ? ', без кристала' : ''}`}>{fmtQty(Math.round(ore.perCycle * 10) / 10)} м³</Stat>}
          {ore && boost && boost.crit > 0 && <Stat label="Шанс критичного циклу" note="з бустом">{fmtQty(Math.round(ore.critChance * 100) / 100)}%</Stat>}
          {icy && <Stat label="Цикл" note="один блок 1 000 м³ за цикл">{fmtQty(Math.round(icy.cycle * 10) / 10)} с</Stat>}
          {icy && <Stat label="Блоків за годину">{fmtQty(Math.round(icy.blocksPerHour * 10) / 10)}</Stat>}
          <Stat label={fit.crystalYield ? 'За годину без кристала' : 'За годину'} tone={blocked || fit.crystalYield ? undefined : 'accent'} note={blocked ? 'інших руд; Mercoxit цим модулем 0' : ore ? 'разом із середнім внеском критичних циклів' : undefined}>{fmtQty(Math.round(y.perHour))} м³</Stat>
          {fit.crystalYield && !blocked && <Stat label="За годину з кристалом" tone="accent" note={`${fmtQty(Math.round(fit.crystalYield.perCycle * 10) / 10)} м³ за цикл ${fmtQty(Math.round(fit.crystalYield.cycle * 10) / 10)} с`}>{fmtQty(Math.round(fit.crystalYield.perHour))} м³</Stat>}
          <Stat label="Трюм заповниться" note={`${fmtQty(Math.round(y.hold))} м³`}>{(fit.crystalYield ?? y).fillMinutes === null ? '—' : `${fmtQty(Math.round((fit.crystalYield ?? y).fillMinutes!))} хв`}</Stat>
        </dl>
      )}
      {extras && (extras.implants.length > 0 || extras.rigs.length > 0) && <p className="dim">Враховано: {[...extras.implants, ...extras.rigs].map((x) => x.name).join(', ')}.</p>}
      {dropped.length > 0 && <p className="notice info">Не діє тут: {dropped.join(', ')}. Зайнятий слот, інший розмір ригу або бракує калібрування.</p>}
      {y && y.missing.length > 0 && <p className="notice warn">Не вистачає навичок: {y.missing.map(([s, l]) => `${s} ${l}`).join(', ')}.{ice && ALPHA_LIMITS[ICE_SKILL] === 0 ? ' Ice Harvesting недоступний клонам Alpha.' : ''}</p>}
      {fit.grade && module && <CrystalNote module={module} grade={fit.grade} kind={p.oreKind} skills={pilot.skills} />}
      {module && !ice && module.residueChance > 0 && <p className="notice info">{module.name} з імовірністю {module.residueChance}% за цикл знищує додатково {module.residueMultiplier}× видобутого в астероїді. Ваш видобуток від цього не менший, але поле вичерпується швидше.</p>}
      <p className="dim">Не враховано: бустери-препарати, переліт і розвантаження, вартість кристалів. Покращення, імпланти й ріги без штрафу за стекування: у SDE атрибути виходу й тривалості циклу позначені як такі, що складаються без штрафу.</p>
    </Panel>
  );
}

function oreReport(fit: ReturnType<typeof useFit>, ice: boolean, rows: ResourceRow[]): Built {
  const { p, ship, module, names, pilot, count, ore, icy, y, boost, blocked, grade, rate } = fit;
  const perHour = y && y.perHour > 0 && !blocked ? y.perHour : null;
  return {
    module: { id: ice ? 'ice' : 'ore', title: ice ? 'видобуток льоду' : `видобуток руди: ${ORE_KIND_LABELS[p.oreKind]}` },
    parameters: [...fitFacts(ship, module, count, ice ? p.iceUpgrades : p.upgrades, ice),
      ...(!ice && module?.charges.length ? [fact('Кристал', grade ? `${crystalGradeLabel(grade)}, родина за рудою` : 'без кристала', 'user', undefined, grade ? 'у таблиці кожна руда рахується з кристалом своєї родини цього типу' : undefined)] : []), ...pilotFacts(names, pilot, p.skills, ice ? 'ice' : 'ore', y?.extras ?? null), ...boostFacts(boost), ...marketFacts()],
    sections: [
      {
        title: 'Вихід корабля',
        facts: y ? [
          ...(ore ? [fact('За цикл одного модуля', num(ore.perCycle, 2), 'calculated', 'м³'), fact('Цикл', num(ore.cycle, 2), 'calculated', 'с')] : []),
          ...(icy ? [fact('Цикл', num(icy.cycle, 2), 'calculated', 'с'), fact('Блоків за годину', num(icy.blocksPerHour, 2), 'calculated')] : []),
          fact(fit.crystalYield ? 'За годину без кристала' : 'За годину', num(y.perHour, 0), 'calculated', 'м³', ore ? 'з середнім внеском критичних циклів' : undefined),
          ...(fit.crystalYield ? [fact('За годину з кристалом', num(fit.crystalYield.perHour, 0), 'calculated', 'м³', 'для руд, до яких підходить кристал')] : []),
          fact('Трюм', num(y.hold, 0), 'calculated', 'м³', 'з навичками корабля'),
          fact('Трюм заповниться', y.fillMinutes === null ? null : num(y.fillMinutes, 1), 'calculated', 'хв'),
        ] : [fact('Вихід', null, 'missing', undefined, `${ship.name} не має місць для цих модулів`)],
      },
      { title: 'Руди за потенційним ISK на годину', tables: [resourceTable(rows, rate, ORE_KIND_LABELS[p.oreKind])] },
      ...(ice ? [] : [{
        title: `Де шукати (EVE University Wiki, звірено ${ORE_CHECKED})`,
        facts: families(p.oreKind).map((f) => ORE_WHERE[f] ? fact(f, ORE_WHERE[f]!.where.join('; '), 'static') : fact(f, null, 'missing', undefined, 'джерело не каже, де трапляється')),
      }]),
    ],
    sources: [...marketSources(rows), ...(ice ? [] : [{ name: `${SOURCES.ore.title}, звірено ${ORE_CHECKED}`, url: SOURCES.ore.url }])],
    warnings: [
      ...(blocked ? ['Mercoxit добувають лише модулі Deep Core: з обраним модулем видобуток нульовий.'] : []),
      ...(y?.missing.length ? [`Бракує навичок: ${y.missing.map(([s, l]) => `${s} ${l}`).join(', ')}. Без них корабель або модуль не працюватиме.`] : []),
      ...(rows.some((x) => x.problem) ? ['Частина цін застаріла або взята з кешу через помилку ESI: дивіться стовпець «Дані ринку».'] : []),
    ],
    missing: [...missingFromRows(rows), ...(pilot.skillsFrom ? [] : ['Навички не з гри: введені вручну або межі Alpha.'])],
    methodology: MINING_METHOD,
    limitations: MINING_LIMITS,
    request: `Проаналізуйте цей звіт NEXORA про ${ice ? 'видобуток льоду' : 'видобуток руди'}. Перевірте розрахунок виходу за годину, чи правильно враховано навички, імпланти, ріги й покращення, і чи немає кращого корабля чи модуля для цього пілота. Порівняйте руди за ISK на годину з урахуванням ліквідності й свіжості цін, назвіть ризики й що варто змінити.`,
    payload: { fit: { ship: ship.id, module: module?.id ?? null, count, upgrades: ice ? p.iceUpgrades : p.upgrades, implants: pilot.implants, rigs: p.rigs }, boost, yield: y, m3PerHour: perHour, crystal: grade },
  };
}

/** Crystal numbers of the chosen grade and the skills the crystals of the shown ores need. */
function CrystalNote({ module, grade, kind, skills }: { module: MiningModule; grade: CrystalGrade; kind: OreKind; skills: Record<string, number> }) {
  const used = [...new Map(ORES.filter((r) => r.kind === kind).map((r) => crystalFor(module, r.id, grade)).filter((c): c is MiningCrystal => c !== null).map((c) => [c.id, c])).values()];
  if (!used.length) return <p className="notice info">Для руд групи «{ORE_KIND_LABELS[kind]}» кристалів {crystalGradeLabel(grade)} під {module.name} немає: рахується без кристала.</p>;
  const c = used[0]!;
  const missing = [...new Map(used.flatMap((x) => x.required).filter(([s, l]) => (skills[s] ?? 0) < l).map((m) => [m[0], m])).values()];
  return (
    <>
      <p className="dim">
        Кристал {crystalGradeLabel(grade)}: видобуток модуля ×{c.yield.toLocaleString('uk-UA')}{c.cycle !== 1 ? `, цикл ×${c.cycle.toLocaleString('uk-UA')}` : ''}, відходи +{c.residueBonus.toLocaleString('uk-UA')}%.
        Ламається в середньому за {fmtQty(Math.round(crystalCycles(c)))} циклів. Для цієї групи: {used.map((x) => x.name).join(', ')}.
      </p>
      {missing.length > 0 && <p className="notice warn">Для кристалів бракує навичок: {missing.map(([s, l]) => `${s} ${l}`).join(', ')}. Без них кристал не зарядити.</p>}
    </>
  );
}

const families = (kind: OreKind) => [...new Set(ORES.filter((r) => r.kind === kind).map((r) => r.family))];

/** Where the ores of the chosen group are met, from EVE University Wiki. */
function OreWherePanel({ kind }: { kind: OreKind }) {
  const list = families(kind);
  const known = list.filter((f) => ORE_WHERE[f]);
  const unknown = list.filter((f) => !ORE_WHERE[f]);
  return (
    <Panel icon="discover" title="Де шукати" side={<span className="dim">{ORE_KIND_LABELS[kind]}</span>}>
      {kind === 'ice' && <p>Лід росте в окремих аномаліях льоду, склад залежить від регіону. Таблиця розподілу є на сторінці <a href={SOURCES.ice.url} target="_blank" rel="noreferrer">{SOURCES.ice.title}</a>.</p>}
      {kind.startsWith('moon') && <p>Місячну руду не знайти в поясах: її відколює від місяця структура з Moon Drill, і поле з'являється біля неї за розкладом власника. Подробиці на сторінці <a href={SOURCES.moon.url} target="_blank" rel="noreferrer">{SOURCES.moon.title}</a>.</p>}
      {known.map((f) => (
        <RefRow key={f} name={f} open={known.length <= 3} marks={spacesText(ORE_WHERE[f]!.space)}>
          <ul>{ORE_WHERE[f]!.where.map((w) => <li key={w}>{w}</li>)}</ul>
        </RefRow>
      ))}
      {unknown.length > 0 && kind !== 'ice' && !kind.startsWith('moon') && <p className="dim">Джерело не каже, де трапляються: {unknown.join(', ')}.</p>}
      {known.length > 0 && <p className="dim">Склад конкретного поясу може відрізнятися: вікі сама просить оновити цю сторінку після Catalyst і згадує винятки. Перевіряйте в грі через Agency або сканер.</p>}
      <p className="sources">Джерело: <a href={SOURCES.ore.url} target="_blank" rel="noreferrer">{SOURCES.ore.title}</a>. Звірено {ORE_CHECKED}.</p>
    </Panel>
  );
}

export function Ore() {
  const p = useStore(miningStore);
  const ice = p.oreKind === 'ice';
  const fit = useFit(ice);
  usePageExport({ file: ice ? 'ice' : 'ore', build: () => oreReport(fit, ice, resourceRows(ORES.filter((r) => r.kind === p.oreKind), marketStore.get(), clock.get())) });
  return (
    <>
      <PageHeader icon="ore" title="Руда й лід" lead="Спершу корабель і навички пілота, далі скільки дає кожна руда за годину саме з цим налаштуванням." actions={<ModeSwitch page="ore" />} />
      <FitPanel fit={fit} ice={ice} />
      <ResourceTable<OreKind> owner="ore" list={ORES} kinds={ORE_KINDS} labels={ORE_KIND_LABELS} kind={p.oreKind} setKind={(oreKind) => miningStore.set((x) => ({ ...x, oreKind }))} m3PerHour={fit.rate} />
      <OreWherePanel kind={p.oreKind} />
    </>
  );
}
