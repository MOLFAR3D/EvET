import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { fmtAge, fmtDateTime, fmtPct } from '../../../core/format';
import type { Industry } from '../../../core/industry';
import { clock, currentHub, sde, toast } from '../../../state/app';
import {
  adjustedStore, characterSkills, industryError, industryPrefs, industryRefresh, industryStore, indicesStore, loadIndustry, refreshIndustry,
  setIndustry, showCachedIndustry, skillLevel, typeName, type FacilityPrefs,
} from '../../../state/industry';
import { characterStore } from '../../../state/capsuleer';
import { useStore } from '../../../state/store';
import { Badge, Empty, ExpertOnly, ItemIcon, ModeSwitch, NumberInput, Select, useExpert, PageHeader, Panel } from '../../components';
import { Sources } from '../../intel';
import type { IconName } from '../../icons';
import type { SourceId } from '../../../core/intel/common';
import type { CostActivity } from '../../../data/industry';

/** Loads the industry data file and cached CCP prices. Pages render only once it is in. */
export function useIndustry(): Industry | null {
  const ind = useStore(industryStore);
  useEffect(() => {
    void loadIndustry().catch(() => undefined);
    void showCachedIndustry().then(() => refreshIndustry()).catch(() => undefined);
  }, []);
  return ind;
}

const PAGE_ICONS: Record<string, IconName> = { 'industry-scan': 'scanner', manufacturing: 'manufacturing', invention: 'invention', reactions: 'reactions', refining: 'refining', planetary: 'planetary', logistics: 'logistics' };

export function IndustryPage({ page, title, lead, children }: { page?: string; title: string; lead: string; children: (ind: Industry) => ReactNode }) {
  const ind = useIndustry();
  const error = useStore(industryError);
  return (
    <>
      <PageHeader icon={PAGE_ICONS[page ?? ''] ?? 'manufacturing'} title={title} lead={lead} actions={<ModeSwitch page="industry" />} />
      {error ? <p className="notice danger">{error}</p> : !ind ? <Panel><Empty icon={PAGE_ICONS[page ?? ''] ?? 'manufacturing'}>Завантажуємо промислові дані (близько 260 КБ)…</Empty></Panel> : children(ind)}
    </>
  );
}

/** First screen of a calculator that starts from one item: a large search with a short explanation. */
export function StartSearch({ icon, title, children, search }: { icon: IconName; title: ReactNode; children: ReactNode; search: ReactNode }) {
  return (
    <Panel className="start">
      <Empty icon={icon} title={title}>{children}</Empty>
      <div className="start-search">{search}</div>
    </Panel>
  );
}

/** Where the numbers come from, with ages. */
export function DataNote({ sources, children, market = true }: { sources: readonly SourceId[]; children?: ReactNode; market?: boolean }) {
  const a = useStore(adjustedStore);
  const i = useStore(indicesStore);
  const r = useStore(industryRefresh);
  const now = useStore(clock);
  const ind = useStore(industryStore);
  return (
    <Sources ids={sources}>
      {market && <>Ціни ринку: {currentHub().name}, ордери ESI; вік видно біля цін. </>}
      Ціни CCP для вартості роботи: {a ? <Age at={a.fetchedAt} now={now} stale={a.stale} /> : 'немає'}. Індекси вартості систем: {i ? <Age at={i.fetchedAt} now={now} stale={i.stale} /> : 'немає'}.
      {r.error && <> <Badge tone="warn">Помилка: {r.error}</Badge></>}
      {ind && <> Статичні дані SDE зібрано {ind.builtAt ? fmtDateTime(Date.parse(ind.builtAt)) : '—'}.</>} {children}
    </Sources>
  );
}

function Age({ at, now, stale }: { at: number; now: number; stale: string | undefined }) {
  return <Badge tone={stale ? 'warn' : now - at > 6 * 3_600_000 ? 'info' : 'ok'} title={stale ?? fmtDateTime(at)}>{stale ? 'збережені, ' : ''}{fmtAge(now - at)}</Badge>;
}

/** System for the cost index: the trade hubs, or any system found by name. */
export function SystemPicker({ ind, value, onChange }: { ind: Industry; value: number; onChange: (id: number) => void }) {
  const [q, setQ] = useState('');
  const hubs = sde().hubs.map((h) => [h.systemId, h.short] as const);
  const found = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (t.length < 2) return [];
    return [...ind.systems.values()].filter((s) => s.name.toLowerCase().startsWith(t)).slice(0, 8);
  }, [q, ind]);
  const current = ind.systems.get(value);
  return (
    <div className="field">
      <label>Система для індексу</label>
      <div className="chips">
        {hubs.map(([id, name]) => <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)}>{name}</button>)}
      </div>
      <input type="search" placeholder={current ? `${current.name} (${current.security.toFixed(2)})` : 'Назва системи'} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Знайти систему" />
      {found.length > 0 && (
        <div className="chips">
          {found.map((s) => <button key={s.id} type="button" onClick={() => { onChange(s.id); setQ(''); }}>{s.name} {s.security.toFixed(1)}</button>)}
        </div>
      )}
    </div>
  );
}

/** Structure, rigs, taxes and the cost index of one facility. */
export function FacilityFields({ ind, value, onChange, activity, kind }: { ind: Industry; value: FacilityPrefs; onChange: (f: FacilityPrefs) => void; activity: CostActivity; kind: 'manufacturing' | 'reaction' }) {
  const indices = useStore(indicesStore);
  const esiIndex = indices?.value.get(value.systemId)?.[activity];
  const set = (patch: Partial<FacilityPrefs>) => onChange({ ...value, ...patch });
  const expert = useExpert('industry');
  const line = <>Споруда: {ind.systems.get(value.systemId)?.name ?? '—'}, індекс {value.manualIndex !== null ? `${fmtPct(value.manualIndex, 2)} (ваш)` : esiIndex !== undefined ? fmtPct(esiIndex * 100, 2) : 'невідомий'},
        податок {fmtPct(value.facilityTax, 2)}, SCC {fmtPct(value.scc, 2)}</>;
  if (!expert) return <ExpertOnly page="industry" what="Зміна споруди, ригів і податків" summary={line} changed={value.manualIndex !== null}>{null}</ExpertOnly>;
  return (
    <details className="facility">
      <summary>
        {line}
      </summary>
      <div className="fields">
        <SystemPicker ind={ind} value={value.systemId} onChange={(systemId) => set({ systemId })} />
        <NumberInput label="Свій індекс вартості, % (порожнє: з ESI)" value={value.manualIndex ?? 0} max={100} onChange={(v) => set({ manualIndex: v > 0 ? v : null })} />
        <NumberInput label="Податок споруди, %" value={value.facilityTax} max={50} onChange={(facilityTax) => set({ facilityTax })} />
        <NumberInput label="Надбавка SCC, %" value={value.scc} max={20} onChange={(scc) => set({ scc })} />
        <NumberInput label="Податок Alpha, %" value={value.alphaTax} max={5} onChange={(alphaTax) => set({ alphaTax })} />
        <NumberInput label="Споруда: матеріали, −%" value={value.structureMe} max={10} onChange={(structureMe) => set({ structureMe })} />
        <NumberInput label="Споруда: час, −%" value={value.structureTe} max={50} onChange={(structureTe) => set({ structureTe })} />
        <NumberInput label="Споруда: вартість роботи, −%" value={value.structureCost} max={50} onChange={(structureCost) => set({ structureCost })} />
        <NumberInput label="Риги: матеріали, −%" value={value.rigMe} max={10} onChange={(rigMe) => set({ rigMe })} />
        <NumberInput label="Риги: час, −%" value={value.rigTe} max={50} onChange={(rigTe) => set({ rigTe })} />
      </div>
      <p className="dim">
        Станція NPC: без бонусів, податок 0,25%. Бонуси структур Upwell і ригів введіть з вікна споруди в грі, риги вже з множником безпеки системи.
        {kind === 'reaction' ? ' Реакції йдуть лише на рафінеріях із реактором у системах 0.4 і нижче.' : ''} Податок Alpha 0,25% за вікі; для Omega поставте 0.
      </p>
    </details>
  );
}

/** Skill levels used by a calculation, with the active character as a source. */
export function SkillFields({ ind, ids }: { ind: Industry; ids: readonly number[] }) {
  const prefs = useStore(industryPrefs);
  useStore(characterStore);
  const now = useStore(clock);
  const found = characterSkills();
  const take = () => {
    if (!found) return;
    const skills = { ...prefs.skills };
    for (const id of ids) skills[String(id)] = found.levels.get(id) ?? 0;
    setIndustry({ skills });
    toast(`Навички ${found.who} підставлено`);
  };
  return (
    <div className="fields">
      {found ? (
        <p className="dim"><button type="button" className="btn small" onClick={take}>Взяти навички {found.who}</button> ESI, {fmtAge(now - found.at)}. Діючий рівень, для Alpha може бути нижчим за вивчений.</p>
      ) : <p className="dim">Навички вводяться вручну, порожні беруться на межі Alpha. Підключіть персонажа на сторінці <a href="#/pilot">Пілот</a>, щоб узяти їх з гри.</p>}
      {ids.map((id) => (
        <NumberInput key={id} label={`${typeName(id)}${ind.alpha.has(id) ? `, Alpha до ${ind.alpha.get(id)}` : ''}`} whole min={0} max={5}
          value={skillLevel(ind, prefs, id)} onChange={(v) => setIndustry({ skills: { ...industryPrefs.get().skills, [String(id)]: v } })} />
      ))}
    </div>
  );
}

/** Search among products that something can make. */
export function ProductSearch({ ids, onPick, placeholder }: { ids: readonly number[]; onPick: (typeId: number) => void; placeholder: string }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => ids.map((id) => [id, typeName(id)] as const), [ids]);
  const found = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (t.length < 2) return [];
    const ru = sde().search(t, 30).map((x) => x.id);
    const byName = list.filter(([, n]) => n.toLowerCase().includes(t));
    const set = new Set(ids);
    const extra = ru.filter((id) => set.has(id) && !byName.some(([x]) => x === id)).map((id) => [id, typeName(id)] as const);
    return [...byName.sort((a, b) => Number(!a[1].toLowerCase().startsWith(t)) - Number(!b[1].toLowerCase().startsWith(t)) || a[1].length - b[1].length), ...extra].slice(0, 12);
  }, [q, list, ids]);
  return (
    <div className="search">
      <input type="search" aria-label={placeholder} placeholder={placeholder} value={q} autoComplete="off" onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && found[0]) { onPick(found[0][0]); setQ(''); } }} />
      {found.length > 0 && (
        <ul role="listbox">
          {found.map(([id, name]) => <li key={id} role="option" aria-selected={false} onMouseDown={(e) => { e.preventDefault(); onPick(id); setQ(''); }}><ItemIcon id={id} /> {name}</li>)}
        </ul>
      )}
    </div>
  );
}

export const Name = ({ id }: { id: number }) => <span className="item-name"><ItemIcon id={id} /> {typeName(id)}</span>;

export const durationText = (seconds: number) => {
  const s = Math.round(seconds);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return [d && `${d} д`, h && `${h} год`, (m || (!d && !h)) && `${m} хв`].filter(Boolean).join(' ');
};

export { Select };
