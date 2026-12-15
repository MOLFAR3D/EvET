import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtAge, fmtPct, fmtPrice, fmtQty } from '../../../core/format';
import type { Industry } from '../../../core/industry';
import { BAND_LABELS, cargoSummary, hubTrade, ROUTE_WARNING, routeSummary, shownSecurity, type HubTrade, type RouteSummary } from '../../../core/logistics';
import { parseItemList } from '../../../core/parseList';
import type { BookEntry, Hub } from '../../../core/types';
import { isAbort } from '../../../data/esi';
import { fetchRoute, fetchSystemKills } from '../../../data/industry';
import { clock, esi, market, marketStore, sde, settingsStore } from '../../../state/app';
import { industryPrefs, setIndustry } from '../../../state/industry';
import { createStore, persistentStore, useStore } from '../../../state/store';
import { Badge, Empty, Isk, NumberInput, Panel, Progress, Segmented, Select, Stat, RoiTerm } from '../../components';
import { DataNote, IndustryPage, Name } from './common';

const cargoText = persistentStore<string>('nexora.cargo', '', (v) => (typeof v === 'string' ? v.slice(0, 100_000) : ''));
const MAX_COMPARE = 30;
/** Order books per hub, for the comparison only. */
const hubBooks = createStore<Map<string, { entry: BookEntry; stale?: string }>>(new Map());
const key = (hub: Hub, id: number) => `${hub.stationId}:${id}`;

function RoutePanel({ ind }: { ind: Industry }) {
  const prefs = useStore(industryPrefs);
  const now = useStore(clock);
  const hubs = sde().hubs;
  const [route, setRoute] = useState<RouteSummary | null>(null);
  const [kills, setKills] = useState<{ ships: number; pods: number; at: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const from = hubs.find((h) => h.stationId === prefs.freight.from) ?? hubs[0]!;
  const to = hubs.find((h) => h.stationId === prefs.freight.to) ?? hubs[1]!;
  const setFreight = (patch: Partial<typeof prefs.freight>) => setIndustry({ freight: { ...prefs.freight, ...patch } });
  const load = async () => {
    setBusy(true);
    setError(null);
    try {
      const ids = await fetchRoute(esi, from.systemId, to.systemId, prefs.freight.safer ? 'Safer' : 'Shorter');
      setRoute(routeSummary(ids, ind.systems));
      const k = await fetchSystemKills(esi).catch(() => null);
      if (k) {
        const on = ids.map((id) => k.get(id)).filter(Boolean);
        setKills({ ships: on.reduce((s, x) => s + x!.ships, 0), pods: on.reduce((s, x) => s + x!.pods, 0), at: k.stamp?.lastModified ?? Date.now() });
      }
    } catch (e) {
      if (!isAbort(e)) setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  return (
    <Panel title="Маршрут між хабами">
      <div className="fields">
        <Select label="Звідки" value={from.stationId} options={hubs.map((h) => [h.stationId, h.short] as const)} onChange={(v) => { setFreight({ from: v }); setRoute(null); }} />
        <Select label="Куди" value={to.stationId} options={hubs.map((h) => [h.stationId, h.short] as const)} onChange={(v) => { setFreight({ to: v }); setRoute(null); }} />
        <Segmented label="Маршрут" value={prefs.freight.safer ? 'safer' : 'shorter'} options={[['safer', 'Через вищу безпеку'], ['shorter', 'Найкоротший']]} onChange={(v) => { setFreight({ safer: v === 'safer' }); setRoute(null); }} />
        <button type="button" className="btn primary" disabled={busy || from.systemId === to.systemId} onClick={() => void load()}>Порахувати маршрут</button>
      </div>
      {error && <p className="notice bad">{error}</p>}
      <p className="notice warn">{ROUTE_WARNING}</p>
      {route && (
        <>
          <dl className="stats">
            <Stat label="Стрибків">{route.jumps}</Stat>
            {(['high', 'low', 'null'] as const).map((b) => <Stat key={b} label={BAND_LABELS[b]} tone={b === 'high' ? undefined : route.bands[b] ? 'neg' : undefined}>{route.bands[b]}</Stat>)}
            <Stat label="Найнижча безпека">{route.lowest ? `${route.lowest.name} ${shownSecurity(route.lowest.security).toFixed(1)}` : '—'}</Stat>
            {kills && <Stat label="Знищено за годину на маршруті" note={`кораблі, капсули; ESI ${fmtAge(now - kills.at)}`}>{kills.ships} / {kills.pods}</Stat>}
          </dl>
          <details><summary>Системи маршруту</summary>
            <p className="dim">{route.systems.map((s) => `${s.name} ${shownSecurity(s.security).toFixed(1)}`).join(' → ')}</p>
          </details>
          <p className="dim">Маршрут рахує ESI. NEXORA не прокладає курс у грі й не керує кораблем. Втрати за годину лише натяк на активність, а не прогноз.</p>
        </>
      )}
    </Panel>
  );
}

function CargoPanel() {
  useEffect(() => void cargoText.hydrate(), []);
  const prefs = useStore(industryPrefs);
  const text = useStore(cargoText);
  const data = useStore(marketStore);
  const books = useStore(hubBooks);
  const settings = useStore(settingsStore);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const hubs = sde().hubs;
  const parsed = useMemo(() => parseItemList(text, (n) => sde().find(n)), [text]);
  const items = parsed.items.map((i) => ({ type: i.type, qty: i.qty ?? 1 }));
  const unitOf = (id: number) => {
    const local = [...hubs].map((h) => books.get(key(h, id))?.entry.book.sells[0]?.[0]).find((x) => x !== undefined);
    return data.get(id)?.book.book.sells[0]?.[0] ?? local ?? null;
  };
  const summary = cargoSummary(items.map((i) => ({ typeId: i.type.id, qty: i.qty, volume: i.type.volume, unit: unitOf(i.type.id) })), prefs.freight.capacity);
  const f = prefs.freight;
  const setFreight = (patch: Partial<typeof f>) => setIndustry({ freight: { ...f, ...patch } });
  const compare = async () => {
    abort.current?.abort();
    const c = new AbortController();
    abort.current = c;
    const list = items.slice(0, MAX_COMPARE);
    const jobs = list.flatMap((i) => hubs.map((h) => [h, i.type.id] as const));
    setBusy({ done: 0, total: jobs.length });
    let done = 0;
    await Promise.all(jobs.map(async ([h, id]) => {
      try {
        const r = await market.book(h, id, c.signal);
        hubBooks.set((m) => new Map(m).set(key(h, id), { entry: r.entry, ...(r.staleReason ? { stale: r.staleReason } : {}) }));
      } catch {
        // A hub without data for this item stays empty in the table.
      }
      setBusy({ done: ++done, total: jobs.length });
    }));
    setBusy(null);
  };
  const best = (id: number, qty: number, volume: number): { from: Hub; to: Hub; t: HubTrade } | null => {
    let top: { from: Hub; to: Hub; t: HubTrade } | null = null;
    for (const a of hubs) for (const b of hubs) {
      if (a === b) continue;
      const t = hubTrade(books.get(key(a, id))?.entry.book ?? null, books.get(key(b, id))?.entry.book ?? null, qty, volume, settings.fees, prefs.sellMode, f);
      if (t.profit !== null && (!top || t.profit > top.t.profit!)) top = { from: a, to: b, t };
    }
    return top;
  };
  const oldest = [...books.values()].reduce((m, x) => Math.min(m, x.entry.fetchedAt), Infinity);
  return (
    <Panel title="Вантаж і різниця цін між хабами">
      <textarea className="paste" rows={6} placeholder="Вставте список із вікна предметів або «назва кількість» у рядку" value={text} onChange={(e) => cargoText.set(e.target.value)} aria-label="Вантаж" />
      <div className="fields">
        <NumberInput label="Трюм, м³" min={1} max={1e9} value={f.capacity} onChange={(capacity) => setFreight({ capacity })} />
        <NumberInput label="Перевезення, ISK за м³" min={0} max={1e6} value={f.perM3} onChange={(perM3) => setFreight({ perM3 })} />
        <NumberInput label="Застава / страховка, % вартості" min={0} max={100} value={f.collateralPercent} onChange={(collateralPercent) => setFreight({ collateralPercent })} />
        <Segmented label="Продаж" value={prefs.sellMode} options={[['immediate', 'Продати зараз'], ['passive', 'Через ордер']]} onChange={(sellMode) => setIndustry({ sellMode })} />
      </div>
      {items.length === 0 ? <Empty>Вставте вантаж, щоб порахувати об'єм, вартість і кількість рейсів.</Empty> : (
        <>
          <dl className="stats">
            <Stat label="Об'єм">{fmtQty(Math.round(summary.m3))} м³</Stat>
            <Stat label="Вартість" note={summary.unpriced ? `без ціни: ${summary.unpriced}` : 'за найкращим ордером продажу'}><Isk v={summary.value} /></Stat>
            <Stat label="ISK за м³">{fmtPrice(summary.iskPerM3 === null ? null : Math.round(summary.iskPerM3))}</Stat>
            <Stat label="Рейсів" note={summary.lastTripFill === null ? undefined : `останній заповнено на ${fmtPct(summary.lastTripFill, 0)}`}>{summary.trips ?? '—'}</Stat>
          </dl>
          <div className="toolbar">
            <button type="button" className="btn primary" disabled={!!busy} onClick={() => void compare()}>Порівняти хаби ({Math.min(items.length, MAX_COMPARE)} предм.)</button>
            {busy && <button type="button" className="btn" onClick={() => abort.current?.abort()}>Зупинити</button>}
          </div>
          {busy && <Progress done={busy.done} total={busy.total} label={`Ордери хабів: ${busy.done} з ${busy.total}`} />}
          {books.size > 0 && (
            <div className="table-scroll">
              <table className="grid">
                <thead><tr><th>Предмет</th><th>К-сть</th><th>Купити в</th><th>Продати в</th><th>Капітал</th><th>Перевезення</th><th>Потенційно</th><th><RoiTerm /></th></tr></thead>
                <tbody>
                  {items.slice(0, MAX_COMPARE).map((i) => {
                    const x = best(i.type.id, i.qty, i.type.volume);
                    return (
                      <tr key={i.type.id}>
                        <th scope="row"><Name id={i.type.id} /></th>
                        <td>{fmtQty(i.qty)}</td>
                        {x ? (
                          <>
                            <td>{x.from.short} {x.t.short && <Badge tone="warn">не вистачає ордерів</Badge>}</td>
                            <td>{x.to.short}</td>
                            <td><Isk v={x.t.cost} /></td>
                            <td><Isk v={x.t.freight} /></td>
                            <td><Isk v={x.t.profit} signed /></td>
                            <td>{fmtPct(x.t.roi)}</td>
                          </>
                        ) : <td colSpan={6} className="dim">немає цін в обох хабах</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {Number.isFinite(oldest) && <p className="dim">Ордери хабів від {fmtAge(Date.now() - oldest)}. Купівля за середньою ціною всієї кількості з ордерів продажу; продаж за обраним способом, з податком і брокером. Ліквідність хабів різна: у малих хабах ордер може стояти днями.</p>}
        </>
      )}
    </Panel>
  );
}

export function Logistics() {
  return (
    <IndustryPage page="logistics" title="Логістика" lead="Об'єм і вартість вантажу, кількість рейсів, маршрут між хабами й різниця цін з урахуванням перевезення.">
      {(ind) => (
        <>
          <CargoPanel />
          <RoutePanel ind={ind} />
          <DataNote sources={['sde', 'esi']}>Безпека систем з SDE, маршрут і втрати з ESI. Вартість перевезення задаєте ви.</DataNote>
        </>
      )}
    </IndustryPage>
  );
}
