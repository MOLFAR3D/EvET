// Whether the ship the pilot sits in suits a site. Only what can be said from the hull: NEXORA does not
// read the fitting here, so it never claims that a ship is ready, only that the hull fits the job.

import type { SiteKind, Unarmed } from './sites';

export type Verdict = 'good' | 'ok' | 'poor' | 'unknown';
export const VERDICT_LABELS: Record<Verdict, string> = { good: 'Підходить', ok: 'Можна, без бонусу', poor: 'Не підходить', unknown: 'Не оцінено' };

/** Hulls with a bonus to analyzers, by exact type name (SDE). */
export const T1_HACKERS: ReadonlySet<string> = new Set(['Magnate', 'Heron', 'Imicus', 'Probe']);
export const ADVANCED_HACKERS: ReadonlySet<string> = new Set(['Buzzard', 'Anathema', 'Cheetah', 'Helios', 'Astero', 'Stratios', 'Metamorphosis']);

export interface ShipVerdict { verdict: Verdict; text: string; alphaNote?: string }

/**
 * @param shipName type name of the active ship
 * @param path market group path of the ship ("Ships / Frigates / ..."), empty when unknown
 */
export function shipVerdict(kind: SiteKind, unarmed: Unarmed, shipName: string, path: string): ShipVerdict {
  if (kind === 'combat') return { verdict: 'unknown', text: 'Бойову придатність фіту NEXORA тут не оцінює. Дивіться NPC і небезпеки вище.' };
  const t1 = T1_HACKERS.has(shipName);
  const adv = ADVANCED_HACKERS.has(shipName);
  const alphaNote = adv ? 'Цей корабель потребує Omega: на Alpha ним не літати.' : undefined;
  if (unarmed === 'no') {
    return { verdict: 'poor', text: `${shipName}: сайт не для корабля дослідника без бойового фіту. Тут NPC або пастки, які вбивають фрегат.`, ...(alphaNote ? { alphaNote } : {}) };
  }
  if (t1 || adv) {
    const base = t1 ? 'бонус до аналізаторів T1 фрегата дослідника' : 'бонус до аналізаторів і маскування';
    const care = unarmed === 'partly' ? ' Але сайт лише для досвідчених: можуть бути NPC чи пастки.' : '';
    return { verdict: unarmed === 'partly' ? 'ok' : 'good', text: `${shipName}: ${base}.${care}`, ...(alphaNote ? { alphaNote } : {}) };
  }
  if (/Frigate/i.test(path)) return { verdict: 'ok', text: `${shipName}: фрегат без бонусу до злому. Контейнери складніші, потрібен аналізатор.` };
  if (!path) return { verdict: 'unknown', text: `${shipName}: тип корабля невідомий довіднику.` };
  return { verdict: 'poor', text: `${shipName}: не корабель дослідника. Для relic і data беруть фрегат з бонусом до аналізаторів.` };
}
