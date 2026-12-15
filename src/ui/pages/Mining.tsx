import { useEffect, useMemo } from 'react';
import { valueOfVolume } from '../../core/finance';
import { fmtAge, fmtDateTime, fmtPct, fmtPrice, fmtQty } from '../../core/format';
import {
  ALPHA_LIMITS, GAS_KIND_LABELS, GAS_KINDS, GASES, MINING_SHIPS, MINING_UPGRADES, ORE_KIND_LABELS, ORE_KINDS, ORE_MODULES, ORES, oreYield, priceIds, YIELD_SKILLS,
  type GasKind, type OreKind, type Resource,
} from '../../core/mining';
import { compressedPerRawM3, valueResource, type ResourceValue } from '../../core/resource';
import { batch, cancelBatch, clock, currentHub, loadPrices, marketStore, miningStore, settingsStore, showCached, type MarketInput, type MiningPrefs } from '../../state/app';
import { useStore } from '../../state/store';
import { Badge, Empty, ItemLink, LiquidityBadge, NumberInput, Panel, Progress, Select, Stat } from '../components';
import { Sources } from '../intel';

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
  title: string;
  lead: string;
  list: readonly Resource<K>[];
  kinds: readonly K[];
  labels: Record<K, string>;
  kind: K;
  setKind: (k: K) => void;
}

function ResourceTable<K extends string>({ owner, title, lead, list, kinds, labels, kind, setKind }: Props<K>) {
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
      <div className="page-head">
        <div><h1>{title}</h1><p>{lead}</p></div>
      </div>
      <Panel title="Вартість за м³" side={<span className="dim">ринок {currentHub().short}</span>}>
        <div className="toolbar">
          <Select label="Група" value={kind} options={kinds.map((k) => [k, labels[k]] as const)} onChange={setKind} />
          <button type="button" className="btn primary" onClick={() => (running ? cancelBatch() : void loadPrices(ids, owner))}>{running ? 'Зупинити' : `Оновити ціни (${ids.length})`}</button>
        </div>
        {running && <Progress done={b.done} total={b.total} label={`Завантажено ${b.done} з ${b.total}`} />}
        {stale > 0 && <p className="notice warn">Застарілі або збережені дані в {stale} з {rows.length} рядків. Наведіть на позначку віку, щоб побачити причину. Оцінки за ними можуть не збігатися з ринком.</p>}
        <p className="dim">
          «Зараз» це продаж у найкращий ордер купівлі після податку {settings.fees.salesTax}%. Стиснена руда перерахована на м³ сирої: одиниця зберігає кількість, змінюється лише об'єм.
          «Через ордер» враховує ще брокера {settings.fees.sellBroker}% і не гарантує продажу. Усе це потенційна вартість, а не прибуток.
        </p>
        {loaded === 0 ? <Empty>Цін ще немає. Натисніть «Оновити ціни»: ордери з'являться за кілька секунд, історія для тренду й ліквідності довантажується повільніше.</Empty> : (
          <div className="table-scroll">
            <table className="grid">
              <thead>
                <tr><th>Ресурс</th><th>м³ за од.</th><th>Сира зараз, ISK/м³</th><th>Стиснена зараз, ISK/м³ сирої</th><th>Краща форма</th><th>Через ордер, ISK/м³</th><th>Тренд 30 днів</th><th>Ліквідність</th><th>Дані</th></tr>
              </thead>
              <tbody>
                {rows.map((x) => {
                  const lead = x.bestForm === 'compressed' ? x.compressed : x.raw;
                  return (
                    <tr key={x.r.id}>
                      <th scope="row"><ItemLink id={x.r.id} name={x.r.name} /></th>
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
          {owner === 'ore' ? 'Склад поясів залежить від частини всесвіту, безпеки системи та класу безпеки нуль-регіонів, тому окремого стовпця «де шукати» тут немає: дивіться таблиці за посиланням.' : 'Де ростуть хмари, описано за посиланням і в розвідці.'}
        </Sources>
      </Panel>
    </>
  );
}

const skillsOf = (p: MiningPrefs) => {
  const ship = MINING_SHIPS.find((s) => s.id === p.shipId) ?? MINING_SHIPS[0]!;
  const module = ORE_MODULES.find((m) => m.id === p.moduleId) ?? ORE_MODULES[0]!;
  const names = [...new Set([...YIELD_SKILLS, ...ship.oreSkills.map((s) => s[0]), ...ship.holdSkills.map((s) => s[0]), ...ship.required.map((s) => s[0]), ...module.required.map((s) => s[0])])];
  return { ship, module, names };
};

function Calculator({ rows }: { rows: ResourceRow[] }) {
  const p = useStore(miningStore);
  const set = (patch: Partial<MiningPrefs>) => miningStore.set((x) => ({ ...x, ...patch }));
  const { ship, module, names } = skillsOf(p);
  const level = (n: string) => p.skills[n] ?? ALPHA_LIMITS[n] ?? 0;
  const skills = Object.fromEntries(names.map((n) => [n, level(n)]));
  const count = p.count ?? (ship.turrets || ship.highSlots);
  const y = oreYield({ ship, module, count, upgrades: p.upgrades, skills });
  const priced = rows.filter((r) => r.best !== null);
  const target = priced.find((r) => r.r.id === p.oreId) ?? priced[0] ?? null;
  const perHour = target ? valueOfVolume(y.perHour, target.best) : null;
  return (
    <Panel title="Калькулятор видобутку">
      <div className="fields">
        <Select label="Корабель" value={ship.id} options={MINING_SHIPS.map((s) => [s.id, s.name] as const)} onChange={(shipId) => set({ shipId, count: null })} />
        <Select label="Модуль" value={module.id} options={ORE_MODULES.map((m) => [m.id, m.name] as const)} onChange={(moduleId) => set({ moduleId })} />
        <NumberInput label="Скільки модулів" whole min={0} max={8} value={count} onChange={(n) => set({ count: n })} />
        <Select label="Руда для оцінки" value={target?.r.id ?? 0} options={priced.length ? priced.map((r) => [r.r.id, r.r.name] as const) : [[0, 'спершу оновіть ціни'] as const]} onChange={(oreId) => set({ oreId })} />
      </div>
      <p className="dim">Кількість модулів перевірте у вікні корабля: для барж SDE не дає числа турелей, тому стоїть кількість верхніх слотів.</p>
      <div className="fields">
        {names.map((n) => <NumberInput key={n} label={`${n}${ALPHA_LIMITS[n] !== undefined ? `, Alpha до ${ALPHA_LIMITS[n]}` : ''}`} whole min={0} max={5} value={level(n)} onChange={(v) => set({ skills: { ...p.skills, [n]: v } })} />)}
      </div>
      <div className="chips" role="group" aria-label="Mining Laser Upgrade">
        {MINING_UPGRADES.map((u) => (
          <button key={u.id} type="button" aria-pressed={p.upgrades.includes(u.id)} onClick={() => set({ upgrades: p.upgrades.includes(u.id) ? p.upgrades.filter((x) => x !== u.id) : [...p.upgrades, u.id].slice(-3) })}>{u.name} +{u.bonus}%</button>
        ))}
      </div>
      <dl className="stats">
        <Stat label="За цикл одного модуля" note={`цикл ${fmtQty(module.cycle)} с`}>{fmtQty(Math.round(y.perCycle * 10) / 10)} м³</Stat>
        <Stat label="За годину" note="разом із середнім внеском критичних циклів">{fmtQty(Math.round(y.perHour))} м³</Stat>
        <Stat label="Трюм заповниться" note={`${fmtQty(Math.round(y.hold))} м³`}>{y.fillMinutes === null ? '—' : `${fmtQty(Math.round(y.fillMinutes))} хв`}</Stat>
        <Stat label="Потенційно за годину" tone="accent" note={target ? `${target.r.name}, ${target.bestForm === 'compressed' ? 'стиснена' : 'сира'}, продаж у ордери купівлі` : 'немає цін'}>{perHour === null ? '—' : `${fmtPrice(perHour)} ISK`}</Stat>
      </dl>
      {y.missing.length > 0 && <p className="notice warn">Не вистачає навичок: {y.missing.map(([s, l]) => `${s} ${l}`).join(', ')}.</p>}
      {module.residueChance > 0 && <p className="notice info">{module.name} з імовірністю {module.residueChance}% за цикл знищує додатково {module.residueMultiplier}× видобутого в астероїді. Ваш видобуток від цього не менший, але поле вичерпується швидше.</p>}
      <p className="dim">Не враховано: імпланти, бустери, флотові бонуси, Mining Precision, бонуси барж до тривалості циклу, переліт і розвантаження. Покращення лазерів пораховано без штрафу за стекування. Це оцінка за поточними цінами, а не обіцянка доходу.</p>
    </Panel>
  );
}

export function Ore() {
  const p = useStore(miningStore);
  const data = useStore(marketStore);
  const now = useStore(clock);
  const shown = useMemo(() => ORES.filter((r) => r.kind === p.oreKind), [p.oreKind]);
  const rows = useMemo(() => resourceRows(shown, data, now), [shown, data, now]);
  return (
    <>
      <ResourceTable<OreKind> owner="ore" title="Руда" lead="Скільки дає кубометр руди в сирому й стисненому вигляді за поточними ордерами, і скільки накопає ваш корабель." list={ORES} kinds={ORE_KINDS} labels={ORE_KIND_LABELS} kind={p.oreKind} setKind={(oreKind) => miningStore.set((x) => ({ ...x, oreKind }))} />
      <Calculator rows={rows} />
    </>
  );
}

export function Gas() {
  const p = useStore(miningStore);
  return (
    <ResourceTable<GasKind> owner="gas" title="Газ" lead="Вартість кубометра газу в сирому й стисненому вигляді. Небезпеки газових сайтів описані в розвідці, на сторінці сигнатур." list={GASES} kinds={GAS_KINDS} labels={GAS_KIND_LABELS} kind={p.gasKind} setKind={(gasKind) => miningStore.set((x) => ({ ...x, gasKind }))} />
  );
}
