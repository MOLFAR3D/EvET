import { useEffect, useMemo, useState } from 'react';
import type { CharacterData } from '../../core/capsuleer';
import {
  aggregateItems, fleetJson, READINESS_HINTS, READINESS_LABELS, REASON_LABELS, reconstructFleet, refitSuggestions, SCENARIO_LABELS, shipReadiness, toEft, toMarkdown, toText,
  type Readiness, type Scenario, type ShipFit,
} from '../../core/fleet';
import { fmtDateTime, fmtQty } from '../../core/format';
import type { PilotData, Slot } from '../../core/pilotData';
import { batch, currentHub, loadPrices, marketStore } from '../../state/app';
import { accountsStore, activeStore, characterStore } from '../../state/capsuleer';
import { loadPilotData, pilotDataError, pilotDataStore, pilotName } from '../../state/pilot';
import { useStore } from '../../state/store';
import { RegisterExport } from '../AiExport';
import { fleetReport, type FleetRow } from '../reports/fleet';
import { Badge, copyText, download, Empty, fileStamp, Isk, Metric, PageHeader, Panel, Segmented, Stat, cx } from '../components';

const render = (typeId: number, size = 128) => `https://images.evetech.net/types/${typeId}/render?size=${size}`;

const TONE: Record<Readiness, 'ok' | 'warn' | 'bad' | 'info' | 'dim'> = { ready: 'ok', limited: 'info', refit: 'warn', unavailable: 'bad', hull: 'info', nodata: 'dim' };
const SCENARIOS: readonly (readonly [Scenario, string])[] = [['current', SCENARIO_LABELS.current], ['alpha', SCENARIO_LABELS.alpha], ['omega', SCENARIO_LABELS.omega]];
const SLOT_TITLES: Record<Slot, string> = { hi: 'Верхні слоти', med: 'Середні слоти', lo: 'Нижні слоти', rig: 'Риги', sub: 'Підсистеми' };
type Filter = 'all' | 'assembled' | 'problems';
const FILTERS: readonly (readonly [Filter, string])[] = [['all', 'Усі'], ['assembled', 'Зібрані'], ['problems', 'З обмеженнями']];
const Ready = ({ r }: { r: Readiness }) => <Badge tone={TONE[r]} title={READINESS_HINTS[r]}>{READINESS_LABELS[r]}</Badge>;
const title = (f: ShipFit) => (f.name ? `${f.hull} «${f.name}»` : f.hull);

export function Fleet() {
  const accounts = useStore(accountsStore);
  const active = useStore(activeStore);
  const all = useStore(characterStore);
  const pd = useStore(pilotDataStore);
  const err = useStore(pilotDataError);
  const acc = accounts.find((a) => a.characterId === active) ?? null;
  const data = acc ? all[acc.characterId] ?? null : null;
  useEffect(() => { void loadPilotData().catch(() => undefined); }, []);
  return (
    <>
      <PageHeader icon="fleet" title="Флот" lead="Ваш ангар: які кораблі готові летіти зараз, на Alpha і на Omega. Відкрийте корабель, щоб побачити фіт і що замінити." />
      {err && <p className="notice danger" role="alert">{err} <button type="button" className="btn small" onClick={() => void loadPilotData().catch(() => undefined)}>Спробувати ще</button></p>}
      {!acc ? <Panel><Empty icon="fleet" title="Ангар порожній, бо персонажа не підключено" action={<a className="btn primary" href="#/pilot">Підключити персонажа</a>}><p>Флот будується з майна й навичок персонажа з ESI. Потрібні дозволи «Майно» й «Навички».</p></Empty></Panel>
        : !data?.assets ? <Panel><Empty icon="fleet" title="Майно ще не синхронізовано" action={<a className="btn primary" href="#/pilot">Синхронізувати на сторінці «Пілот»</a>}><p>Персонаж {acc.name} підключений, але майна NEXORA ще не бачила. Потрібен дозвіл «Майно».</p></Empty></Panel>
          : !pd ? <Panel><Empty icon="fleet">Завантажуємо дані кораблів і модулів…</Empty></Panel>
            : <FleetBody pd={pd} data={data} />}
    </>
  );
}

function FleetBody({ pd, data }: { pd: PilotData; data: CharacterData }) {
  const prices = useStore(marketStore);
  const b = useStore(batch);
  const hub = currentHub();
  const [filter, setFilter] = useState<Filter>('all');
  const [scenario, setScenario] = useState<Scenario>('alpha');
  const [open, setOpen] = useState<number | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [hidePlaces, setHidePlaces] = useState(true);
  const skills = data.skills?.value.skills ?? [];
  const implants = data.implants?.value ?? [];
  const place = (id: number) => (id ? data.places?.[id] ?? `Місце ${id}` : 'невідомо');
  const rows = useMemo((): FleetRow[] => reconstructFleet(data.assets!.value, pd, pilotName, data.assetNames?.value).map((fit) => ({
    fit, place: `${place(fit.locationId)}${fit.inside !== 'ангар' ? ` · у ${fit.inside}` : ''}`,
    rs: { current: shipReadiness(fit, skills, pd, 'current', implants), alpha: shipReadiness(fit, skills, pd, 'alpha', implants), omega: shipReadiness(fit, skills, pd, 'omega', implants) },
  })), [data.assets, data.assetNames, data.places, skills, implants, pd]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = rows.filter((r) => filter === 'all' || (filter === 'assembled' ? r.fit.assembled : r.rs[scenario].readiness !== 'ready'));
  const sel = rows.find((r) => r.fit.itemId === open) ?? null;
  const priceOf = (id: number) => prices.get(id)?.book.book.sells[0]?.[0] ?? null;
  const refits = useMemo(() => (sel ? refitSuggestions(sel.fit, skills, pd, pilotName, priceOf, 5, implants) : []), [sel, skills, implants, pd, prices]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = (sc: Scenario, r: Readiness) => rows.filter((x) => x.rs[sc].readiness === r).length;
  const chosen = rows.filter((r) => picked.has(r.fit.itemId));
  const batchRows = chosen.length ? chosen : shown;
  const toggle = (id: number) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const mdOf = (r: FleetRow) => toMarkdown(r.fit, [r.rs.current, r.rs.alpha, r.rs.omega], r.fit.itemId === sel?.fit.itemId ? refits : refitSuggestions(r.fit, skills, pd, pilotName, priceOf, 5, implants));

  return (
    <>
      <RegisterExport spec={{ file: 'fleet', build: () => fleetReport(rows, sel ? { row: sel, refits } : null, data.assets!.fetchedAt, data.skills?.fetchedAt ?? null, hub.name, hidePlaces, pd.builtAt) }} />
      {!data.skills && <p className="notice warn">Навички не синхронізовано, тому готовність кораблів невідома. Потрібен дозвіл «Навички».</p>}
      <div className="metrics">
        <Metric icon="fleet" label="Кораблів" tone="accent" note={`зібраних ${rows.filter((r) => r.fit.assembled).length}`}>{rows.length}</Metric>
        {SCENARIOS.map(([sc, label]) => <Metric key={sc} icon={sc === 'omega' ? 'omega' : sc === 'alpha' ? 'clone' : 'ok'} tone={sc === 'omega' ? 'amber' : 'pos'} label={`Готові: ${label.toLowerCase()}`} note={`заміна модулів ${count(sc, 'refit')}, недоступні ${count(sc, 'unavailable')}`}>{count(sc, 'ready') + count(sc, 'limited')}</Metric>)}
      </div>

      <Panel title="Ангар" icon="fleet" side={<><Segmented label="Фільтр кораблів" value={filter} options={FILTERS} onChange={setFilter} />{filter === 'problems' && <Segmented label="Стан клону для фільтра" value={scenario} options={SCENARIOS} onChange={setScenario} />}</>}>
        {shown.length ? (
          <ul className="hangar">
            {shown.map((r) => {
              const why = r.rs.current.reasons[0] ?? r.rs.alpha.reasons[0];
              return (
                <li key={r.fit.itemId} className={cx('ship-card', open === r.fit.itemId && 'selected')}>
                  <button type="button" className="ship-open" aria-expanded={open === r.fit.itemId} onClick={() => setOpen(open === r.fit.itemId ? null : r.fit.itemId)}>
                    <img src={render(r.fit.typeId)} alt="" width={96} height={96} loading="lazy" />
                    <span className="ship-text">
                      <b>{r.fit.hull}</b>
                      <small className="dim">{r.fit.name ? `«${r.fit.name}» · ` : ''}{r.fit.assembled ? 'зібраний' : `запакований${r.fit.qty > 1 ? ` × ${r.fit.qty}` : ''}`}</small>
                      <small className="dim ship-place">{r.place}</small>
                    </span>
                  </button>
                  <div className="ship-ready">
                    <span><small className="dim">Зараз</small><Ready r={r.rs.current.readiness} /></span>
                    <span><small className="dim">Alpha</small><Ready r={r.rs.alpha.readiness} /></span>
                    <span><small className="dim">Omega</small><Ready r={r.rs.omega.readiness} /></span>
                  </div>
                  {why && <p className="ship-why">{why.text.startsWith(REASON_LABELS[why.kind]) ? why.text : <><b>{REASON_LABELS[why.kind]}:</b> {why.text}</>}</p>}
                  <label className="ship-pick check"><input type="checkbox" checked={picked.has(r.fit.itemId)} onChange={() => toggle(r.fit.itemId)} /> <span className="sr-only">Вибрати {title(r.fit)} для експорту</span></label>
                </li>
              );
            })}
          </ul>
        ) : <Empty icon="fleet">{rows.length ? 'За цим фільтром кораблів немає.' : 'У майні немає кораблів.'}</Empty>}
      </Panel>

      {sel && <ShipPanel row={sel} pd={pd} refits={refits} hidePlaces={hidePlaces} loading={b.running && b.owner === 'fleet'}
        onPrices={() => void loadPrices([...new Set(refits.flatMap((s) => s.candidates.map((c) => c.typeId)))].slice(0, 200), 'fleet', [])} hubName={hub.short} />}

      <details className="fold">
        <summary><b>Експорт флоту</b> <span className="dim">{chosen.length ? `вибрано ${chosen.length}` : `усі показані (${shown.length})`}, Markdown або JSON</span></summary>
        <div className="row">
          <button type="button" className="btn" disabled={!batchRows.length} onClick={() => void copyText(batchRows.map(mdOf).join('\n\n'), 'Флот скопійовано в Markdown')}>Копіювати Markdown</button>
          <button type="button" className="btn" disabled={!batchRows.length} onClick={() => download(`nexora-fleet-${fileStamp()}.json`, JSON.stringify(batchRows.map((r) => fleetJson(r.fit, [r.rs.current, r.rs.alpha, r.rs.omega], [], hidePlaces)), null, 2), 'application/json')}>Зберегти JSON</button>
          <label className="check"><input type="checkbox" checked={hidePlaces} onChange={(e) => setHidePlaces(e.target.checked)} /> Без місць кораблів</label>
        </div>
        <p className="dim">Позначте кораблі в ангарі квадратиком у куті картки, щоб експортувати лише їх. Майно отримано з ESI {fmtDateTime(data.assets!.fetchedAt)}.</p>
      </details>
    </>
  );
}
function ShipPanel({ row, pd, refits, hidePlaces, loading, onPrices, hubName }: {
  row: FleetRow; pd: PilotData; refits: ReturnType<typeof refitSuggestions>; hidePlaces: boolean; loading: boolean; onPrices: () => void; hubName: string;
}) {
  const [sc, setSc] = useState<Scenario>('alpha');
  const { fit } = row;
  const r = row.rs[sc];
  const bad = new Set(r.modules.filter((m) => !m.ok && m.item.itemId).map((m) => m.item.itemId));
  const badType = new Set(r.modules.filter((m) => !m.ok).map((m) => m.item.typeId));
  const eft = toEft(fit, pd);
  const ship = pd.ships.get(fit.typeId);
  const res = r.resources;
  const line = (m: ShipFit['drones'][number], extra?: string) => (
    <li key={m.itemId} className={cx(bad.has(m.itemId) && 'warn')}>{m.name}{m.qty > 1 ? ` × ${m.qty}` : ''}{extra}{bad.has(m.itemId) && ' · не працює'}</li>
  );
  return (
    <Panel className="ship-detail" title={title(fit)} side={<Segmented label="Стан клону" value={sc} options={SCENARIOS} onChange={setSc} />}>
      <div className="ship-detail-head"><img src={render(fit.typeId, 256)} alt="" width={120} height={120} /><p><Ready r={r.readiness} /> <span className="dim">{READINESS_HINTS[r.readiness]}</span></p></div>
      {!hidePlaces && <p className="dim">Де: {row.place}</p>}
      {r.notes.map((n) => <p key={n} className="notice">{n}</p>)}
      {r.reasons.length > 0 && <ul className="reasons">{r.reasons.map((x, i) => <li key={i}><b>{REASON_LABELS[x.kind]}:</b> {x.text}</li>)}</ul>}
      {fit.assembled && (
        <div className="split">
          <div>
            {(['hi', 'med', 'lo', 'rig', 'sub'] as const).filter((s) => fit.slots[s].length || (ship && ship[s === 'sub' ? 'subsystems' : s])).map((s) => (
              <div key={s}><h3>{SLOT_TITLES[s]}{ship && s !== 'sub' ? <small className="dim"> {fit.slots[s].length} з {ship[s]}</small> : null}</h3>
                <ul className="fit">{fit.slots[s].map((m) => line(m, m.charge ? ` (${m.charge.name} × ${m.charge.qty})` : ''))}</ul>
              </div>
            ))}
            {fit.drones.length > 0 && <><h3>Дрони</h3><ul className="fit">{aggregateItems(fit.drones).map((m) => (
              <li key={m.typeId} className={cx(badType.has(m.typeId) && 'warn')}>{m.name} × {m.qty}{badType.has(m.typeId) && ' · не працює'}</li>
            ))}</ul></>}
            {fit.cargo.length > 0 && <details><summary>Вантаж ({fit.cargo.length})</summary><ul className="fit">{fit.cargo.map((m) => line(m))}</ul></details>}
          </div>
          {res && (<div>
            <dl className="stats">
              <Stat label="CPU" tone={res.cpu.used > res.cpu.output ? 'neg' : undefined} note={res.uncounted.length ? 'не всі бонуси враховано' : 'з бонусами навичок, імплантів і модулів'}>{fmtQty(Math.round(res.cpu.used))} / {fmtQty(Math.round(res.cpu.output))}</Stat>
              <Stat label="Powergrid" tone={res.power.used > res.power.output ? 'neg' : undefined}>{fmtQty(Math.round(res.power.used))} / {fmtQty(Math.round(res.power.output))}</Stat>
              <Stat label="Калібрування" tone={res.calibration.used > res.calibration.output ? 'neg' : undefined}>{res.calibration.used} / {res.calibration.output}</Stat>
              <Stat label="Турелі / пускові">{res.turrets.used}/{res.turrets.output} · {res.launchers.used}/{res.launchers.output}</Stat>
            </dl>
            {res.applied.length > 0 && <details><summary>Враховані бонуси ({res.applied.length})</summary><ul className="fit">{res.applied.map((a) => <li key={a}>{a}</li>)}</ul></details>}
          </div>)}
        </div>
      )}
      {refits.length > 0 && (
        <>
          <h3>Заміни для Alpha</h3>
          <div className="row"><button type="button" className="btn" disabled={loading} onClick={onPrices}>{loading ? 'Завантажуємо ціни' : `Ціни замін у ${hubName}`}</button></div>
          <div className="table-scroll"><table className="grid">
            <thead><tr><th>Замінити</th><th>На</th><th>Перевірка</th><th>Ціна</th><th>Примітки</th></tr></thead>
            <tbody>{refits.flatMap((s) => (s.candidates.length ? s.candidates.map((c, i) => (
              <tr key={`${s.replace.itemId}-${s.replace.typeId}-${c.typeId}`}>
                <td>{i === 0 ? s.replace.name : ''}</td><td>{c.name}</td>
                <td>{c.validated ? <Badge tone="ok">перевірено</Badge> : <Badge tone="warn">попередньо</Badge>}</td>
                <td><Isk v={c.price} /></td><td className="dim">{c.notes.join(' ')}</td>
              </tr>
            )) : [<tr key={`${s.replace.itemId}-${s.replace.typeId}`}><td>{s.replace.name}</td><td colSpan={4} className="dim">Відповідника для Alpha не знайдено.</td></tr>]))}</tbody>
          </table></div>
          <p className="dim">Ціна: найдешевший ордер на продаж у вибраному хабі. «Попередньо» означає, що ресурси фіту не вдалося перевірити до кінця.</p>
        </>
      )}
      <div className="row">
        <button type="button" className="btn" disabled={!eft} title={eft ? undefined : 'EFT лише для зібраного корабля, де всі предмети відомі'} onClick={() => eft && void copyText(eft, 'Фіт EFT скопійовано: вставте його у вікні фітингу гри')}>Копіювати EFT</button>
        <button type="button" className="btn" onClick={() => void copyText(toText(fit, r, SCENARIO_LABELS[sc]), 'Текст скопійовано')}>Копіювати текст</button>
        <button type="button" className="btn" onClick={() => void copyText(toMarkdown(fit, [row.rs.current, row.rs.alpha, row.rs.omega], refits), 'Markdown скопійовано')}>Копіювати Markdown</button>
        <button type="button" className="btn" onClick={() => download(`nexora-ship-${fit.itemId}-${fileStamp()}.json`, JSON.stringify(fleetJson(fit, [row.rs.current, row.rs.alpha, row.rs.omega], refits, hidePlaces), null, 2), 'application/json')}>Зберегти JSON</button>
      </div>
    </Panel>
  );
}
