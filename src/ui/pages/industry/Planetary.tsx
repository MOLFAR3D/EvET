import { useEffect, useMemo, useState } from 'react';
import { lineValue, sumIsk } from '../../../core/finance';
import { fmtAge, fmtDateTime, fmtDuration, fmtQty } from '../../../core/format';
import type { Industry, PlanetType } from '../../../core/industry';
import type { ColonyDetail } from '../../../core/capsuleer';
import { colonyPlan, commoditiesOfTier, CUSTOMS_BASE, type ExtractorState, factoryDay, PLANET_LABELS, piChain, planetProducts, planetsNeeded, TIER_LABELS, type PiChainNode } from '../../../core/planetary';
import { batch, cancelBatch, clock, loadPrices, marketStore, settingsStore, showCached } from '../../../state/app';
import { accountsStore, activeStore, characterStore } from '../../../state/capsuleer';
import { industryPrefs, productPrice, setIndustry, skillLevel, typeName } from '../../../state/industry';
import { useStore } from '../../../state/store';
import { Badge, Empty, Isk, NumberInput, Panel, Progress, Segmented, Select, ExpertOnly } from '../../components';
import { RegisterExport } from '../../AiExport';
import { INDUSTRY_REQUEST_TAIL, industrySources, marketAge, marketFeeFacts, skillFacts } from '../../reports/industry';
import { fact, isk } from '../../../core/report';
import { DataNote, IndustryPage, Name, SkillFields } from './common';

const PLANETS = Object.keys(PLANET_LABELS) as PlanetType[];

function ChainView({ n }: { n: PiChainNode }) {
  return (
    <li>
      <Name id={n.typeId} /> <Badge tone="dim">{TIER_LABELS[n.tier]}</Badge> <span className="dim">× {fmtQty(Math.round(n.perUnit * 100) / 100)} на одиницю</span>
      {n.planets.length > 0 && <span className="dim"> · {n.planets.join(', ')}</span>}
      {n.children.length > 0 && <ul className="chain">{n.children.map((c) => <ChainView key={c.typeId} n={c} />)}</ul>}
    </li>
  );
}

const STATE_BADGE: Record<ExtractorState, ['ok' | 'warn' | 'bad' | 'dim', string]> = {
  running: ['ok', 'працює'], ending: ['warn', 'скоро зупиниться'], stopped: ['bad', 'зупинено'], unknown: ['dim', 'без екстракторів'],
};

/** "через 5 год" or "6 год тому". */
const until = (t: number, now: number) => (t > now ? `через ${fmtDuration(t - now)}` : `${fmtDuration(now - t)} тому`);

/** Colony rows for the AI export: planet type, extractor state, next stop and final products a day. */
function colonyRows(ind: Industry, list: { planetId: number; planetType: string }[], details: ColonyDetail[], now: number): (string | number | null)[][] {
  const byId = new Map(details.map((d) => [d.planetId, d]));
  return list.map((x) => {
    const d = byId.get(x.planetId);
    const plan = d ? colonyPlan(ind, d, now) : null;
    return [x.planetType, plan ? STATE_BADGE[plan.state][1] : 'схему не отримано', plan?.nextExpiry != null ? new Date(plan.nextExpiry).toISOString() : null,
      plan ? plan.lines.filter((l) => l.final).map((l) => `${typeName(l.typeId)} ${Math.floor(l.perDay)}`).join('; ') || 'немає' : null];
  });
}

/** The character's colonies: when extractors stop, what each makes a day and its value at market. */
function Colonies({ ind, price }: { ind: Industry; price: (id: number) => number | null }) {
  const chars = useStore(characterStore);
  const active = useStore(activeStore);
  const now = useStore(clock);
  const data = chars[active ?? 0];
  const c = data?.colonies;
  if (!c) return <p className="dim">Колонії персонажа не завантажено. Потрібен дозвіл «Планети» на сторінці <a href="#/pilot">Пілот</a>. NEXORA лише читає колонії й нічого на планетах не змінює.</p>;
  if (!c.value.length) return <p className="dim">У персонажа немає колоній. ESI, отримано {fmtAge(now - c.fetchedAt)}.</p>;
  const details = new Map((data?.colonyDetails?.value ?? []).map((d) => [d.planetId, d]));
  const plans = c.value.map((x) => ({ x, plan: details.has(x.planetId) ? colonyPlan(ind, details.get(x.planetId)!, now) : null }))
    .sort((a, b) => (a.plan?.nextExpiry ?? Infinity) - (b.plan?.nextExpiry ?? Infinity));
  return (
    <>
      <div className="colony-list">
        {plans.map(({ x, plan }) => {
          const [tone, label] = STATE_BADGE[plan?.state ?? 'unknown'];
          const finals = plan?.lines.filter((l) => l.final) ?? [];
          const values = finals.map((l) => { const p = price(l.typeId); return p === null ? null : lineValue(p, Math.floor(l.perDay)); });
          const value = values.length && values.every((v) => v !== null) ? sumIsk(values as number[]) : null;
          return (
            <section key={x.planetId} className={`colony ${plan?.state ?? 'unknown'}`}>
              <header>
                <b>{x.planetType.charAt(0).toUpperCase() + x.planetType.slice(1)} · {ind.systems.get(x.systemId)?.name ?? x.systemId}</b>
                {plan && plan.extractors.length > 0 && <Badge tone={tone}>{label}</Badge>}
              </header>
              {!plan && <p className="dim">Схему колонії ще не отримано: синхронізуйте персонажа.</p>}
              {plan && plan.nextExpiry !== null && (
                <p className={plan.state === 'stopped' ? 'notice danger' : plan.state === 'ending' ? 'notice warn' : 'dim'}>
                  {plan.state === 'stopped' ? 'Екстрактор зупинився ' : 'Перший екстрактор зупиниться '}{until(plan.nextExpiry, now)}, {fmtDateTime(plan.nextExpiry)}.
                </p>
              )}
              {plan && plan.lines.length > 0 && (
                <ul className="plain">
                  {plan.lines.map((l) => (
                    <li key={`${l.source}${l.typeId}`}><Name id={l.typeId} /> <span className="dim">≈ {fmtQty(Math.floor(l.perDay))} за добу · {l.source === 'extractor' ? `екстракторів ${l.pins}` : `фабрик ${l.pins}`}{l.final ? '' : ' · іде у фабрики'}</span></li>
                  ))}
                </ul>
              )}
              {plan && plan.idleFactories > 0 && <p className="dim">Фабрик без схеми: {plan.idleFactories}.</p>}
              {finals.length > 0 && <p>Готова продукція за добу: {value === null ? <span className="dim">немає цін, оновіть ціни нижче</span> : <><Isk v={value} /> <span className="dim">потенційно, до мита й податків</span></>}</p>}
            </section>
          );
        })}
      </div>
      <p className="dim">ESI, отримано {fmtAge(now - c.fetchedAt)}; CCP оновлює колонії раз на 10 хвилин. Вихід екстракторів за планом ESI: справжній вихід змінюється від циклу до циклу й зазвичай менший. Фабрики рахуються так, ніби сировини вистачає. NEXORA лише читає колонії.</p>
    </>
  );
}

function Body({ ind }: { ind: Industry }) {
  const prefs = useStore(industryPrefs);
  const settings = useStore(settingsStore);
  useStore(marketStore);
  const b = useStore(batch);
  const [tier, setTier] = useState(2);
  const [planet, setPlanet] = useState<PlanetType>('Barren');
  const all = useMemo(() => [1, 2, 3, 4].flatMap((t) => commoditiesOfTier(ind, t)), [ind]);
  const ids = useMemo(() => [...ind.pi.tier.keys()], [ind]);
  useEffect(() => void showCached(ids), [ids.join()]);
  const price = productPrice(prefs.sellMode);
  const buyPrice = productPrice('immediate');
  const pi = prefs.pi;
  const setPi = (patch: Partial<typeof pi>) => setIndustry({ pi: { ...pi, ...patch } });
  const rows = commoditiesOfTier(ind, tier).map((id) => {
    const s = ind.pi.byOutput.get(id)!;
    return factoryDay(ind, s, pi.factories, (x) => (x === id ? price(x) : buyPrice(x)), { importRate: pi.importRate, exportRate: pi.exportRate, fees: settings.fees, mode: prefs.sellMode, importInputs: pi.importInputs });
  }).sort((a, b2) => (b2.margin ?? -Infinity) - (a.margin ?? -Infinity));
  const target = ind.pi.byOutput.has(pi.outputId) ? pi.outputId : null;
  const chain = target ? piChain(ind, target) : null;
  const running = b.running && b.owner === 'industry';
  const accounts = useStore(accountsStore);
  const active = useStore(activeStore);
  // ESI does not report the clone state; only the player's own choice caps skills at Alpha levels.
  const alpha = accounts.find((a) => a.characterId === active)?.cloneState === 'alpha';
  const capped = (id: number) => { const l = skillLevel(ind, prefs, id); return alpha ? Math.min(l, ind.alpha.get(id) ?? 0) : l; };
  const ccu = capped(ind.skills['Command Center Upgrades']);
  const ipc = capped(ind.skills['Interplanetary Consolidation']);
  const report = () => {
    const age = marketAge(ids);
    const flat: (string | number | null)[][] = [];
    const walk = (n: PiChainNode, d: number) => { flat.push([`${'  '.repeat(d)}${typeName(n.typeId)}`, TIER_LABELS[n.tier] ?? `P${n.tier}`, Math.round(n.perUnit * 100) / 100, n.planets.join(', ')]); n.children.forEach((c) => walk(c, d + 1)); };
    if (chain) walk(chain, 0);
    const colonies = characterStore.get()[activeStore.get() ?? 0]?.colonies;
    return {
      module: { id: 'planetary', title: 'Планетарна індустрія' },
      location: marketFeeFacts(),
      parameters: [
        fact('Податок митниці на вивіз', pi.exportRate, 'user', '%'), fact('Податок митниці на ввезення', pi.importRate, 'user', '%'),
        fact('Фабрик на товарі', pi.factories, 'user'), fact('Сировину ввозять з інших планет', pi.importInputs, 'user'),
        fact('Продаж', prefs.sellMode === 'immediate' ? 'одразу в ордери купівлі' : 'через свій ордер продажу', 'user'),
        fact('Рівень у таблиці', `P${tier}`, 'user'),
        ...skillFacts(ind, prefs, [ind.skills['Command Center Upgrades'], ind.skills['Interplanetary Consolidation'], ind.skills.Planetology, ind.skills['Advanced Planetology'], ind.skills['Customs Code Expertise']]),
        fact('Планет одночасно', 1 + ipc, 'calculated', undefined, alpha ? 'обмежено рівнями Alpha: стан клону вказав гравець' : undefined),
      ],
      sections: [
        { title: `Фабрика: доба на одному товарі (P${tier})`, tables: [{ title: 'Товари за різницею', origin: 'calculated' as const,
          columns: ['Товар', 'Цикл, хв', 'Вихід за добу', 'Сировина, ISK', 'Мито, ISK', 'Виручка після комісій, ISK', 'Потенційна різниця, ISK'],
          rows: rows.map((d) => [typeName(d.schematic.output), d.schematic.cycle / 60, d.outputQty, isk(d.inputCost), isk(d.customs), isk(d.revenue), isk(d.margin)]) }] },
        ...(chain ? [{ title: `Ланцюг товару ${typeName(chain.typeId)}`, tables: [{ title: 'Ланцюг до сировини', origin: 'static' as const, columns: ['Товар', 'Рівень', 'На одиницю', 'Планети'], rows: flat }],
          text: planetsNeeded(ind, chain).map((x) => `- ${typeName(x.resource)}: ${x.planets.join(', ') || 'невідомо'}`) }] : []),
        ...(colonies ? [{ title: 'Колонії персонажа (дані ESI, не теорія)', text: [`Колоній: ${colonies.value.length}, отримано з ESI ${new Date(colonies.fetchedAt).toISOString()}. Розташування не включено.`],
          tables: [{ title: 'Стан колоній', origin: 'character' as const, columns: ['Тип планети', 'Стан екстракторів', 'Найближча зупинка', 'Кінцеві товари за добу (план гри)'],
            rows: colonyRows(ind, colonies.value, characterStore.get()[activeStore.get() ?? 0]?.colonyDetails?.value ?? [], clock.get()) }] }] : []),
      ],
      sources: industrySources(ind, age.at, age.stale, ['Planetary Industry', 'Planetary Commodities']),
      warnings: age.problem ? [`Частина цін збережена раніше: ${age.problem}`] : [],
      missing: rows.filter((d) => d.margin === null).map((d) => `Ціна для ${typeName(d.schematic.output)} або його сировини: різницю не пораховано.`),
      assumptions: ['Сировина оцінюється за ринком, навіть видобута самим: її можна було продати.', 'Фабрика працює без перерв.', 'Колонії персонажа: вихід екстрактора це запланований грою обсяг на цикл; фабрики вважаються забезпеченими сировиною.'],
      methodology: [`Мито = базова вартість одиниці (${CUSTOMS_BASE.map((v, i) => `${TIER_LABELS[i]} ${v}`).join(', ')} ISK) × ставка; ввезення половина ставки.`, 'Різниця = виручка після комісій − сировина за ринком − мито.'],
      limitations: ['Не враховано час на логістику, перевезення, вартість побудови колоній і ризик у Lowsec і Nullsec.', 'Склад ресурсів конкретної планети різний: відповідність типів планет узято з вікі.'],
      request: `Проаналізуй цей розрахунок планетарної індустрії NEXORA. Перевір мито й різницю, оціни, які товари варто робити з урахуванням кількості планет, часу на обслуговування й ліквідності. ${INDUSTRY_REQUEST_TAIL}`,
      payload: { pi, tier, sellMode: prefs.sellMode, rows: rows.map((d) => ({ output: d.schematic.output, outputQty: d.outputQty, inputCost: d.inputCost, customs: d.customs, revenue: d.revenue, margin: d.margin })), chain },
    };
  };
  return (
    <>
      <RegisterExport spec={{ file: 'planetary', build: report }} />
      <Panel icon="pilot" title="Мої колонії" side={<Badge tone="ok">дані персонажа з ESI</Badge>}><Colonies ind={ind} price={price} /></Panel>
      <p className="dim">Далі теоретичний планувальник: що могла б дати фабрика чи планета за цінами ринку. Ваші справжні колонії він не враховує.</p>
      <Panel icon="trading" title="Ціни й податки" side={<Badge tone="dim">план, теорія</Badge>}>
        <div className="fields">
          <NumberInput label="Податок митниці на вивіз, %" min={0} max={100} value={pi.exportRate} onChange={(exportRate) => setPi({ exportRate })} />
          <NumberInput label="Податок митниці на ввезення, %" min={0} max={100} value={pi.importRate} onChange={(importRate) => setPi({ importRate })} />
          <NumberInput label="Фабрик на цьому товарі" whole min={1} max={100} value={pi.factories} onChange={(factories) => setPi({ factories })} />
        </div>
        <div className="toolbar">
          <Segmented label="Продаж" value={prefs.sellMode} options={[['immediate', 'Продати зараз'], ['passive', 'Через ордер']]} onChange={(sellMode) => setIndustry({ sellMode })} />
          <label><input type="checkbox" checked={pi.importInputs} onChange={(e) => setPi({ importInputs: e.target.checked })} /> Сировину ввозять з інших планет</label>
          <button type="button" className="btn primary" onClick={() => (running ? cancelBatch() : void loadPrices(ids, 'industry', []))}>{running ? 'Зупинити' : `Оновити ціни (${ids.length})`}</button>
        </div>
        {running && <Progress done={b.done} total={b.total} label={`Завантажено ${b.done} з ${b.total}`} />}
        <p className="dim">
          Мито: базова вартість одиниці ({CUSTOMS_BASE.map((v, i) => `${TIER_LABELS[i]} ${fmtQty(v)}`).join(', ')} ISK) × ставка; ввезення половина ставки, вивіз через командний центр у 1,5 раза дорожчий.
          Сировина оцінюється за ринком, навіть видобута самим: її можна було продати.
        </p>
        <ExpertOnly page="industry" what="Навички"><details className="facility"><summary>Навички</summary><SkillFields ind={ind} ids={[ind.skills['Command Center Upgrades'], ind.skills['Interplanetary Consolidation'], ind.skills.Planetology, ind.skills['Advanced Planetology'], ind.skills['Customs Code Expertise']]} /></details></ExpertOnly>
        <p className="dim">
          Планет одночасно: {1 + ipc}. Рівень командного центру до {ccu}.
          {alpha ? ' Персонаж у стані Alpha (так вказали ви): навички PI враховано лише до рівнів Alpha за SDE.' : (ind.alpha.get(ind.skills['Interplanetary Consolidation']) ?? 0) === 0 && ' Для Alpha ці навички за SDE недоступні: колоній буде менше.'}
        </p>
      </Panel>
      <Panel icon="manufacturing" title="Фабрика: доба на одному товарі" side={<Badge tone="dim">план, теорія</Badge>}>
        <Segmented label="Рівень" value={tier} options={[[1, 'P1'], [2, 'P2'], [3, 'P3'], [4, 'P4']]} onChange={setTier} />
        <div className="table-scroll">
          <table className="grid">
            <thead><tr><th>Товар</th><th>Цикл</th><th>Вихід за добу</th><th>Сировина</th><th>Мито</th><th>Виручка</th><th>Різниця</th></tr></thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.schematic.id}>
                  <th scope="row"><button type="button" className="link" onClick={() => setPi({ outputId: d.schematic.output })}><Name id={d.schematic.output} /></button></th>
                  <td>{d.schematic.cycle / 60} хв</td>
                  <td>{fmtQty(d.outputQty)}</td>
                  <td><Isk v={d.inputCost} /></td>
                  <td><Isk v={d.customs} /></td>
                  <td><Isk v={d.revenue} /></td>
                  <td><Isk v={d.margin} signed /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="dim">Різниця = виручка після комісій − сировина за ринком − мито. Це потенційна різниця для фабрики, що працює без перерв, без витрат часу на логістику.</p>
      </Panel>
      <Panel icon="net" title="Ланцюг товару" side={<Badge tone="dim">план, теорія</Badge>}>
        <Select label="Товар" value={target ?? 0} options={[[0, 'оберіть'] as const, ...all.map((id) => [id, `${TIER_LABELS[ind.pi.tier.get(id) ?? 0]} ${typeName(id)}`] as const)]}
          onChange={(outputId) => setPi({ outputId })} />
        {!chain ? <Empty icon="planetary">Оберіть товар або натисніть на назву в таблиці.</Empty> : (
          <>
            <ul className="chain root"><ChainView n={chain} /></ul>
            <h3>Потрібні планети</h3>
            <ul className="plain">{planetsNeeded(ind, chain).map((x) => <li key={x.resource}><Name id={x.resource} />: {x.planets.join(', ') || 'невідомо'}</li>)}</ul>
          </>
        )}
      </Panel>
      <Panel icon="planetary" title="Що дає одна планета" side={<Badge tone="dim">план, теорія</Badge>}>
        <Select label="Тип планети" value={planet} options={PLANETS.map((p) => [p, PLANET_LABELS[p]] as const)} onChange={setPlanet} />
        <ul className="plain">{planetProducts(ind, planet).map(([id]) => <li key={id}><Name id={id} /></li>)}</ul>
        <p className="dim">P1 із сировини, яка трапляється на цьому типі планет. Склад конкретної планети різний, дивіться сканер у грі.</p>
      </Panel>
      <DataNote sources={['sde', 'esi', 'pi', 'piCommodities']}>Відповідність сировини й типів планет узято з вікі, бо в SDE її немає.</DataNote>
    </>
  );
}

export function Planetary() {
  return (
    <IndustryPage page="planetary" title="Планетарна індустрія" lead="Рівні P0–P4, схеми, ланцюги до сировини, мито і потенційна різниця фабрик.">
      {(ind) => <Body ind={ind} />}
    </IndustryPage>
  );
}
