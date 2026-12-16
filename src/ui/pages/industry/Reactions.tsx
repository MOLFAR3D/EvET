import { useEffect, useMemo } from 'react';
import { fmtPct, fmtQty } from '../../../core/format';
import { react, skillGaps, type Industry } from '../../../core/industry';
import { batch, cancelBatch, loadPrices, marketStore, settingsStore, showCached } from '../../../state/app';
import { adjustedOf, adjustedStore, facilityOf, indicesStore, industryPrefs, materialPrice, productPrice, setIndustry, skillLevel, typeName, MATERIAL_PRICING_LABELS } from '../../../state/industry';
import { useStore } from '../../../state/store';
import { Badge, Empty, Isk, NumberInput, Panel, Progress, Segmented, RoiTerm, ExpertOnly } from '../../components';
import { RegisterExport } from '../../AiExport';
import { facilityFacts, industrySources, INDUSTRY_REQUEST_TAIL, JOB_COLUMNS, jobRow, marketAge, marketFeeFacts, skillFacts } from '../../reports/industry';
import { fact } from '../../../core/report';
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
  const skillIds = [...new Set([ind.skills.Reactions, ...list.flatMap((r) => r.skills.map(([id]) => id))])];
  const report = () => {
    const age = marketAge(ids);
    return {
      module: { id: 'reactions', title: 'Реакції: прибутковість' },
      location: marketFeeFacts(),
      parameters: [
        fact('Прогонів кожної реакції', prefs.runs, 'user'), fact('Продаж продукції', prefs.sellMode === 'immediate' ? 'одразу в ордери купівлі' : 'через свій ордер продажу', 'user'),
        fact('Як рахувати сировину', MATERIAL_PRICING_LABELS[prefs.pricing], 'user'),
        ...facilityFacts(ind, prefs.reaction, facility, 'Реакторна споруда'), ...skillFacts(ind, prefs, skillIds),
      ],
      sections: [{
        title: `Реакції: ${list.length}, з цінами ${priced}`,
        tables: [{ title: 'Усі реакції за прибутком за годину', origin: 'calculated' as const, columns: [...JOB_COLUMNS, 'Сировина (на прогін)'],
          rows: rows.map(({ r, res, gaps }) => [...jobRow(typeName(r.product), res, [gaps.missing.length ? 'бракує навичок' : '', gaps.omegaOnly.length ? 'лише Omega' : '', res.missingPrices.length ? `немає цін: ${res.missingPrices.map(typeName).join(', ')}` : ''].filter(Boolean).join('; ')),
            r.materials.map(([id, q]) => `${typeName(id)} × ${q}`).join(', ')]) }],
      }],
      sources: industrySources(ind, age.at, age.stale, ['Reactions']),
      warnings: [
        'Реакції запускаються лише в рафінеріях Upwell з реактором у системах з безпекою 0.4 і нижче (Lowsec, Nullsec, W-space). У Highsec їх не запустити.',
        ...(age.problem ? [`Частина цін збережена раніше: ${age.problem}`] : []),
      ],
      missing: priced < rows.length ? [`Для ${rows.length - priced} реакцій бракує цін ринку: прибуток не пораховано.`] : [],
      methodology: ['Тривалість = час × прогони × (1 − 4% × Reactions) × (1 − бонус споруди) × (1 − риги). Матеріальних бонусів від креслень немає, лише риги споруди.', 'Вартість роботи = оцінка за цінами CCP × (індекс системи × (1 − бонус споруди) + податок + SCC + податок Alpha).'],
      limitations: ['Не враховано паливні блоки й утримання споруди, перевезення, ризик у Lowsec і Nullsec.'],
      request: `Проаналізуй прибутковість реакцій з цього звіту NEXORA. Перевір розрахунки, оціни, які реакції реально вигідні з урахуванням ліквідності продуктів і сировини, ризиків місця запуску та капіталу. ${INDUSTRY_REQUEST_TAIL}`,
      payload: { prefs: { runs: prefs.runs, sellMode: prefs.sellMode, pricing: prefs.pricing }, rows: rows.map(({ r, res }) => ({ reactionId: r.id, productId: r.product, result: res })) },
    };
  };
  return (
    <>
      <RegisterExport spec={{ file: 'reactions', build: report }} />
      <Panel icon="settings" title="Умови">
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
        <ExpertOnly page="industry" what="Навички"><details className="facility"><summary>Навички</summary><SkillFields ind={ind} ids={[...new Set([ind.skills.Reactions, ...list.flatMap((r) => r.skills.map(([id]) => id))])]} /></details></ExpertOnly>
      </Panel>
      <Panel icon="reactions" title={`Реакції: ${list.length}, з цінами ${priced}`}>
        {priced === 0 ? <Empty icon="reactions">Цін ще немає. Оновіть ціни: потрібні ордери продуктів і сировини, близько {ids.length} запитів.</Empty> : (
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
