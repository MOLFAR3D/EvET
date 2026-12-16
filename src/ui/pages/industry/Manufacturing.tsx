import { useEffect, useMemo, useState } from 'react';
import { fmtAge, fmtDateTime, fmtPct, fmtPrice, fmtQty } from '../../../core/format';
import {
  blueprintShare, chainJobs, chainSeconds, chainShopping, demandDays, manufacture, productionChain, skillGaps, type ChainNode, type Industry, type JobResult,
} from '../../../core/industry';
import { periodStats } from '../../../core/stats';
import { batch, cancelBatch, clock, loadPrices, marketStore, settingsStore, showCached } from '../../../state/app';
import {
  adjustedOf, adjustedStore, facilityOf, indicesStore, industryPrefs, materialPrice, productPrice, setIndustry, skillLevel, typeName, MATERIAL_PRICING_LABELS,
} from '../../../state/industry';
import { useStore } from '../../../state/store';
import { Badge, Isk, NumberInput, Panel, Progress, Segmented, Stat, RoiTerm, ExpertOnly } from '../../components';
import { RegisterExport } from '../../AiExport';
import { chainTable, facilityFacts, industrySources, INDUSTRY_REQUEST_TAIL, jobFacts, marketFeeFacts, materialsTable, skillFacts } from '../../reports/industry';
import { fact, isk, num } from '../../../core/report';
import { diffIsk, sumIsk } from '../../../core/finance';
import { DataNote, durationText, FacilityFields, IndustryPage, Name, ProductSearch, SkillFields, StartSearch } from './common';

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
          Робота: <Isk v={n.jobCost} /> ISK, {durationText(n.seconds)}. {n.choice === 'build' && n.buyCost !== null && n.buildCost !== null ? `Економія ${fmtPrice(diffIsk(n.buyCost, n.buildCost))} ISK проти купівлі${n.slotCost > 0 || n.activeCost > 0 ? `; навіть з вартістю часу (${fmtPrice(sumIsk([n.slotCost, n.activeCost]))} ISK) будувати вигідніше` : ''}.` : ''}
          {n.choice === 'buy' && n.buyCost !== null && n.buildCost !== null && n.buildCost < n.buyCost ? ` Зробити дешевше на ${fmtPrice(diffIsk(n.buyCost, n.buildCost))} ISK, але час слота й ваш час коштують більше: купити вигідніше.` : ''}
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

function Result({ r, mode, bpShare }: { r: JobResult; mode: string; bpShare: number }) {
  return (
    <dl className="stats">
      <Stat label="Матеріали">{r.materialCost === null ? <span className="dim">ціни немає для {r.missingPrices.length}</span> : <Isk v={r.materialCost} />}</Stat>
      <Stat label="Вартість роботи" note={r.eivMissing.length ? 'немає цін CCP' : `від оцінки ${fmtPrice(r.eiv)} ISK`}><Isk v={r.jobCost} /></Stat>
      <Stat label="Частка ціни креслення" note={bpShare > 0 ? 'входить у собівартість' : 'не враховано: ціну не введено'}><Isk v={bpShare} /></Stat>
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
    facility, reactionFacility: reaction, componentMe: prefs.componentMe, componentTe: prefs.componentTe, skills: level, priceOf, adjusted: adjustedOf, maxDepth: prefs.depth, slotHourIsk: prefs.slotHourIsk, playerHourIsk: prefs.playerHourIsk, activeMinutesPerJob: prefs.activeMinutes,
  }, { me: prefs.me, te: prefs.te }) : null), [bp, prefs, data, ind]);
  const ids = useMemo(() => (tree ? [...allIds(tree)] : []), [tree]);
  useEffect(() => void showCached(ids), [ids.join()]);
  if (!bp || !tree) {
    return (
      <StartSearch icon="manufacturing" title="Що будемо виробляти?" search={<ProductSearch ids={products} placeholder="Назва предмета, наприклад Venture" onPick={(id) => setIndustry({ blueprintId: ind.byProduct.get(id)!.id })} />}>
        <p>Почніть вводити назву предмета: {ind.blueprints.size} креслень з SDE, російські назви теж працюють. NEXORA порахує матеріали, вартість роботи й потенційний прибуток.</p>
      </StartSearch>
    );
  }
  const bpShare = blueprintShare(prefs.bpCost, prefs.runs, prefs.bpCostRuns);
  const r = manufacture(bp, {
    runs: prefs.runs, me: prefs.me, te: prefs.te, facility, skills: level, priceOf, adjusted: adjustedOf,
    productPrice: productPrice(prefs.sellMode)(bp.product), sellMode: prefs.sellMode, fees: settings.fees, extra: bpShare,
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
  const skillIds = [...new Set([ind.skills.Industry, ind.skills['Advanced Industry'], ind.skills.Reactions, ...bp.skills.map(([id]) => id)])];
  const report = () => ({
    module: { id: 'manufacturing', title: `Виробництво: ${typeName(bp.product)}` },
    location: [...marketFeeFacts()],
    parameters: [
      fact('Креслення', typeName(bp.id), 'user', undefined, t1 !== undefined ? `T2, винаходиться з ${typeName(t1)}` : bp.maxRuns > 0 ? `найбільше ${bp.maxRuns} прогонів за роботу` : undefined),
      fact('Продукт', typeName(bp.product), 'static'), fact('Одиниць за прогін', bp.perRun, 'static'),
      fact('Прогонів', prefs.runs, 'user'), fact('Одиниць усього', r.units, 'calculated'),
      fact('ME креслення', prefs.me, 'user', '%'), fact('TE креслення', prefs.te, 'user', '%'),
      fact('ME компонентів у ланцюгу', prefs.componentMe, 'user', '%'), fact('TE компонентів у ланцюгу', prefs.componentTe, 'user', '%'), fact('Глибина ланцюга', prefs.depth, 'user'), fact('Година слота', prefs.slotHourIsk, 'user', 'ISK', 'додається до ціни «зробити» за час роботи; 0 означає безкоштовний час'),
      fact('Ваша година', prefs.playerHourIsk, 'user', 'ISK', 'ваш власний час; 0 означає безкоштовний'), fact('Ваших хвилин на одну роботу', prefs.activeMinutes, 'user', 'хв', 'запуск, перевезення, здача; сам час роботи вашим не вважається'),
      fact('Робіт на обраному шляху', chainJobs(tree), 'calculated'), fact('Пасивний час робіт', Math.round(chainSeconds(tree) / 60), 'calculated', 'хв', 'одна за одною; слот працює, ви ні'),
      fact('Вартість слота на обраному шляху', tree.slotCost, 'calculated', 'ISK', 'втрачена можливість, не витрачені гроші'), fact('Вартість вашого часу на обраному шляху', tree.activeCost, 'calculated', 'ISK', 'втрачена можливість, не витрачені гроші'),
      fact('Ціна креслення', prefs.bpCost || null, 'user', 'ISK', prefs.bpCost > 0 ? undefined : 'не введено: креслення в собівартість не входить'),
      fact('Розкладено на прогонів', prefs.bpCost > 0 ? prefs.bpCostRuns : null, 'user'),
      fact('Як рахувати матеріали', MATERIAL_PRICING_LABELS[prefs.pricing], 'user', undefined, 'упущений продаж: власна сировина не безкоштовна, рахується за ціною покупців'),
      fact('Продаж продукції', prefs.sellMode === 'immediate' ? 'одразу в ордери купівлі' : 'через свій ордер продажу', 'user'),
      fact('Ціни, введені гравцем', Object.keys(prefs.own).filter((id) => ids.includes(Number(id))).map((id) => `${typeName(Number(id))}: ${prefs.own[id]} ISK`).join('; ') || 'немає', 'user'),
      ...facilityFacts(ind, prefs.facility, facility, 'Виробнича споруда'),
      ...facilityFacts(ind, prefs.reaction, reaction, 'Реакторна споруда'),
      ...skillFacts(ind, prefs, skillIds),
    ],
    sections: [
      { title: 'Результат однієї роботи', facts: [fact('Частка ціни креслення в цій роботі', isk(bpShare), 'calculated', 'ISK', prefs.bpCost > 0 ? `${prefs.bpCost} × ${Math.min(prefs.runs, prefs.bpCostRuns)} / ${prefs.bpCostRuns}` : 'не враховано'), ...jobFacts(r)] },
      { title: 'Матеріали', tables: [materialsTable(r)] },
      {
        title: 'Ланцюг виробництва', tables: [chainTable(tree), { title: 'Список покупок для обраного шляху', origin: 'calculated' as const, columns: ['Матеріал', 'type_id', 'Кількість'], rows: shopping.map(([id, q]) => [typeName(id), id, q]) }],
        facts: [fact('Купити все готовим', isk(tree.buyCost), 'calculated', 'ISK'), fact('Обраний шлях: робити, дешевше купити', isk(tree.cost), 'calculated', 'ISK'), fact('Роботи на обраному шляху одна за одною', Math.round(chainSeconds(tree)), 'calculated', 'с')],
      },
      {
        title: 'Попит і ліквідність', facts: [
          fact('Середні продажі продукту в регіоні за день, 30 днів', num(month?.avgDailyVolume ?? null, 1), 'market', 'од.'),
          fact('Продукція дорівнює дням усіх продажів регіону', days === null ? null : Number.isFinite(days) ? num(days, 2) : 'нескінченно (продажів немає)', 'calculated', 'днів'),
          fact('Поріг гравця для попиту', prefs.maxDemandDays, 'user', 'днів'),
        ],
      },
    ],
    sources: industrySources(ind, Number.isFinite(oldest) ? oldest : null, problems.length > 0, ['Manufacturing', 'Industry']),
    warnings: [
      ...(gaps.missing.length ? [`Бракує навичок: ${gaps.missing.map(([id, l]) => `${typeName(id)} ${l}`).join(', ')}.`] : []),
      ...(gaps.omegaOnly.length ? [`Лише для Omega: ${gaps.omegaOnly.map(([id, l]) => `${typeName(id)} ${l}`).join(', ')}.`] : []),
      ...(bp.maxRuns > 0 && prefs.runs > bp.maxRuns ? [`Гра не дозволить більше ${bp.maxRuns} прогонів однією роботою.`] : []),
      ...(days !== null && days > prefs.maxDemandDays ? ['Продукції більше, ніж регіон купує за поріг гравця: продавати доведеться довго.'] : []),
      ...(problems.length ? [`Частина цін збережена раніше: ${problems[0]}`] : []),
    ],
    missing: [
      ...r.missingPrices.map((id) => `Ринкова ціна ${typeName(id)}: без неї вартість матеріалів і прибуток не пораховано.`),
      ...r.eivMissing.map((id) => `Ціна CCP для ${typeName(id)}: без неї невідома вартість роботи.`),
      ...(r.productPrice === null ? ['Ціна продукту: виручку й прибуток не пораховано.'] : []),
      ...(facility.costIndex === null ? ['Індекс вартості системи: вартість роботи не пораховано.'] : []),
    ],
    assumptions: [
      'Матеріали, які гравець уже має, оцінено за ринком (купівля або упущений продаж), якщо гравець не ввів своєї ціни. Вони не безкоштовні.',
      'Ціна продукту: найкраща ціна стакана на момент оновлення, без урахування того, як продаж великої партії зсуне ціну.',
    ],
    methodology: [
      'Матеріали роботи = max(прогони, ⌈прогони × кількість × (1 − ME/100) × (1 − споруда/100) × (1 − риги/100)⌉).',
      'Вартість роботи = оцінка предмета за цінами CCP × (індекс системи × (1 − бонус споруди) + податок споруди + SCC + податок Alpha).',
      'Тривалість = час креслення × прогони × (1 − TE/100) × (1 − споруда/100) × (1 − риги/100) × (1 − 4% × Industry) × (1 − 3% × Advanced Industry).',
      'Виручка = ціна × одиниці − податок з продажу (− брокер, якщо через ордер). Прибуток = виручка − матеріали − робота − частка ціни креслення. ROI = прибуток / вкладене.',
      'Беззбиткова ціна: найменша ціна на сітці цін гри, за якої виручка покриває вкладене.',
    ],
    limitations: [
      'Не враховано: перевезення матеріалів і продукції, перевиставлення ордера продажу, навички окремих видів виробництва (наприклад, кораблів), імпланти для виробництва, втрату часу між роботами.',
      ...(prefs.bpCost > 0 ? [] : ['Вартість креслення не врахована: гравець її не ввів.']),
      'Винахід T2 рахується окремо на сторінці «Винахід».',
    ],
    request: `Проаналізуй цей виробничий розрахунок NEXORA для ${typeName(bp.product)}. Перевір матеріали, вартість роботи й виручку, знайди неправильні припущення, пропущені витрати, ризики прибутковості й ліквідності та можливості оптимізації (ME/TE, споруда, система, робити чи купити компоненти). ${INDUSTRY_REQUEST_TAIL}`,
    payload: { blueprintId: bp.id, productId: bp.product, prefs: { runs: prefs.runs, me: prefs.me, te: prefs.te, pricing: prefs.pricing, sellMode: prefs.sellMode, bpCost: prefs.bpCost, bpCostRuns: prefs.bpCostRuns }, result: r, blueprintShare: bpShare, tree, shopping },
  });
  return (
    <>
      <RegisterExport spec={{ file: 'manufacturing', build: report }} />
      <Panel title={<><Name id={bp.product} /> <span className="dim">з {typeName(bp.id)}</span></>} side={<button type="button" className="btn small" onClick={() => setIndustry({ blueprintId: 0 })}>Інше креслення</button>}>
        <div className="fields">
          <NumberInput label="Прогонів" whole min={1} max={1_000_000} value={prefs.runs} onChange={(runs) => setIndustry({ runs })} />
          <NumberInput label="ME креслення, %" whole min={0} max={10} value={prefs.me} onChange={(me) => setIndustry({ me })} />
          <NumberInput label="TE креслення, %" whole min={0} max={20} value={prefs.te} onChange={(te) => setIndustry({ te })} />
          <NumberInput label="ME компонентів, %" whole min={0} max={10} value={prefs.componentMe} onChange={(componentMe) => setIndustry({ componentMe })} />
          <NumberInput label="Глибина ланцюга" whole min={1} max={10} value={prefs.depth} onChange={(depth) => setIndustry({ depth })} />
          <NumberInput label="Година слота, ISK" min={0} max={1e12} value={prefs.slotHourIsk} hint="Скільки вам дає година виробничого слота на іншій роботі. Додається до ціни «зробити» компонента за час його роботи, тож довгі дешеві компоненти частіше вигідніше купити. 0: час слота безкоштовний." onChange={(slotHourIsk) => setIndustry({ slotHourIsk })} />
          <NumberInput label="Ваша година, ISK" min={0} max={1e12} value={prefs.playerHourIsk} hint="Скільки ви заробляєте за годину гри іншим способом. Множиться лише на ваші хвилини на роботу, а не на час роботи слота. 0: ваш час безкоштовний." onChange={(playerHourIsk) => setIndustry({ playerHourIsk })} />
          <NumberInput label="Ваших хвилин на роботу" min={0} max={600} value={prefs.activeMinutes} hint="Скільки хвилин ви самі витрачаєте на одну роботу: запустити, довезти матеріали, забрати. Поки слот працює, ви вільні." onChange={(activeMinutes) => setIndustry({ activeMinutes })} />
          <NumberInput label="Ціна креслення, ISK" min={0} value={prefs.bpCost} onChange={(bpCost) => setIndustry({ bpCost })} hint="Скільки ви заплатили за креслення чи копію. 0: не враховувати. Частка ціни додається до витрат цієї роботи." />
          <NumberInput label="Розкласти ціну креслення на прогонів" whole min={1} max={1_000_000_000} value={prefs.bpCostRuns} onChange={(bpCostRuns) => setIndustry({ bpCostRuns })} hint="Скільки прогонів ви плануєте зробити з цього креслення. Для копії: усі її прогони." />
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
        <ExpertOnly page="industry" what="Навички"><details className="facility"><summary>Навички</summary><SkillFields ind={ind} ids={[...new Set([ind.skills.Industry, ind.skills['Advanced Industry'], ind.skills.Reactions, ...bp.skills.map(([id]) => id)])]} /></details></ExpertOnly>
        {(gaps.missing.length > 0 || gaps.omegaOnly.length > 0) && (
          <p className="notice warn">
            {gaps.missing.length > 0 && <>Бракує навичок: {gaps.missing.map(([id, l]) => `${typeName(id)} ${l}`).join(', ')}. </>}
            {gaps.omegaOnly.length > 0 && <>Лише для Omega: {gaps.omegaOnly.map(([id, l]) => `${typeName(id)} ${l}`).join(', ')}.</>}
          </p>
        )}
        <Result r={r} mode={mode} bpShare={bpShare} />
        {days !== null && (
          <p className={days > prefs.maxDemandDays ? 'notice warn' : 'dim'}>
            Попит: регіон продає в середньому {fmtQty(month?.avgDailyVolume ?? 0)} од. на день (30 днів), тож {fmtQty(r.units)} од. дорівнюють {!Number.isFinite(days) ? '∞' : days < 1 ? days.toLocaleString('uk-UA', { maximumFractionDigits: 2 }) : fmtQty(Math.round(days * 10) / 10)} дням усіх продажів.
            {days > prefs.maxDemandDays && ' Продавати доведеться довго, навіть якщо маржа гарна.'}
          </p>
        )}
        {problems.length > 0 && <p className="notice warn">Частина цін збережена раніше: {problems[0]}</p>}
        {Number.isFinite(oldest) && <p className="dim">Найстаріші ордери: {fmtAge(now - oldest)} ({fmtDateTime(oldest)}). Усе це оцінка, а не обіцяний прибуток.</p>}
      </Panel>
      <Panel icon="ore" title="Матеріали однієї роботи">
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
      <Panel icon="manufacturing" title="Ланцюг виробництва" side={<span className="dim">робити чи купити на кожному рівні</span>}>
        <p className="dim">Кожен компонент порівнюється двічі: купити готовий чи зробити з його матеріалів разом із вартістю роботи. Обирається дешевше, якщо відомі обидві ціни{prefs.slotHourIsk > 0 ? `; до «зробити» додано ${fmtPrice(prefs.slotHourIsk)} ISK за кожну годину слота` : ''}{prefs.playerHourIsk > 0 && prefs.activeMinutes > 0 ? `; і ${prefs.activeMinutes} хв вашого часу на кожну роботу за ${fmtPrice(prefs.playerHourIsk)} ISK/год` : ''}. Час слота й ваш час впливають лише на вибір: у витрачені гроші вони не входять. Зайві одиниці з цілих прогонів у вартість входять повністю.</p>
        <ul className="chain root"><ChainRow n={tree} depth={0} /></ul>
        <dl className="stats">
          <Stat label="Купити все готовим"><Isk v={tree.buyCost} /></Stat>
          <Stat label="Зробити, дешевші компоненти купити" tone="accent"><Isk v={tree.cost} /></Stat>
          <Stat label="Пасивний час робіт" note={`${chainJobs(tree)} робіт одна за одною`}>{durationText(chainSeconds(tree))}</Stat>
          <Stat label="Ваш активний час" note={`${prefs.activeMinutes} хв на роботу`}>{durationText(chainJobs(tree) * prefs.activeMinutes * 60)}</Stat>
          {(tree.slotCost > 0 || tree.activeCost > 0) && <Stat label="Вартість часу" note="слот + ви, не витрачені гроші"><Isk v={sumIsk([tree.slotCost, tree.activeCost])} /></Stat>}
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
