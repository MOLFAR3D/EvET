import { useEffect, useMemo, useState } from 'react';
import { fmtAge, fmtDateTime, fmtPct, fmtPrice, fmtQty } from '../../../core/format';
import {
  chainSeconds, chainShopping, demandDays, manufacture, productionChain, skillGaps, type ChainNode, type Industry, type JobResult,
} from '../../../core/industry';
import { periodStats } from '../../../core/stats';
import { batch, cancelBatch, clock, loadPrices, marketStore, settingsStore, showCached } from '../../../state/app';
import {
  adjustedOf, adjustedStore, facilityOf, indicesStore, industryPrefs, materialPrice, productPrice, setIndustry, skillLevel, typeName, MATERIAL_PRICING_LABELS,
} from '../../../state/industry';
import { useStore } from '../../../state/store';
import { Badge, Empty, Isk, NumberInput, Panel, Progress, Segmented, Stat, RoiTerm } from '../../components';
import { DataNote, durationText, FacilityFields, IndustryPage, Name, ProductSearch, SkillFields } from './common';

const allIds = (n: ChainNode, into = new Set<number>()): Set<number> => {
  into.add(n.typeId);
  for (const c of n.children) allIds(c, into);
  return into;
};

/** One level of the production tree; each level opens on its own. */
function ChainRow({ n, depth }: { n: ChainNode; depth: number }) {
  const label = (
    <span className="chain-line">
      <Name id={n.typeId} /> <span className="dim">× {fmtQty(n.qty)}</span>
      {n.kind !== 'raw' && <span className="dim"> · {n.runs} {n.kind === 'reaction' ? 'реакц.' : 'прогон.'}{n.surplus > 0 ? `, зайве ${fmtQty(n.surplus)}` : ''}</span>}
      {' '}
      {n.loop ? <Badge tone="warn">замкнене коло, лише купівля</Badge> : n.choice === 'build' ? <Badge tone="ok">робити</Badge> : n.choice === 'buy' ? <Badge tone="info">купити</Badge> : <Badge tone="warn">немає ціни</Badge>}
      <span className="chain-cost">купити <Isk v={n.buyCost} />{n.kind !== 'raw' && <> · зробити <Isk v={n.buildCost} /></>}</span>
    </span>
  );
  if (!n.children.length) return <li className="chain-leaf">{label}</li>;
  return (
    <li>
      <details open={depth < 1}>
        <summary>{label}</summary>
        <p className="dim chain-meta">
          Робота: <Isk v={n.jobCost} /> ISK, {durationText(n.seconds)}. {n.choice === 'build' && n.buyCost !== null && n.buildCost !== null ? `Економія ${fmtPrice(n.buyCost - n.buildCost)} ISK проти купівлі.` : ''}
        </p>
        <ul className="chain">{n.children.map((c) => <ChainRow key={c.typeId} n={c} depth={depth + 1} />)}</ul>
      </details>
    </li>
  );
}

function OwnCost({ id }: { id: number }) {
  const prefs = useStore(industryPrefs);
  const own = prefs.own[String(id)];
  const [open, setOpen] = useState(false);
  if (!open && own === undefined) return <button type="button" className="btn small" onClick={() => setOpen(true)}>Своя ціна</button>;
  return (
    <span className="own-cost">
      <NumberInput ariaLabel={`Ваша ціна ${typeName(id)}`} value={own ?? 0} price onChange={(v) => setIndustry({ own: { ...industryPrefs.get().own, [String(id)]: v } })} />
      <button type="button" className="btn small" onClick={() => {
        const { [String(id)]: _, ...rest } = industryPrefs.get().own;
        setIndustry({ own: rest });
        setOpen(false);
      }}>Ринок</button>
    </span>
  );
}

function Result({ r, mode }: { r: JobResult; mode: string }) {
  return (
    <dl className="stats">
      <Stat label="Матеріали">{r.materialCost === null ? <span className="dim">ціни немає для {r.missingPrices.length}</span> : <Isk v={r.materialCost} />}</Stat>
      <Stat label="Вартість роботи" note={r.eivMissing.length ? 'немає цін CCP' : `від оцінки ${fmtPrice(r.eiv)} ISK`}><Isk v={r.jobCost} /></Stat>
      <Stat label="Собівартість одиниці"><Isk v={r.unitCost} /></Stat>
      <Stat label="Виручка після комісій" note={mode}><Isk v={r.netRevenue} /></Stat>
      <Stat label="Потенційний прибуток" tone={r.profit === null ? undefined : r.profit >= 0 ? 'pos' : 'neg'}><Isk v={r.profit} signed /></Stat>
      <Stat label={<RoiTerm />}>{fmtPct(r.roi)}</Stat>
      <Stat label="Тривалість">{durationText(r.seconds)}</Stat>
      <Stat label="За годину роботи"><Isk v={r.profitPerHour} signed /></Stat>
      <Stat label="Беззбиткова ціна" note="за одиницю, з податком">{fmtPrice(r.breakEven)}</Stat>
    </dl>
  );
}

function Calculator({ ind }: { ind: Industry }) {
  const prefs = useStore(industryPrefs);
  const data = useStore(marketStore);
  const settings = useStore(settingsStore);
  useStore(adjustedStore);
  useStore(indicesStore);
  const b = useStore(batch);
  const now = useStore(clock);
  const bp = ind.blueprints.get(prefs.blueprintId) ?? null;
  const products = useMemo(() => [...ind.byProduct.keys()], [ind]);
  const t1 = bp ? ind.inventedFrom.get(bp.id) : undefined;
  const level = (id: number) => skillLevel(ind, prefs, id);
  const facility = facilityOf(prefs.facility, 'manufacturing');
  const reaction = facilityOf(prefs.reaction, 'reaction');
  const priceOf = materialPrice(prefs);
  const tree = useMemo(() => (bp ? productionChain(ind, bp.product, bp.perRun * prefs.runs, {
    facility, reactionFacility: reaction, componentMe: prefs.componentMe, componentTe: prefs.componentTe, skills: level, priceOf, adjusted: adjustedOf, maxDepth: prefs.depth,
  }, { me: prefs.me, te: prefs.te }) : null), [bp, prefs, data, ind]);
  const ids = useMemo(() => (tree ? [...allIds(tree)] : []), [tree]);
  useEffect(() => void showCached(ids), [ids.join()]);
  if (!bp || !tree) {
    return (
      <Panel title="Креслення">
        <ProductSearch ids={products} placeholder="Що виробляти: назва предмета" onPick={(id) => setIndustry({ blueprintId: ind.byProduct.get(id)!.id })} />
        <Empty>Знайдіть предмет: {ind.blueprints.size} креслень з SDE. Російські назви теж працюють.</Empty>
      </Panel>
    );
  }
  const r = manufacture(bp, {
    runs: prefs.runs, me: prefs.me, te: prefs.te, facility, skills: level, priceOf, adjusted: adjustedOf,
    productPrice: productPrice(prefs.sellMode)(bp.product), sellMode: prefs.sellMode, fees: settings.fees,
  }, ind.skills);
  const gaps = skillGaps(bp.skills, level, ind.alpha);
  const running = b.running && b.owner === 'industry';
  const product = data.get(bp.product);
  const month = product?.history ? periodStats(product.history.days, 30, product.history.lastModified) : null;
  const days = demandDays(r.units, month?.avgDailyVolume ?? null);
  const shopping = [...chainShopping(tree)];
  const oldest = ids.map((id) => data.get(id)).filter(Boolean).reduce((m, x) => Math.min(m, x!.book.fetchedAt), Infinity);
  const problems = ids.map((id) => data.get(id)?.problem).filter(Boolean);
  const mode = prefs.sellMode === 'immediate' ? `продаж у ордери купівлі, податок ${settings.fees.salesTax}%` : `через ордер продажу, податок ${settings.fees.salesTax}% і брокер ${settings.fees.sellBroker}%`;
  return (
    <>
      <Panel title={<><Name id={bp.product} /> <span className="dim">з {typeName(bp.id)}</span></>} side={<button type="button" className="btn small" onClick={() => setIndustry({ blueprintId: 0 })}>Інше креслення</button>}>
        <div className="fields">
          <NumberInput label="Прогонів" whole min={1} max={1_000_000} value={prefs.runs} onChange={(runs) => setIndustry({ runs })} />
          <NumberInput label="ME креслення, %" whole min={0} max={10} value={prefs.me} onChange={(me) => setIndustry({ me })} />
          <NumberInput label="TE креслення, %" whole min={0} max={20} value={prefs.te} onChange={(te) => setIndustry({ te })} />
          <NumberInput label="ME компонентів, %" whole min={0} max={10} value={prefs.componentMe} onChange={(componentMe) => setIndustry({ componentMe })} />
          <NumberInput label="Глибина ланцюга" whole min={1} max={10} value={prefs.depth} onChange={(depth) => setIndustry({ depth })} />
        </div>
        <div className="toolbar">
          <Segmented label="Продаж" value={prefs.sellMode} options={[['immediate', 'Продати зараз'], ['passive', 'Через ордер']]} onChange={(sellMode) => setIndustry({ sellMode })} />
          <Segmented label="Матеріали" value={prefs.pricing} options={Object.entries(MATERIAL_PRICING_LABELS) as [keyof typeof MATERIAL_PRICING_LABELS, string][]} onChange={(pricing) => setIndustry({ pricing })} />
          <button type="button" className="btn primary" onClick={() => (running ? cancelBatch() : void loadPrices(ids, 'industry', [bp.product]))}>{running ? 'Зупинити' : `Оновити ціни (${ids.length})`}</button>
        </div>
        {running && <Progress done={b.done} total={b.total} label={`Завантажено ${b.done} з ${b.total}`} />}
        <p className="dim">
          Власна сировина не безкоштовна: «Упущений продаж» рахує її за ціною, яку дали б покупці зараз, а «Своя ціна» біля матеріалу бере те, що ви за неї заплатили.
          {t1 !== undefined && <> Це креслення T2: копії з'являються після винаходу з {typeName(t1)}, зазвичай з ME 2 і TE 4. Вартість винаходу дивіться на сторінці <a href="#/invention">Винахід</a>.</>}
          {bp.maxRuns > 0 && prefs.runs > bp.maxRuns && <Badge tone="warn">Більше {bp.maxRuns} прогонів однією роботою гра не дозволить</Badge>}
        </p>
        <FacilityFields ind={ind} value={prefs.facility} onChange={(facility) => setIndustry({ facility })} activity="manufacturing" kind="manufacturing" />
        <details className="facility"><summary>Навички</summary><SkillFields ind={ind} ids={[...new Set([ind.skills.Industry, ind.skills['Advanced Industry'], ind.skills.Reactions, ...bp.skills.map(([id]) => id)])]} /></details>
        {(gaps.missing.length > 0 || gaps.omegaOnly.length > 0) && (
          <p className="notice warn">
            {gaps.missing.length > 0 && <>Бракує навичок: {gaps.missing.map(([id, l]) => `${typeName(id)} ${l}`).join(', ')}. </>}
            {gaps.omegaOnly.length > 0 && <>Лише для Omega: {gaps.omegaOnly.map(([id, l]) => `${typeName(id)} ${l}`).join(', ')}.</>}
          </p>
        )}
        <Result r={r} mode={mode} />
        {days !== null && (
          <p className={days > prefs.maxDemandDays ? 'notice warn' : 'dim'}>
            Попит: регіон продає в середньому {fmtQty(month?.avgDailyVolume ?? 0)} од. на день (30 днів), тож {fmtQty(r.units)} од. дорівнюють {!Number.isFinite(days) ? '∞' : days < 1 ? days.toLocaleString('uk-UA', { maximumFractionDigits: 2 }) : fmtQty(Math.round(days * 10) / 10)} дням усіх продажів.
            {days > prefs.maxDemandDays && ' Продавати доведеться довго, навіть якщо маржа гарна.'}
          </p>
        )}
        {problems.length > 0 && <p className="notice warn">Частина цін збережена раніше: {problems[0]}</p>}
        {Number.isFinite(oldest) && <p className="dim">Найстаріші ордери: {fmtAge(now - oldest)} ({fmtDateTime(oldest)}). Усе це оцінка, а не обіцяний прибуток.</p>}
      </Panel>
      <Panel title="Матеріали однієї роботи">
        <div className="table-scroll">
          <table className="grid">
            <thead><tr><th>Матеріал</th><th>Кількість</th><th>Ціна од.</th><th>Разом</th><th>Ціна з</th><th /></tr></thead>
            <tbody>
              {r.materials.map((m) => (
                <tr key={m.typeId}>
                  <th scope="row"><Name id={m.typeId} /></th>
                  <td>{fmtQty(m.qty)}</td>
                  <td>{fmtPrice(m.unit)}</td>
                  <td><Isk v={m.total} /></td>
                  <td>{m.source === 'own' ? <Badge tone="info">ваша</Badge> : m.source === 'market' ? <Badge tone="dim">ринок</Badge> : <Badge tone="warn">немає</Badge>}</td>
                  <td><OwnCost id={m.typeId} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Ланцюг виробництва" side={<span className="dim">робити чи купити на кожному рівні</span>}>
        <p className="dim">Кожен компонент порівнюється двічі: купити готовий чи зробити з його матеріалів разом із вартістю роботи. Обирається дешевше, якщо відомі обидві ціни. Зайві одиниці з цілих прогонів у вартість входять повністю.</p>
        <ul className="chain root"><ChainRow n={tree} depth={0} /></ul>
        <dl className="stats">
          <Stat label="Купити все готовим"><Isk v={tree.buyCost} /></Stat>
          <Stat label="Зробити, дешевші компоненти купити" tone="accent"><Isk v={tree.cost} /></Stat>
          <Stat label="Роботи на обраному шляху" note="одна за одною">{durationText(chainSeconds(tree))}</Stat>
        </dl>
        <details>
          <summary>Список покупок для обраного шляху ({shopping.length})</summary>
          <ul className="plain">{shopping.map(([id, q]) => <li key={id}><Name id={id} /> × {fmtQty(q)}</li>)}</ul>
        </details>
      </Panel>
      <DataNote sources={['sde', 'esi', 'manufacturing', 'research']}>
        Формули: матеріали округлюються вгору після множення на прогони, не менше одиниці на прогін; вартість роботи = оцінка предмета за цінами CCP × (індекс × бонус споруди + податок + SCC + податок Alpha).
        Не враховано навички, що прискорюють окремі види виробництва, та імпланти.
      </DataNote>
    </>
  );
}

export function Manufacturing() {
  return (
    <IndustryPage page="manufacturing" title="Виробництво" lead="Скільки коштує зробити предмет, чи вигідно купити компоненти, і що вийде після продажу.">
      {(ind) => <Calculator ind={ind} />}
    </IndustryPage>
  );
}
