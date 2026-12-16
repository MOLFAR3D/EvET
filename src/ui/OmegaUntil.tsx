import { fmtDuration } from '../core/format';
import { clock } from '../state/app';
import { cloneSettings } from '../state/pilot';
import { useStore } from '../state/store';
import { cx } from './components';

const dayInput = (ms: number | null) => (ms === null ? '' : new Date(ms).toISOString().slice(0, 10));

/** End of Omega typed by the player, shared by the clone advisor and the Omega goal. ESI does not report it. */
export function OmegaUntilField({ id }: { id: string }) {
  const { omegaUntil } = useStore(cloneSettings);
  const now = useStore(clock);
  return (
    <>
      <div className="field">
        <label htmlFor={id}>Кінець Omega (вводите самі)</label>
        <input id={id} type="date" value={dayInput(omegaUntil)} onChange={(e) => {
          const t = e.target.value ? Date.parse(`${e.target.value}T11:00:00Z`) : NaN;
          cloneSettings.set((s) => ({ ...s, omegaUntil: Number.isFinite(t) ? t : null }));
        }} />
        <small className="dim">ESI цієї дати не дає. Її видно в грі та на сторінці облікового запису. Час береться 11:00 UTC, коли в грі техобслуговування.</small>
      </div>
      {omegaUntil !== null && <p className={cx(omegaUntil <= now && 'warn')}>{omegaUntil <= now ? 'Дата вже минула: клон, найімовірніше, став Alpha.' : `До переходу на Alpha: ${fmtDuration(omegaUntil - now)}`}</p>}
    </>
  );
}
