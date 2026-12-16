import { useEffect, useMemo, useState } from 'react';
import { fmtPct, fmtPrice, fmtQty } from '../../../core/format';
import type { Industry } from '../../../core/industry';
import { analyzeInvention, copySeconds, inventionSkillRoles, researchSeconds } from '../../../core/invention';
import { batch, cancelBatch, loadPrices, marketStore, settingsStore, showCached } from '../../../state/app';
import { adjustedOf, adjustedStore, facilityOf, indicesStore, industryPrefs, materialPrice, setIndustry, skillLevel, typeName } from '../../../state/industry';
import { useStore } from '../../../state/store';
import { Empty, Isk, NumberInput, Panel, Progress, Select, Stat, ExpertOnly } from '../../components';
import { RegisterExport } from '../../AiExport';
import { facilityFacts, industrySources, INDUSTRY_REQUEST_TAIL, marketAge, skillFacts } from '../../reports/industry';
import { fact, isk, num, type Fact, type Section } from '../../../core/report';
import { DataNote, durationText, FacilityFields, IndustryPage, Name, ProductSearch, SkillFields, StartSearch } from './common';

function InventionPanel({ ind }: { ind: Industry }) {
  const prefs = useStore(industryPrefs);
  useStore(marketStore);
  useStore(adjustedStore);
  useStore(indicesStore);
  useStore(settingsStore);
  const b = useStore(batch);
  // T2 products: the product of each invented blueprint.
  const t2Products = useMemo(() => [...ind.inventedFrom.keys()].map((bp) => ind.blueprints.get(bp)?.product).filter((x): x is number => !!x), [ind]);
  const t2 = ind.blueprints.get(prefs.invention.blueprintId) ?? null;
  const row = t2 ? ind.invention.get(ind.inventedFrom.get(t2.id)!) : undefined;
  const product = row?.products.find((p) => p.blueprint === t2?.id);
  const decryptor = ind.decryptors.find((d) => d.id === prefs.invention.decryptorId) ?? null;
  const ids = useMemo(() => (row && t2 ? [...new Set([...row.materials.map(([id]) => id), ...ind.decryptors.map((d) => d.id), t2.product])] : []), [row, t2, ind]);
  useEffect(() => void showCached(ids), [ids.join()]);
  if (!t2 || !row || !product) {
    parts.invention = null;
    return (
      <StartSearch icon="invention" title="Який предмет Tech II?" search={<ProductSearch ids={t2Products} placeholder="Назва T2 предмета" onPick={(id) => setIndustry({ invention: { ...prefs.invention, blueprintId: ind.byProduct.get(id)!.id } })} />}>
        <p>{t2Products.length} варіантів у SDE. NEXORA порахує очікувану вартість копії T2 і вплив декрипторів.</p>
      </StartSearch>
    );
  }
  const roles = inventionSkillRoles(row, typeName);
  const lvl = (id: number | null | undefined) => (id ? skillLevel(ind, prefs, id) : 0);
  const skills = { science1: lvl(roles.sciences[0]), science2: lvl(roles.sciences[1]), encryption: lvl(roles.encryption) };
  const priceOf = materialPrice(prefs);
  const r = analyzeInvention(ind, row, product, skills, decryptor, (id) => priceOf(id).unit, adjustedOf, facilityOf(prefs.facility, 'invention'));
  const running = b.running && b.owner === 'industry';
  parts.invention = () => ({
    ids,
    parameters: [
      fact('Предмет T2', typeName(t2.product), 'user'), fact('Креслення T1', typeName(row.from), 'static'),
      fact('Декриптор', decryptor ? `${typeName(decryptor.id)}: шанс ×${decryptor.chance}, ME ${decryptor.me}, TE ${decryptor.te}, прогони ${decryptor.runs}` : 'без декриптора', 'user'),
      ...skillFacts(ind, prefs, row.skills.map(([id]) => id)),
    ],
    section: [
      { title: 'Винахід', facts: [
        fact('Базовий шанс', num(product.chance * 100, 1), 'static', '%'), fact('Шанс однієї спроби', num(r.chance * 100, 2), 'calculated', '%'),
        fact('Копія після успіху', `${r.runs} прогонів, ME ${r.me}, TE ${r.te}`, 'calculated'),
        fact('Вартість роботи винаходу', isk(r.jobCost), 'calculated', 'ISK'), fact('Вартість однієї спроби', isk(r.attemptCost), 'calculated', 'ISK'),
        fact('Очікувано за один успіх', isk(r.perSuccess), 'estimate', 'ISK', 'середнє на багатьох спробах'),
        fact('Винахід на одиницю T2', isk(r.perUnit), 'estimate', 'ISK'), fact('Спроб для 90% хоча б одного успіху', r.attemptsFor90, 'calculated'),
        fact('Тривалість спроби', Math.round(row.time), 'static', 'с'),
      ], tables: [{ title: 'На одну спробу', origin: 'calculated' as const, columns: ['Предмет', 'type_id', 'Кількість', 'Ціна од., ISK', 'Разом, ISK'], rows: r.inputs.map((i) => [typeName(i.typeId), i.typeId, i.qty, num(i.unit), isk(i.total)]) }] },
    ],
    missing: r.missing.map((id) => `Ціна ${typeName(id)}: вартість спроби не порахована.`),
  });
  return (
    <Panel title={<><Name id={t2.product} /> <span className="dim">з {typeName(row.from)}</span></>} side={<button type="button" className="btn small" onClick={() => setIndustry({ invention: { ...prefs.invention, blueprintId: 0 } })}>Інший предмет</button>}>
      <div className="fields">
        <Select label="Декриптор" value={prefs.invention.decryptorId} options={[[0, 'Без декриптора'], ...ind.decryptors.map((d) => [d.id, `${typeName(d.id)}: шанс ×${d.chance}, ME ${d.me >= 0 ? '+' : ''}${d.me}, TE ${d.te >= 0 ? '+' : ''}${d.te}, прогони ${d.runs >= 0 ? '+' : ''}${d.runs}`] as const)]}
          onChange={(decryptorId) => setIndustry({ invention: { ...prefs.invention, decryptorId } })} />
        <button type="button" className="btn primary" onClick={() => (running ? cancelBatch() : void loadPrices(ids, 'industry', []))}>{running ? 'Зупинити' : `Оновити ціни (${ids.length})`}</button>
      </div>
      {running && <Progress done={b.done} total={b.total} label={`Завантажено ${b.done} з ${b.total}`} />}
      <ExpertOnly page="industry" what="Навички винаходу"><details className="facility"><summary>Навички винаходу</summary><SkillFields ind={ind} ids={row.skills.map(([id]) => id)} /></details></ExpertOnly>
      <FacilityFields ind={ind} value={prefs.facility} onChange={(facility) => setIndustry({ facility })} activity="invention" kind="manufacturing" />
      <dl className="stats">
        <Stat label="Шанс однієї спроби" note={`база ${fmtPct(product.chance * 100, 0)}`}>{fmtPct(r.chance * 100)}</Stat>
        <Stat label="Копія після успіху">{r.runs} прогон., ME {r.me}, TE {r.te}</Stat>
        <Stat label="Спроба коштує" note={`робота ${fmtPrice(r.jobCost)} ISK`}><Isk v={r.attemptCost} /></Stat>
        <Stat label="Очікувано за успіх" tone="accent" note="середнє на багатьох спробах"><Isk v={r.perSuccess} /></Stat>
        <Stat label="Винахід на одиницю T2"><Isk v={r.perUnit} /></Stat>
        <Stat label="Спроб для 90% хоча б одного успіху">{fmtQty(r.attemptsFor90)}</Stat>
        <Stat label="Тривалість спроби">{durationText(row.time)}</Stat>
      </dl>
      <table className="grid">
        <thead><tr><th>На одну спробу</th><th>Кількість</th><th>Ціна од.</th><th>Разом</th></tr></thead>
        <tbody>{r.inputs.map((i) => <tr key={i.typeId}><th scope="row"><Name id={i.typeId} /></th><td>{i.qty}</td><td>{fmtPrice(i.unit)}</td><td><Isk v={i.total} /></td></tr>)}</tbody>
      </table>
      <p className="dim">
        Шанс = база × (1 + (наука 1 + наука 2)/30 + шифрування/40) × декриптор. Це ймовірність: десять спроб можуть не дати жодної копії, а можуть дати кілька.
        Датакори й декриптор витрачаються за будь-якого результату. Вартість роботи винаходу береться як 2% від оцінки предмета T2 разом з індексом і податками: так описує вікі, звірте з вікном гри.
        Повну вартість одиниці T2 дивіться на сторінці <a href="#/manufacturing" onClick={() => setIndustry({ blueprintId: t2.id, me: r.me, te: r.te })}>Виробництво</a> і додайте до неї рядок «Винахід на одиницю».
      </p>
    </Panel>
  );
}

/** The two panels hand their current state here; the page builds one report from both. */
const parts: { invention: (() => { section: Section[]; parameters: Fact[]; ids: number[]; missing: string[] }) | null; research: Section | null } = { invention: null, research: null };

function pageReport(ind: Industry) {
  const prefs = industryPrefs.get();
  const inv = parts.invention?.() ?? null;
  const age = marketAge(inv?.ids ?? []);
  if (!inv && !parts.research) return null;
  return {
    module: { id: 'invention', title: 'Винахід T2 і дослідження креслень' },
    parameters: [...(inv?.parameters ?? []), ...facilityFacts(ind, prefs.facility, facilityOf(prefs.facility, 'invention'), 'Споруда винаходу й досліджень')],
    sections: [...(inv?.section ?? []), ...(parts.research ? [parts.research] : [])],
    sources: industrySources(ind, age.at, age.stale, ['Invention', 'Research']),
    warnings: age.problem ? [`Частина цін збережена раніше: ${age.problem}`] : [],
    missing: inv?.missing ?? [],
    assumptions: [
      'Вартість роботи винаходу: 2% від оцінки предмета T2 разом з індексом і податками, як описує вікі EVE University. Звірте з вікном гри.',
      'Шанс і «очікувано за успіх» є середніми на багатьох спробах, а не гарантією для кількох спроб.',
    ],
    methodology: [
      'Шанс = база × (1 + (наука 1 + наука 2) / 30 + шифрування / 40) × множник декриптора, не більше 100%.',
      'Очікувано за успіх = вартість спроби / шанс. Датакори й декриптор витрачаються за будь-якого результату.',
      'Спроб для 90% хоча б одного успіху = ⌈ln(0,1) / ln(1 − шанс)⌉.',
      'Дослідження рівня n = базовий час × таблиця рівнів (105, 250, 595 … 256 000 с) / 105 × (1 − 3% × Advanced Industry) × (1 − 5% × навичка) × (1 − бонус споруди).',
    ],
    limitations: ['Вартість робіт досліджень і копіювання не рахується: вона залежить від індексу системи.', 'Повна собівартість T2 = виробництво (сторінка «Виробництво») + рядок «Винахід на одиницю».'],
    request: `Проаналізуй цей розрахунок винаходу й досліджень NEXORA. Перевір шанс, очікувану вартість копії T2 і вплив декриптора, порівняй варіанти декрипторів і скажи, чи окупається винахід з урахуванням ринку T2 продукту. Відділи ймовірнісні оцінки від гарантованих витрат. ${INDUSTRY_REQUEST_TAIL}`,
  };
}

const LEVELS = Array.from({ length: 11 }, (_, i) => [i, String(i)] as const);

function ResearchPanel({ ind }: { ind: Industry }) {
  const prefs = useStore(industryPrefs);
  const [bpId, setBp] = useState(0);
  const [me, setMe] = useState<[number, number]>([0, 10]);
  const [te, setTe] = useState<[number, number]>([0, 10]);
  const [copies, setCopies] = useState(1);
  const [runs, setRuns] = useState(1);
  const bp = ind.blueprints.get(bpId);
  const t1 = useMemo(() => [...ind.blueprints.values()].filter((b) => b.meTime > 0 && !ind.inventedFrom.has(b.id)).map((b) => b.product), [ind]);
  const lvl = (name: keyof Industry['skills']) => skillLevel(ind, prefs, ind.skills[name]);
  const adv = lvl('Advanced Industry');
  const structureTe = prefs.facility.structureTe;
  parts.research = bp ? {
    title: `Дослідження й копіювання: ${typeName(bp.id)}`,
    facts: [
      fact(`ME ${me[0]} → ${me[1]}, тривалість`, Math.round(researchSeconds(bp.meTime, me[0], me[1], { advancedIndustry: adv, specific: lvl('Metallurgy') }, structureTe)), 'calculated', 'с'),
      fact(`TE ${te[0] * 2}% → ${te[1] * 2}%, тривалість`, Math.round(researchSeconds(bp.teTime, te[0], te[1], { advancedIndustry: adv, specific: lvl('Research') }, structureTe)), 'calculated', 'с'),
      fact(`${copies} копій × ${runs} прогонів, тривалість`, Math.round(copySeconds(bp, copies, runs, { advancedIndustry: adv, specific: lvl('Science') }, structureTe)), 'calculated', 'с'),
      fact('Advanced Industry', adv, prefs.skills[String(ind.skills['Advanced Industry'])] !== undefined ? 'user' : 'default'),
      fact('Metallurgy', lvl('Metallurgy'), prefs.skills[String(ind.skills.Metallurgy)] !== undefined ? 'user' : 'default'),
      fact('Research', lvl('Research'), prefs.skills[String(ind.skills.Research)] !== undefined ? 'user' : 'default'),
      fact('Science', lvl('Science'), prefs.skills[String(ind.skills.Science)] !== undefined ? 'user' : 'default'),
    ],
  } : null;
  return (
    <Panel icon="invention" title="Дослідження ME і TE, копіювання">
      <ProductSearch ids={t1} placeholder="Креслення T1: назва предмета" onPick={(id) => setBp(ind.byProduct.get(id)!.id)} />
      {!bp ? <Empty icon="invention">Оберіть креслення, щоб порахувати час досліджень і копій.</Empty> : (
        <>
          <p><Name id={bp.id} /></p>
          <div className="fields">
            <Select label="ME від" value={me[0]} options={LEVELS} onChange={(v) => setMe([v, Math.max(v, me[1])])} />
            <Select label="ME до" value={me[1]} options={LEVELS} onChange={(v) => setMe([Math.min(me[0], v), v])} />
            <Select label="TE від (рівень, 2% за рівень)" value={te[0]} options={LEVELS} onChange={(v) => setTe([v, Math.max(v, te[1])])} />
            <Select label="TE до" value={te[1]} options={LEVELS} onChange={(v) => setTe([Math.min(te[0], v), v])} />
            <NumberInput label="Копій" whole min={1} max={1000} value={copies} onChange={setCopies} />
            <NumberInput label="Прогонів у копії" whole min={1} max={bp.maxRuns || 1} value={runs} onChange={setRuns} />
          </div>
          <dl className="stats">
            <Stat label={`ME ${me[0]} → ${me[1]}`} note="Metallurgy">{durationText(researchSeconds(bp.meTime, me[0], me[1], { advancedIndustry: adv, specific: lvl('Metallurgy') }, structureTe))}</Stat>
            <Stat label={`TE ${te[0] * 2}% → ${te[1] * 2}%`} note="Research">{durationText(researchSeconds(bp.teTime, te[0], te[1], { advancedIndustry: adv, specific: lvl('Research') }, structureTe))}</Stat>
            <Stat label={`${copies} коп. × ${runs} прог.`} note="Science">{durationText(copySeconds(bp, copies, runs, { advancedIndustry: adv, specific: lvl('Science') }, structureTe))}</Stat>
          </dl>
          <ExpertOnly page="industry" what="Навички"><details className="facility"><summary>Навички</summary><SkillFields ind={ind} ids={[ind.skills['Advanced Industry'], ind.skills.Metallurgy, ind.skills.Research, ind.skills.Science]} /></details></ExpertOnly>
          <p className="dim">Рівень n триває базовий час × таблиця рівнів (105, 250, 595 … 256 000 с) ÷ 105. Бонус часу споруди береться з налаштувань виробництва. Вартість дослідження й копій залежить від індексу системи й тут не рахується.</p>
        </>
      )}
    </Panel>
  );
}

export function Invention() {
  return (
    <IndustryPage page="invention" title="Винахід і дослідження" lead="Очікувана вартість копії T2, вплив декрипторів, час досліджень ME і TE та копіювання.">
      {(ind) => (
        <>
          <RegisterExport spec={{ file: 'invention', build: () => pageReport(ind) }} />
          <InventionPanel ind={ind} />
          <ResearchPanel ind={ind} />
          <DataNote sources={['sde', 'esi', 'invention', 'research']} />
        </>
      )}
    </IndustryPage>
  );
}
