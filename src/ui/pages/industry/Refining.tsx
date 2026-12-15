import { useEffect, useMemo } from 'react';
import { fmtPct, fmtPrice, fmtQty } from '../../../core/format';
import type { Industry } from '../../../core/industry';
import { ORES } from '../../../core/mining';
import { compareRefining, REFINERY_LABELS, refine, yieldFor, type RefineryKind, type RefineSkills, type RigTier, type Security } from '../../../core/refining';
import { batch, cancelBatch, loadPrices, marketStore, settingsStore, showCached } from '../../../state/app';
import { adjustedOf, adjustedStore, industryPrefs, productPrice, setIndustry, skillLevel } from '../../../state/industry';
import { useStore } from '../../../state/store';
import { Badge, Empty, Isk, NumberInput, Panel, Progress, Segmented, Select, Stat } from '../../components';
import { DataNote, IndustryPage, Name, ProductSearch, SkillFields } from './common';

const RAW_OF = new Map(ORES.filter((o) => o.compressedId).map((o) => [o.compressedId!, o.id]));
const COMPRESSED_OF = new Map(ORES.filter((o) => o.compressedId).map((o) => [o.id, o.compressedId!]));
const BEST = { raw: 'продати сирим', compressed: 'стиснути й продати', refined: 'переробити й продати мінерали' } as const;

function Body({ ind }: { ind: Industry }) {
  const prefs = useStore(industryPrefs);
  const settings = useStore(settingsStore);
  useStore(marketStore);
  useStore(adjustedStore);
  const b = useStore(batch);
  const list = useMemo(() => [...ind.reprocessing.keys()], [ind]);
  const item = ind.reprocessing.get(prefs.refineTypeId) ?? null;
  const rawId = item ? RAW_OF.get(item.typeId) ?? item.typeId : 0;
  const compressedId = item ? COMPRESSED_OF.get(rawId) ?? null : null;
  const ids = useMemo(() => (item ? [...new Set([rawId, ...(compressedId ? [compressedId] : []), ...item.materials.map(([id]) => id)])] : []), [item, rawId, compressedId]);
  useEffect(() => void showCached(ids), [ids.join()]);
  if (!item) {
    return (
      <Panel title="Що переробляти">
        <ProductSearch ids={list} placeholder="Руда, лід, модуль: назва" onPick={(refineTypeId) => setIndustry({ refineTypeId })} />
        <Empty>Знайдіть предмет: у SDE {list.length} предметів, що розбираються на матеріали.</Empty>
      </Panel>
    );
  }
  const lvl = (id: number) => skillLevel(ind, prefs, id);
  const skills: RefineSkills = {
    reprocessing: lvl(ind.skills.Reprocessing), efficiency: lvl(ind.skills['Reprocessing Efficiency']), scrapmetal: lvl(ind.skills['Scrapmetal Processing']),
    specific: lvl, implant: prefs.implant,
  };
  const y = yieldFor(item, prefs.refinery, skills);
  const result = refine(item, prefs.refineQty, y);
  const price = productPrice(prefs.sellMode);
  // A compressed ore refines like its raw form; prices are per unit, so the same quantity compares directly.
  const c = compareRefining(result, price(rawId), compressedId ? price(compressedId) : null, price, adjustedOf, prefs.refinery.tax, settings.fees, prefs.sellMode);
  const running = b.running && b.owner === 'industry';
  const setRef = (patch: Partial<typeof prefs.refinery>) => setIndustry({ refinery: { ...prefs.refinery, ...patch } });
  const skillIds = [ind.skills.Reprocessing, ind.skills['Reprocessing Efficiency'], item.skill || ind.skills['Scrapmetal Processing']];
  return (
    <>
      <Panel title={<Name id={item.typeId} />} side={<button type="button" className="btn small" onClick={() => setIndustry({ refineTypeId: 0 })}>Інший предмет</button>}>
        <div className="fields">
          <NumberInput label="Кількість" whole min={1} max={1e12} value={prefs.refineQty} onChange={(refineQty) => setIndustry({ refineQty })} />
          <Select label="Де переробляти" value={prefs.refinery.kind} options={Object.entries(REFINERY_LABELS) as [RefineryKind, string][]} onChange={(kind) => setRef({ kind })} />
          {prefs.refinery.kind === 'npc'
            ? <NumberInput label="Обладнання станції, %" min={0} max={60} value={prefs.refinery.stationBase} onChange={(stationBase) => setRef({ stationBase })} />
            : (
              <>
                <Select label="Риг переробки" value={prefs.refinery.rig} options={[[0, 'Немає'], [1, 'T1'], [2, 'T2']] as [RigTier, string][]} onChange={(rig) => setRef({ rig })} />
                <Select label="Безпека системи" value={prefs.refinery.security} options={[['high', 'Highsec'], ['low', 'Lowsec'], ['null', 'Nullsec / W-space']] as [Security, string][]} onChange={(security) => setRef({ security })} />
              </>
            )}
          <NumberInput label="Податок переробки, %" min={0} max={100} value={prefs.refinery.tax} onChange={(tax) => setRef({ tax })} />
          <Select label="Імплант RX-80x" value={prefs.implant} options={[[0, 'Немає'], [1, '1%'], [2, '2%'], [4, '4%']]} onChange={(implant) => setIndustry({ implant })} />
        </div>
        <details className="facility"><summary>Навички</summary><SkillFields ind={ind} ids={skillIds} /></details>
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
      <Panel title="Вихід матеріалів">
        <table className="grid">
          <thead><tr><th>Матеріал</th><th>Кількість</th><th>Ціна од.</th><th>Після комісій</th></tr></thead>
          <tbody>{c.refinedLines.map((l) => <tr key={l.typeId}><th scope="row"><Name id={l.typeId} /></th><td>{fmtQty(l.qty)}</td><td>{fmtPrice(l.unit)}</td><td><Isk v={l.net} /></td></tr>)}</tbody>
        </table>
        <p className="dim">
          Вихід = база × (1 + 0,03 × Reprocessing) × (1 + 0,02 × Reprocessing Efficiency) × (1 + 0,02 × навичка руди) × (1 + імплант); для структур база = (50 + риг) × (1 + безпека) × (1 + бонус споруди).
          Кожен матеріал округлюється вниз. Податок береться з оціночної вартості мінералів (ціни CCP). {!item.skill && <Badge tone="info">модулі й кораблі: лише Scrapmetal Processing, без бонусів споруди</Badge>}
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
