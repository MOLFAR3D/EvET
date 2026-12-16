import { fmtAge } from '../core/format';
import { ALPHA_LIMITS, MINING_IMPLANTS, MINING_RIGS, type FitKind, type MiningShip } from '../core/mining';
import { clock, miningStore, sde, type MiningPrefs } from '../state/app';
import { activeImplants, activeSkillLevels, autoSyncStore, characterStore } from '../state/capsuleer';
import { useStore } from '../state/store';
import { ExpertOnly, NumberInput, Select } from './components';

const set = (patch: Partial<MiningPrefs>) => miningStore.set((x) => ({ ...x, ...patch }));

export interface PilotValues {
  level: (name: string) => number;
  skills: Record<string, number>;
  implants: number[];
  /** Where skills and implants came from: the character with the time of the data, or null for manual values. */
  skillsFrom: { who: string; at: number } | null;
  implantsFrom: { who: string; at: number } | null;
}

/**
 * Skills and implants for the calculators. With «from character» on and data synchronized, the levels and
 * implants of the active character are used and follow each automatic sync; otherwise the values typed here.
 */
export function usePilot(names: readonly string[]): PilotValues {
  useStore(miningStore);
  useStore(characterStore);
  return pilotValues(names);
}

/** The same values outside React, for exports: read from the stores at the moment of the call. */
export function pilotValues(names: readonly string[]): PilotValues {
  const p = miningStore.get();
  const found = p.fromCharacter ? activeSkillLevels(names, (id) => sde().name(id)) : null;
  const im = p.fromCharacter ? activeImplants() : null;
  const level = (n: string) => (found ? (found.levels[n] ?? 0) : (p.skills[n] ?? ALPHA_LIMITS[n] ?? 0));
  return {
    level,
    skills: Object.fromEntries(names.map((n) => [n, level(n)])),
    implants: im ? im.ids.filter((id) => MINING_IMPLANTS.some((x) => x.id === id)) : p.implants,
    skillsFrom: found ? { who: found.who, at: found.at } : null,
    implantsFrom: im ? { who: im.who, at: im.at } : null,
  };
}

/** Implant slots that matter for one kind of work. */
const slotsFor = (kind: FitKind) => [...new Set(MINING_IMPLANTS.filter((x) => x.kind === kind).map((x) => x.slot))].sort((a, b) => a - b);

/** Skill levels, implants and rigs of the fit, with the switch between the character and manual values. */
export function PilotFields({ names, kind, ship, pilot, page }: { names: readonly string[]; kind: FitKind; ship: MiningShip; pilot: PilotValues; page: string }) {
  const p = useStore(miningStore);
  const now = useStore(clock);
  const auto = useStore(autoSyncStore);
  const chars = useStore(characterStore);
  const linked = Object.keys(chars).length > 0;
  const pickImplant = (slot: number, id: number) => set({ implants: [...p.implants.filter((x) => MINING_IMPLANTS.find((i) => i.id === x)?.slot !== slot), ...(id ? [id] : [])] });
  const rigs = MINING_RIGS.filter((r) => r.kind === kind && r.size === ship.rigSize);
  const toggleRig = (id: number) => set({ rigs: p.rigs.includes(id) ? p.rigs.filter((x) => x !== id) : [...p.rigs, id] });
  return (
    <>
      <div className="pilot-source">
        <label className="check">
          <input type="checkbox" checked={p.fromCharacter} onChange={(e) => set({ fromCharacter: e.target.checked })} /> Навички й імпланти з персонажа
        </label>
        {p.fromCharacter && pilot.skillsFrom ? (
          <span className="dim">
            {pilot.skillsFrom.who}, дані ESI {fmtAge(now - pilot.skillsFrom.at)}{auto ? ', оновлюється автоматично' : ''}. Береться рівень, що діє зараз: для Alpha він може бути нижчим за вивчений.
            {!pilot.implantsFrom && ' Імпланти не надано: виберіть їх нижче.'}
          </span>
        ) : p.fromCharacter ? (
          <span className="dim">{linked ? 'Навички персонажа ще не синхронізовано або не надано дозвіл «Навички».' : 'Персонажа не підключено.'} Підключіть його на сторінці <a href="#/pilot">Пілот</a>, а поки значення вводяться вручну.</span>
        ) : <span className="dim">Значення вводяться вручну.</span>}
      </div>
      <ExpertOnly page={page} what="Рівні навичок, імпланти й ріги" changed={!pilot.skillsFrom && (names.some((n) => p.skills[n] !== undefined && p.skills[n] !== (ALPHA_LIMITS[n] ?? 0)) || p.implants.length > 0 || p.rigs.length > 0)}
        summary={`${pilot.skillsFrom ? 'Навички з персонажа' : 'Навички вручну'}, імплантів ${pilot.implants.filter((id) => MINING_IMPLANTS.find((x) => x.id === id)?.kind === kind).length}, ригів ${p.rigs.filter((id) => MINING_RIGS.some((r) => r.id === id && r.kind === kind && r.size === ship.rigSize)).length}`}>
      <div className="fields">
        {names.map((n) => (
          <NumberInput key={n} label={`${n}${ALPHA_LIMITS[n] !== undefined ? `, Alpha до ${ALPHA_LIMITS[n]}` : ''}`} whole min={0} max={5} value={pilot.level(n)} disabled={!!pilot.skillsFrom} onChange={(v) => set({ skills: { ...p.skills, [n]: v } })} />
        ))}
      </div>
      <div className="fields">
        {slotsFor(kind).map((slot) => {
          const options = MINING_IMPLANTS.filter((x) => x.slot === slot && x.kind === kind);
          const current = pilot.implants.find((id) => MINING_IMPLANTS.find((x) => x.id === id)?.slot === slot) ?? 0;
          const other = MINING_IMPLANTS.find((x) => x.id === current && x.kind !== kind);
          if (pilot.implantsFrom) {
            const name = MINING_IMPLANTS.find((x) => x.id === current)?.name;
            return <p key={slot} className="field-static"><span>Імплант, слот {slot}</span><b>{name ?? 'немає придатного'}</b>{other && <span className="dim"> не діє на цю роботу</span>}</p>;
          }
          return (
            <Select key={slot} label={`Імплант, слот ${slot}`} value={other ? 0 : current} options={[[0, other ? `немає (зайнято: ${other.name})` : 'немає'] as const, ...options.map((x) => [x.id, `${x.name} ${kind === 'ore' ? '+' : '−'}${x.bonus}%`] as const)]} onChange={(id) => pickImplant(slot, id)} />
          );
        })}
      </div>
      {ship.rigSlots > 0 && (
        rigs.length ? (
          <div className="chips" role="group" aria-label="Ріги">
            {rigs.map((r) => <button key={r.id} type="button" aria-pressed={p.rigs.includes(r.id)} onClick={() => toggleRig(r.id)}>{r.name} −{r.bonus}% циклу, {r.calibration} калібрування</button>)}
            <span className="dim">Слотів {ship.rigSlots}, калібрування {ship.calibration}.</span>
          </div>
        ) : <p className="dim">Для {ship.name} у SDE немає ригів, що змінюють {kind === 'ore' ? 'видобуток руди' : kind === 'ice' ? 'цикл льоду' : 'збір газу'}.</p>
      )}
      </ExpertOnly>
    </>
  );
}
