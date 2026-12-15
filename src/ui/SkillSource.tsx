import { fmtAge } from '../core/format';
import { clock, miningStore, sde, toast } from '../state/app';
import { activeSkillLevels, characterStore } from '../state/capsuleer';
import { useStore } from '../state/store';

/** Fills calculator skills from the active character. The levels stay editable afterwards. */
export function SkillSource({ names }: { names: readonly string[] }) {
  useStore(characterStore);
  const now = useStore(clock);
  const found = activeSkillLevels(names, (id) => sde().name(id));
  if (!found) return <p className="dim">Навички вводяться вручну. Підключіть персонажа з дозволом «Навички» на сторінці <a href="#/pilot">Пілот</a>, щоб узяти їх з гри.</p>;
  const apply = () => {
    miningStore.set((p) => ({ ...p, skills: { ...p.skills, ...found.levels } }));
    toast(`Навички ${found.who} підставлено${found.missing.length ? `; не вивчено: ${found.missing.join(', ')}` : ''}`);
  };
  return (
    <p className="dim">
      <button type="button" className="btn small" onClick={apply}>Взяти навички {found.who}</button>{' '}
      ESI, отримано {fmtAge(now - found.at)}. Береться рівень, що діє зараз (для Alpha може бути нижчим за вивчений). Бонуси імплантів і флоту не враховуються.
    </p>
  );
}
