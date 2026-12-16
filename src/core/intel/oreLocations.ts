import type { Space } from './common';

/**
 * Where belts and ore anomalies hold each ore, by EVE University Wiki "Asteroids and ore" read on ORE_CHECKED.
 * The wording is ours. The wiki marks the page as needing an update after Catalyst, so this is a guide, not a promise.
 * Only what the page says is here; an ore the page does not place has no entry.
 */
export const ORE_CHECKED = '2026-12-16';

export interface OreWhere {
  space: Space[];
  where: string[];
}

const NULL_TABLE = 'Пояси нульових регіонів за класом безпеки (Dotlan, фільтр Security Class)';

export const ORE_WHERE: Record<string, OreWhere> = {
  Veldspar: { space: ['high', 'null'], where: ['Пояси highsec 1.0–0.5 у всіх чотирьох частинах всесвіту', 'Аномалії Asteroid Belt Remnants / Managed Asteroid Belt у системах для новачків (лише Venture)', 'Nullsec: Veldspar Deposit від Tritanium Prospecting Array'] },
  Scordite: { space: ['high'], where: ['Пояси highsec 1.0–0.5 у всіх чотирьох частинах всесвіту'] },
  Pyroxeres: { space: ['high', 'low', 'null', 'wh'], where: ['Highsec 0.9–0.5: Amarr і Caldari', 'Lowsec 0.4–0.1: Amarr і Caldari', `${NULL_TABLE}: H і J від 0.0, G від −0.4, F від −0.7`, 'Аномалії у червоточинах'] },
  Plagioclase: { space: ['high'], where: ['Highsec 0.9–0.5: Gallente і Minmatar; у Caldari лише 0.7 і нижче'] },
  Kernite: { space: ['high', 'low', 'null', 'wh'], where: ['Lowsec 0.4–0.1: Amarr, Caldari, Minmatar', 'Highsec 0.8–0.5: рідкісна аномалія Kernite and Omber Deposit', `${NULL_TABLE}: G від 0.0, H від −0.5, I від −0.9`, 'Аномалії у червоточинах'] },
  Omber: { space: ['high', 'low', 'wh'], where: ['Lowsec 0.4–0.1: Gallente і Minmatar', 'Highsec 0.8–0.5: рідкісні аномалії Omber Deposit і Kernite and Omber Deposit', 'Аномалії у червоточинах'] },
  Jaspet: { space: ['low'], where: ['Lowsec 0.4–0.1: Amarr і Gallente', 'Lowsec: аномалії Average Jaspet Deposit і Hedbergite, Hemorphite and Jaspet Deposit'] },
  Hemorphite: { space: ['low'], where: ['Lowsec 0.2–0.1: Amarr і Gallente', 'Lowsec: аномалія Hedbergite, Hemorphite and Jaspet Deposit'] },
  Hedbergite: { space: ['low'], where: ['Lowsec 0.2–0.1: Caldari і Minmatar', 'Lowsec: аномалія Hedbergite, Hemorphite and Jaspet Deposit'] },
  Gneiss: { space: ['low', 'wh'], where: ['Lowsec: аномалії Gneiss Deposit та змішані з Dark Ochre і Crokite (є приховані, їх треба сканувати)', 'Аномалії у червоточинах'] },
  'Dark Ochre': { space: ['low'], where: ['Lowsec: аномалії Dark Ochre and Gneiss, Crokite and Dark Ochre, Crokite, Dark Ochre and Gneiss'] },
  Crokite: { space: ['low'], where: ['Lowsec: аномалії Crokite and Dark Ochre, Crokite, Dark Ochre and Gneiss'] },
  Spodumain: { space: ['pochven'], where: ['Pochven', 'З поясів nullsec прибрана у грудні 2019; інших місць сторінка не називає'] },
  Bistot: { space: ['null', 'wh'], where: [`${NULL_TABLE}: F і J від −0.5, G від −0.6, H від −0.9; регіони класу K (Drone Lands)`, 'Nullsec: аномалії Arkonor and Bistot і Bistot Deposit', 'Аномалії у червоточинах'] },
  Arkonor: { space: ['null', 'wh'], where: [`${NULL_TABLE}: F від −0.6, I від −0.7, J від −0.9; регіони класу K (Drone Lands)`, 'Nullsec: аномалії Arkonor and Bistot Deposit', 'Аномалії у червоточинах'] },
  Mercoxit: { space: ['null', 'pochven'], where: [`${NULL_TABLE}: усі класи F–J від −0.8; регіони класу K (Drone Lands)`, 'Nullsec: Mercoxit Deposit поруч із Prospecting Array', 'Pochven: лише домашні системи', 'Потрібні модулі Deep Core і навичка Deep Core Mining'] },
  Talassonite: { space: ['pochven'], where: ['Лише Pochven'] },
  Rakovene: { space: ['pochven'], where: ['Лише Pochven'] },
  Bezdnacine: { space: ['pochven'], where: ['Лише Pochven'] },
  Mordunium: { space: ['high', 'low', 'null', 'wh'], where: ['Nullsec і червоточини із зіркою A0, прикордонні системи 0.5 між highsec і lowsec', 'Highsec 0.5 на межі з lowsec: рідкісний Small Mordunium Deposit', 'Lowsec поза Faction Warfare: Mordunium Deposit', 'Nullsec: Pyerite Prospecting Array'] },
  Ytirium: { space: ['high', 'null', 'wh'], where: ['Nullsec і червоточини із зіркою A0, прикордонні системи 0.5 між highsec і lowsec'] },
  Eifyrium: { space: ['high', 'null', 'wh'], where: ['Nullsec і червоточини із зіркою A0, прикордонні системи 0.5 між highsec і lowsec'] },
  Ducinium: { space: ['high', 'null', 'wh'], where: ['Nullsec і червоточини із зіркою A0, прикордонні системи 0.5 між highsec і lowsec'] },
  Kylixium: { space: ['null'], where: ['Суверенний nullsec: Mexallon Prospecting Array'] },
  Griemeer: { space: ['null'], where: ['Суверенний nullsec: Isogen Prospecting Array'] },
  Nocxite: { space: ['null'], where: ['Суверенний nullsec: Nocxium Prospecting Array'] },
  Hezorime: { space: ['null'], where: ['Суверенний nullsec: Zydrine Prospecting Array'] },
  Ueganite: { space: ['null'], where: ['Суверенний nullsec: Megacyte Prospecting Array'] },
};
