import { BURSTS, burstEffect, type Boost } from '../core/mining';
import { fmtQty } from '../core/format';
import { DEFAULT_BOOST, miningStore, type BoostPrefs } from '../state/app';
import { useStore } from '../state/store';
import { NumberInput, Select } from './components';

/** The fleet boost chosen on the mining pages, or null when nobody boosts. */
export function useBoost(): Boost | null {
  const b = useStore(miningStore).boost ?? DEFAULT_BOOST;
  return b.on ? burstEffect(b) : null;
}

const pct = (n: number) => `${fmtQty(Math.round(n * 100) / 100)}%`;

/** Mining Foreman Burst of a fleet mate: who boosts, with what skills and charges. */
export function BoostFields({ gas = false }: { gas?: boolean }) {
  const b = useStore(miningStore).boost ?? DEFAULT_BOOST;
  const set = (patch: Partial<BoostPrefs>) => miningStore.set((x) => ({ ...x, boost: { ...(x.boost ?? DEFAULT_BOOST), ...patch } }));
  const ship = BURSTS.ships.find((s) => s.id === b.shipId);
  const e = b.on ? burstEffect(b) : null;
  return (
    <details className="fold" open={b.on}>
      <summary><b>Бустер флоту</b> <span className="dim">{e ? `цикл −${pct(e.cycle)}${!gas && e.crit > 0 ? `, шанс крит. ×${fmtQty(Math.round((1 + e.crit / 100) * 100) / 100)}` : ''}` : 'немає'}</span></summary>
      <label className="check"><input type="checkbox" checked={b.on} onChange={(ev) => set({ on: ev.target.checked })} /> У флоті є корабель з Mining Foreman Burst</label>
      {b.on && (
        <>
          <div className="fields">
            <Select label="Корабель бустера" value={b.shipId} hint="Porpoise, Orca й Rorqual підсилюють бурст. Будь-який інший корабель (командний есмінець тощо) дає лише базовий бонус." options={[...BURSTS.ships.map((s) => [s.id, s.name] as const), [0, 'Інший корабель'] as const]} onChange={(shipId) => set({ shipId, core: 0 })} />
            {ship && <NumberInput label={ship.skill} whole min={0} max={5} value={b.shipLevel} hint={`Навичка бустера: +${ship.perLevel}% сили бурсту за рівень.`} onChange={(n) => set({ shipLevel: n })} />}
            <NumberInput label={BURSTS.directorSkill} whole min={0} max={5} value={b.directorLevel} hint={`Навичка бустера: +${BURSTS.director}% сили бурсту за рівень.`} onChange={(n) => set({ directorLevel: n })} />
            <Select label="Модуль бурсту" value={b.t2 ? 2 : 1} hint="Mining Foreman Burst II сильніший у 1,25 раза." options={[[1, 'Mining Foreman Burst I'], [2, 'Mining Foreman Burst II']] as const} onChange={(v) => set({ t2: v === 2 })} />
            {ship && <Select label="Промислове ядро" value={b.core} hint="Industrial Core бустера в режимі облоги підсилює бурст. Діє лише на своєму кораблі." options={[[0, 'Вимкнене'], [1, `Tech I, +${ship.core[0]}%`], [2, `Tech II, +${ship.core[1]}%`]] as const} onChange={(core) => set({ core })} />}
          </div>
          <div className="chips" role="group" aria-label="Заряди й імплант бустера">
            <button type="button" aria-pressed={b.optimization} onClick={() => set({ optimization: !b.optimization })}>Mining Laser Optimization: коротший цикл</button>
            {!gas && <button type="button" aria-pressed={b.efficiency} onClick={() => set({ efficiency: !b.efficiency })}>Mining Laser Efficiency: частіші критичні цикли</button>}
            <button type="button" aria-pressed={b.mindlink} onClick={() => set({ mindlink: !b.mindlink })}>Mining Foreman Mindlink +{BURSTS.mindlink}%</button>
          </div>
          <label className="check"><input type="checkbox" checked={b.manualCycle !== null} onChange={(ev) => set({ manualCycle: ev.target.checked ? Math.round((e?.cycle ?? 0) * 100) / 100 : null })} /> Знаю точний бонус до циклу з гри</label>
          {b.manualCycle !== null && <div className="fields"><NumberInput label="Бонус до циклу, %" min={0} max={90} value={b.manualCycle} hint="Число з вікна бафів у грі. Замінює розрахунок вище." onChange={(n) => set({ manualCycle: n })} /></div>}
          {e && <p className="dim">Сила бурсту ×{fmtQty(Math.round(e.strength * 1000) / 1000)}: цикл коротший на {pct(e.cycle)}{e.manual ? ' (ваше число)' : ''}{!gas && e.crit > 0 ? `, шанс критичного циклу вищий на ${pct(e.crit)}` : ''}. Бурст діє лише поруч із бустером; кілька бустерів не додаються, працює найсильніший.</p>}
        </>
      )}
    </details>
  );
}
