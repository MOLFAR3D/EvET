import { useEffect, useMemo } from 'react';
import { fmtPct, fmtPrice, fmtQty } from '../../../core/format';
import type { Industry } from '../../../core/industry';
import { ORES } from '../../../core/mining';
import { cloneRefineImplant, compareRefining, REFINERY_KINDS, REFINERY_LABELS, refine, yieldFor, type RefineryKind, type RefineSkills, type RigTier, type Security } from '../../../core/refining';
import { batch, cancelBatch, loadPrices, marketStore, settingsStore, showCached } from '../../../state/app';
import { adjustedOf, adjustedStore, industryPrefs, productPrice, setIndustry, skillLevel, typeName } from '../../../state/industry';
import { useStore } from '../../../state/store';
import { activeImplants, characterStore } from '../../../state/capsuleer';
import { Badge, Isk, NumberInput, Panel, Progress, Segmented, Select, Stat, ExpertOnly } from '../../components';
import { RegisterExport } from '../../AiExport';
import { industrySources, INDUSTRY_REQUEST_TAIL, marketAge, marketFeeFacts, skillFacts } from '../../reports/industry';
import { fact, isk, num } from '../../../core/report';
import { DataNote, IndustryPage, Name, ProductSearch, SkillFields, StartSearch } from './common';

const RAW_OF = new Map(ORES.filter((o) => o.compressedId).map((o) => [o.compressedId!, o.id]));
const COMPRESSED_OF = new Map(ORES.filter((o) => o.compressedId).map((o) => [o.id, o.compressedId!]));
const BEST = { raw: 'продати сирим', compressed: 'стиснути й продати', refined: 'переробити й продати мінерали' } as const;

function Body({ ind }: { ind: Industry }) {
  const prefs = useStore(industryPrefs);
  const settings = useStore(settingsStore);
  useStore(marketStore);
  useStore(adjustedStore);
  useStore(characterStore);
  const b = useStore(batch);
  const list = useMemo(() => [...ind.reprocessing.keys()], [ind]);
  const item = ind.reprocessing.get(prefs.refineTypeId) ?? null;
  const rawId = item ? RAW_OF.get(item.typeId) ?? item.typeId : 0;
  const compressedId = item ? COMPRESSED_OF.get(rawId) ?? null : null;
  const ids = useMemo(() => (item ? [...new Set([rawId, ...(compressedId ? [compressedId] : []), ...item.materials.map(([id]) => id)])] : []), [item, rawId, compressedId]);
  useEffect(() => void showCached(ids), [ids.join()]);
  if (!item) {
    return (
      <StartSearch icon="refining" title="Що переробляти?" search={<ProductSearch ids={list} placeholder="Руда, лід або модуль, наприклад Veldspar" onPick={(refineTypeId) => setIndustry({ refineTypeId })} />}>
        <p>У SDE {list.length} предметів, що розбираються на матеріали. NEXORA покаже вихід з вашими навичками і що вигідніше: продати сирим, стиснутим чи переробленим.</p>
      </StartSearch>
    );
  }
  const lvl = (id: number) => skillLevel(ind, prefs, id);
  // -1: the implant of the active character's clone, when ESI shared it.
  const clone = activeImplants();
  const fromClone = prefs.implant === -1;
  const implant = fromClone ? (clone ? cloneRefineImplant(clone.ids) : 0) : prefs.implant;
  const skills: RefineSkills = {
    reprocessing: lvl(ind.skills.Reprocessing), efficiency: lvl(ind.skills['Reprocessing Efficiency']), scrapmetal: lvl(ind.skills['Scrapmetal Processing']),
    specific: lvl, implant,
  };
  const y = yieldFor(item, prefs.refinery, skills);
  const result = refine(item, prefs.refineQty, y);
  const price = productPrice(prefs.sellMode);
  // A compressed ore refines like its raw form; prices are per unit, so the same quantity compares directly.
  const c = compareRefining(result, price(rawId), compressedId ? price(compressedId) : null, price, adjustedOf, prefs.refinery.tax, settings.fees, prefs.sellMode);
  const running = b.running && b.owner === 'industry';
  const setRef = (patch: Partial<typeof prefs.refinery>) => setIndustry({ refinery: { ...prefs.refinery, ...patch } });
  const skillIds = [ind.skills.Reprocessing, ind.skills['Reprocessing Efficiency'], item.skill || ind.skills['Scrapmetal Processing']];
  const report = () => {
    const age = marketAge(ids);
    const r = prefs.refinery;
    return {
      module: { id: 'refining', title: `Переробка: ${typeName(item.typeId)}` },
      location: marketFeeFacts(),
      parameters: [
        fact('Предмет', typeName(item.typeId), 'user'), fact('Кількість', prefs.refineQty, 'user'), fact('Порція переробки', item.portion, 'static'),
        fact('Де переробляти', REFINERY_LABELS[r.kind], 'user'),
        ...(r.kind === 'npc' ? [fact('Обладнання станції', r.stationBase, 'user', '%')] : [fact('Риг переробки', r.rig ? `T${r.rig}` : 'немає', 'user'), fact('Безпека системи', r.security, 'user')]),
        fact('Податок переробки', r.tax, 'user', '%', 'від оцінки мінералів за цінами CCP'),
        fact('Імплант RX-80x', implant ? `${implant}%` : 'немає', fromClone && clone ? 'character' : 'user', fromClone ? (clone ? `з клону ${clone.who}` : 'імпланти персонажа невідомі, вважаємо без імпланта') : undefined),
        fact('Продаж', prefs.sellMode === 'immediate' ? 'одразу в ордери купівлі' : 'через свій ордер продажу', 'user'),
        ...skillFacts(ind, prefs, skillIds),
      ],
      sections: [
        { title: 'Порівняння', facts: [
          fact('Вихід переробки', num(y, 3), 'calculated', '%'), fact('Перероблено', result.processed, 'calculated', 'од.'), fact('Лишається неперероблених', result.leftover, 'calculated', 'од.', 'неповна порція, рахується як продаж сирим'),
          fact('Продати сирим, після комісій', isk(c.raw), 'calculated', 'ISK'),
          fact('Стиснути й продати, після комісій', compressedId ? isk(c.compressed) : null, 'calculated', 'ISK', compressedId ? 'стиснення без втрат' : 'стисненої форми немає'),
          fact('Податок переробки', isk(c.tax), 'calculated', 'ISK'),
          fact('Переробити й продати мінерали, після комісій і податку', isk(c.refined), 'calculated', 'ISK'),
          fact('Вигідніше за цих припущень', c.best ? BEST[c.best] : null, 'calculated'),
        ] },
        { title: 'Вихід матеріалів', tables: [{ title: 'Матеріали після переробки', origin: 'calculated' as const, columns: ['Матеріал', 'type_id', 'Кількість', 'Ціна од., ISK', 'Після комісій, ISK'],
          rows: c.refinedLines.map((l) => [typeName(l.typeId), l.typeId, l.qty, num(l.unit), isk(l.net)]) }] },
      ],
      sources: industrySources(ind, age.at, age.stale, ['Reprocessing']),
      warnings: age.problem ? [`Частина цін збережена раніше: ${age.problem}`] : [],
      missing: c.missing.map((id) => `Ціна ${typeName(id)}: варіант переробки не порахований.`),
      methodology: [
        'Вихід = база × (1 + 3% × Reprocessing) × (1 + 2% × Reprocessing Efficiency) × (1 + 2% × навичка руди) × (1 + імплант). Для структур база = (50 + риг) × (1 + безпека) × (1 + бонус споруди).',
        'Модулі й кораблі: лише Scrapmetal Processing, без бонусів споруди. Кожен матеріал округлюється вниз.',
        'Корабель, на якому ви летите, на переробку не впливає: у SDE жоден корабель не має бонусу до виходу переробки. Діють лише споруда, риг, безпека системи, навички й імплант RX-80x.',
        'Податок береться з оцінки мінералів за цінами CCP. Варіанти порівнюються після податку з продажу (і брокера, якщо через ордер).',
      ],
      limitations: ['Не враховано перевезення до місця переробки й продажу, ризик зсуву ціни при продажі великої кількості мінералів.'],
      request: `Перевір цей розрахунок переробки NEXORA для ${typeName(item.typeId)}: вихід, податок і порівняння продажу сирим, стиснутим і переробленим. Скажи, чи висновок стійкий до зміни цін і що варто покращити (навички, споруда, імплант). ${INDUSTRY_REQUEST_TAIL}`,
      payload: { typeId: item.typeId, qty: prefs.refineQty, refinery: r, implant, yieldPercent: y, result, comparison: c },
    };
  };
  return (
    <>
      <RegisterExport spec={{ file: 'refining', build: report }} />
      <Panel title={<Name id={item.typeId} />} side={<button type="button" className="btn small" onClick={() => setIndustry({ refineTypeId: 0 })}>Інший предмет</button>}>
        <div className="fields">
          <NumberInput label="Кількість" whole min={1} max={1e12} value={prefs.refineQty} onChange={(refineQty) => setIndustry({ refineQty })} />
          <Select label="Де переробляти" value={prefs.refinery.kind} hint="Структури Athanor, Tatara й фракційні Fortizar мають власний бонус до виходу." options={REFINERY_KINDS.map((k) => [k, REFINERY_LABELS[k]] as [RefineryKind, string])} onChange={(kind) => setRef({ kind })} />
          {prefs.refinery.kind === 'npc'
            ? <NumberInput label="Обладнання станції, %" min={0} max={60} value={prefs.refinery.stationBase} onChange={(stationBase) => setRef({ stationBase })} />
            : (
              <>
                <Select label="Риг переробки" value={prefs.refinery.rig} options={[[0, 'Немає'], [1, 'T1'], [2, 'T2']] as [RigTier, string][]} onChange={(rig) => setRef({ rig })} />
                <Select label="Безпека системи" value={prefs.refinery.security} options={[['high', 'Highsec'], ['low', 'Lowsec'], ['null', 'Nullsec / W-space']] as [Security, string][]} onChange={(security) => setRef({ security })} />
              </>
            )}
          <NumberInput label="Податок переробки, %" min={0} max={100} value={prefs.refinery.tax} onChange={(tax) => setRef({ tax })} />
          <Select label="Імплант RX-80x" value={prefs.implant} hint={fromClone ? (clone ? `Zainou 'Beancounter' Reprocessing з клону ${clone.who}: ${implant ? `${implant}%` : 'немає'}.` : 'Персонаж не підключений або не поділився імплантами: рахуємо без імпланта.') : 'Імплант у слоті 8, +1, +2 або +4% до виходу руди й льоду.'} options={[[-1, clone ? `З персонажа (${implant}%)` : 'З персонажа'], [0, 'Немає'], [1, 'RX-801, 1%'], [2, 'RX-802, 2%'], [4, 'RX-804, 4%']]} onChange={(implant) => setIndustry({ implant })} />
        </div>
        <ExpertOnly page="industry" what="Навички"><details className="facility"><summary>Навички</summary><SkillFields ind={ind} ids={skillIds} /></details></ExpertOnly>
        <div className="toolbar">
          <Segmented label="Продаж" value={prefs.sellMode} options={[['immediate', 'Продати зараз'], ['passive', 'Через ордер']]} onChange={(sellMode) => setIndustry({ sellMode })} />
          <button type="button" className="btn primary" onClick={() => (running ? cancelBatch() : void loadPrices(ids, 'industry', []))}>{running ? 'Зупинити' : `Оновити ціни (${ids.length})`}</button>
        </div>
        {running && <Progress done={b.done} total={b.total} label={`Завантажено ${b.done} з ${b.total}`} />}
        <dl className="stats">
          <Stat label="Вихід переробки" note={item.skill ? 'руда або лід' : 'металобрухт: лише Scrapmetal Processing'}>{fmtPct(y, 2)}</Stat>
          <Stat label="Перероблено" note={result.leftover ? `${fmtQty(result.leftover)} од. лишаться: порція ${item.portion}` : `порція ${item.portion}`}>{fmtQty(result.processed)}</Stat>
          <Stat label="Продати сирим"><Isk v={c.raw} /></Stat>
          <Stat label="Стиснути й продати" note={compressedId ? 'стиснення без втрат' : 'стисненої форми немає'}><Isk v={c.compressed} /></Stat>
          <Stat label="Переробити й продати" note={c.tax === null ? 'податок невідомий: немає цін CCP' : `мінус податок ${fmtPrice(c.tax)} ISK`}><Isk v={c.refined} /></Stat>
        </dl>
        {c.best ? <p className="notice info">За цих припущень вигідніше <b>{BEST[c.best]}</b>. Різниця залежить від цін саме зараз і обраного способу продажу.</p>
          : <p className="dim">Оновіть ціни, щоб порівняти.</p>}
        {c.missing.length > 0 && <p className="notice warn">Немає ціни для {c.missing.length} матеріалів: перероблений варіант не порахований.</p>}
      </Panel>
      <Panel icon="refining" title="Вихід матеріалів">
        <table className="grid">
          <thead><tr><th>Матеріал</th><th>Кількість</th><th>Ціна од.</th><th>Після комісій</th></tr></thead>
          <tbody>{c.refinedLines.map((l) => <tr key={l.typeId}><th scope="row"><Name id={l.typeId} /></th><td>{fmtQty(l.qty)}</td><td>{fmtPrice(l.unit)}</td><td><Isk v={l.net} /></td></tr>)}</tbody>
        </table>
        <p className="dim">
          Вихід = база × (1 + 0,03 × Reprocessing) × (1 + 0,02 × Reprocessing Efficiency) × (1 + 0,02 × навичка руди) × (1 + імплант); для структур база = (50 + риг) × (1 + безпека) × (1 + бонус споруди).
          Корабель на вихід не впливає: бонуси дають лише споруда, риг, навички й імплант. Кожен матеріал округлюється вниз. Податок береться з оціночної вартості мінералів (ціни CCP). {!item.skill && <Badge tone="info">модулі й кораблі: лише Scrapmetal Processing, без бонусів споруди</Badge>}
        </p>
      </Panel>
      <DataNote sources={['sde', 'esi', 'reprocessing']} />
    </>
  );
}

export function Refining() {
  return (
    <IndustryPage page="refining" title="Переробка" lead="Вихід мінералів з вашими навичками і що вигідніше: продати сирим, стиснутим чи переробленим.">
      {(ind) => <Body ind={ind} />}
    </IndustryPage>
  );
}
