import { useEffect, useMemo } from 'react';
import { fmtPct, fmtQty } from '../../../core/format';
import { react, skillGaps, type Industry } from '../../../core/industry';
import { batch, cancelBatch, loadPrices, marketStore, settingsStore, showCached } from '../../../state/app';
import { adjustedOf, adjustedStore, facilityOf, indicesStore, industryPrefs, materialPrice, productPrice, setIndustry, skillLevel, typeName } from '../../../state/industry';
import { useStore } from '../../../state/store';
import { Badge, Empty, Isk, NumberInput, Panel, Progress, Segmented, RoiTerm } from '../../components';
import { DataNote, durationText, FacilityFields, IndustryPage, Name, SkillFields } from './common';

function Body({ ind }: { ind: Industry }) {
  const prefs = useStore(industryPrefs);
  const data = useStore(marketStore);
  const settings = useStore(settingsStore);
  useStore(adjustedStore);
  useStore(indicesStore);
  const b = useStore(batch);
  const list = useMemo(() => [...ind.reactions.values()], [ind]);
  const ids = useMemo(() => [...new Set(list.flatMap((r) => [r.product, ...r.materials.map(([id]) => id)]))], [list]);
  useEffect(() => void showCached(ids), [ids.join()]);
  const level = (id: number) => skillLevel(ind, prefs, id);
  const facility = facilityOf(prefs.reaction, 'reaction');
  const rows = list.map((r) => ({
    r, res: react(r, {
      runs: prefs.runs, me: 0, te: 0, facility, skills: level, priceOf: materialPrice(prefs), adjusted: adjustedOf,
      productPrice: productPrice(prefs.sellMode)(r.product), sellMode: prefs.sellMode, fees: settings.fees,
    }, ind.skills), gaps: skillGaps(r.skills, level, ind.alpha),
  })).sort((a, b2) => (b2.res.profitPerHour ?? -Infinity) - (a.res.profitPerHour ?? -Infinity));
  const priced = rows.filter((x) => x.res.profit !== null).length;
  const running = b.running && b.owner === 'industry';
  void data;
  return (
    <>
      <Panel title="Умови">
        <p className="notice info">
          Реакції потребують навички Reactions, рафінерії Upwell з реактором і системи з безпекою 0.4 або нижче (Lowsec, Nullsec, W-space). У Highsec їх не запустити.
          Альфа-клони не мають доступу до частини навичок: позначено в таблиці.
        </p>
        <div className="fields">
          <NumberInput label="Прогонів" whole min={1} max={100_000} value={prefs.runs} onChange={(runs) => setIndustry({ runs })} />
        </div>
        <div className="toolbar">
          <Segmented label="Продаж" value={prefs.sellMode} options={[['immediate', 'Продати зараз'], ['passive', 'Через ордер']]} onChange={(sellMode) => setIndustry({ sellMode })} />
          <button type="button" className="btn primary" onClick={() => (running ? cancelBatch() : void loadPrices(ids, 'industry', []))}>{running ? 'Зупинити' : `Оновити ціни (${ids.length})`}</button>
        </div>
        {running && <Progress done={b.done} total={b.total} label={`Завантажено ${b.done} з ${b.total}`} />}
        <FacilityFields ind={ind} value={prefs.reaction} onChange={(reaction) => setIndustry({ reaction })} activity="reaction" kind="reaction" />
        <details className="facility"><summary>Навички</summary><SkillFields ind={ind} ids={[...new Set([ind.skills.Reactions, ...list.flatMap((r) => r.skills.map(([id]) => id))])]} /></details>
      </Panel>
      <Panel title={`Реакції: ${list.length}, з цінами ${priced}`}>
        {priced === 0 ? <Empty>Цін ще немає. Оновіть ціни: потрібні ордери продуктів і сировини, близько {ids.length} запитів.</Empty> : (
          <div className="table-scroll">
            <table className="grid">
              <thead><tr><th>Продукт</th><th>Вихід</th><th>Сировина</th><th>Робота</th><th>Прибуток</th><th><RoiTerm /></th><th>Тривалість</th><th>За годину</th><th /></tr></thead>
              <tbody>
                {rows.map(({ r, res, gaps }) => (
                  <tr key={r.id}>
                    <th scope="row"><Name id={r.product} /></th>
                    <td>{fmtQty(res.units)}</td>
                    <td title={r.materials.map(([id, q]) => `${typeName(id)} × ${q}`).join(', ')}><Isk v={res.materialCost} /></td>
                    <td><Isk v={res.jobCost} /></td>
                    <td><Isk v={res.profit} signed /></td>
                    <td>{fmtPct(res.roi)}</td>
                    <td>{durationText(res.seconds)}</td>
                    <td><Isk v={res.profitPerHour} signed /></td>
                    <td>{gaps.missing.length > 0 && <Badge tone="warn">бракує навичок</Badge>} {gaps.omegaOnly.length > 0 && <Badge tone="dim">Omega</Badge>} {res.missingPrices.length > 0 && <Badge tone="warn">немає цін: {res.missingPrices.length}</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="dim">Сировина за обраним способом оцінки, свій газ і місячна руда теж рахуються за ринком. Матеріальних бонусів реакції не мають, крім ригів споруди. Це потенційні цифри.</p>
      </Panel>
      <DataNote sources={['sde', 'esi', 'reactions']} />
    </>
  );
}

export function Reactions() {
  return (
    <IndustryPage page="reactions" title="Реакції" lead="Прибутковість усіх реакцій за цінами ринку, з умовами, де їх можна запустити.">
      {(ind) => <Body ind={ind} />}
    </IndustryPage>
  );
}
