// Builds public/capsuleer.json from CCP's static data export: every published skill with its rank,
// attributes, prerequisites and Alpha limit, and the fitting data of ships, modules, charges, drones
// and subsystems (slots, hardpoints, CPU, powergrid, calibration, required skills, fit restrictions).
// The Alpha limits come from the SDE table of clone states (cloneGrades), never from a character.
// Run: npm run capsuleer   (SDE_DIR=<folder with .jsonl files> reads a local copy instead)
import { readFile, writeFile } from 'node:fs/promises';

const BASE = 'https://sde.evetech.net/tranquility/latest/';
async function table(name) {
  const text = process.env.SDE_DIR
    ? await readFile(`${process.env.SDE_DIR}/${name}.jsonl`, 'utf8')
    : await (async () => {
        const r = await fetch(`${BASE}${name}.jsonl`);
        if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
        return r.text();
      })();
  return text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
const [types, groups, categories, typeDogma, attributes, effects, clones] = await Promise.all(
  ['types', 'groups', 'categories', 'typeDogma', 'dogmaAttributes', 'dogmaEffects', 'cloneGrades'].map(table),
);

const attrId = new Map(attributes.map((a) => [a.name, a.attributeID]));
const effectId = new Map(effects.map((e) => [e.name, e.effectID]));
const A = (name) => {
  const id = attrId.get(name);
  if (id === undefined) throw new Error(`Missing dogma attribute ${name}`);
  return id;
};
const E = (name) => {
  const id = effectId.get(name);
  if (id === undefined) throw new Error(`Missing dogma effect ${name}`);
  return id;
};
const dogma = new Map(typeDogma.map((d) => [d.typeID, {
  a: new Map((d.dogmaAttributes ?? []).map((x) => [x.attributeID, x.value])),
  e: new Set((d.dogmaEffects ?? []).map((x) => x.effectID)),
}]));
const groupOf = new Map(groups.map((g) => [g.groupID, g]));
const categoryOf = (t) => groupOf.get(t.groupID)?.categoryID ?? -1;
const live = types.filter((t) => t.published === true);

// Required skills: requiredSkill1..6 with their levels.
const REQ = [1, 2, 3, 4, 5, 6].map((n) => [A(`requiredSkill${n}`), A(`requiredSkill${n}Level`)]);
const reqs = (id) => {
  const d = dogma.get(id);
  if (!d) return [];
  return REQ.flatMap(([s, l]) => (d.a.has(s) && d.a.get(s) > 0 ? [[d.a.get(s), d.a.get(l) ?? 1]] : []));
};
const num = (id, name) => dogma.get(id)?.a.get(A(name)) ?? 0;

// Alpha limits. All four empire clone grades carry the same list today; the build fails if that changes,
// because the advisor would then need the character's race.
const gradeMaps = clones.map((c) => new Map(c.skills.map((s) => [s.typeID, s.level])));
for (const g of gradeMaps.slice(1)) {
  if (g.size !== gradeMaps[0].size || [...g].some(([k, v]) => gradeMaps[0].get(k) !== v)) throw new Error('Alpha clone grades differ by race');
}
const alpha = gradeMaps[0];

// Skills.
const ATTR_NAMES = { [A('charisma')]: 'charisma', [A('intelligence')]: 'intelligence', [A('memory')]: 'memory', [A('perception')]: 'perception', [A('willpower')]: 'willpower' };
const skills = live.filter((t) => categoryOf(t) === 16).map((t) => {
  const d = dogma.get(t.typeID);
  const rank = d?.a.get(A('skillTimeConstant'));
  if (!rank) throw new Error(`Skill ${t.typeID} has no rank`);
  return [
    t.typeID, t.name.en, t.name.ru && t.name.ru !== t.name.en ? t.name.ru : null, groupOf.get(t.groupID).name.en, rank,
    ATTR_NAMES[d.a.get(A('primaryAttribute'))] ?? null, ATTR_NAMES[d.a.get(A('secondaryAttribute'))] ?? null,
    alpha.get(t.typeID) ?? 0, reqs(t.typeID),
  ];
}).sort((a, b) => a[0] - b[0]);
const skillIds = new Set(skills.map((s) => s[0]));
for (const id of alpha.keys()) if (!skillIds.has(id)) throw new Error(`Alpha list names unknown skill ${id}`);

// Fittable things.
const SLOT = [[E('hiPower'), 'hi'], [E('medPower'), 'med'], [E('loPower'), 'lo'], [E('rigSlot'), 'rig'], [E('subSystem'), 'sub']];
const CAN_GROUP = [...attrId].filter(([n]) => /^canFitShipGroup\d+$/.test(n)).map(([, id]) => id);
const CAN_TYPE = [...attrId].filter(([n]) => /^canFitShipType\d+$/.test(n)).map(([, id]) => id);
const ships = [];
const items = [];
for (const t of live) {
  const cat = categoryOf(t);
  const id = t.typeID;
  const d = dogma.get(id);
  if (cat === 6) {
    ships.push([id, t.groupID, num(id, 'hiSlots'), num(id, 'medSlots'), num(id, 'lowSlots'), num(id, 'rigSlots'), num(id, 'turretSlotsLeft'),
      num(id, 'launcherSlotsLeft'), num(id, 'cpuOutput'), num(id, 'powerOutput'), num(id, 'upgradeCapacity'), num(id, 'rigSize'),
      num(id, 'droneCapacity'), num(id, 'droneBandwidth'), num(id, 'maxSubSystems'), reqs(id)]);
  } else if (cat === 7 || cat === 8 || cat === 18 || cat === 32 || cat === 87) {
    const slot = SLOT.find(([e]) => d?.e.has(e))?.[1] ?? null;
    const hard = d?.e.has(E('turretFitted')) ? 't' : d?.e.has(E('launcherFitted')) ? 'l' : null;
    const canGroup = CAN_GROUP.map((a) => d?.a.get(a)).filter((v) => v > 0);
    const canType = CAN_TYPE.map((a) => d?.a.get(a)).filter((v) => v > 0);
    const fitsTo = num(id, 'fitsToShipType');
    if (fitsTo) canType.push(fitsTo);
    items.push([id, cat, t.groupID, slot, hard, num(id, 'cpu'), num(id, 'power'), num(id, 'upgradeCost'), num(id, 'rigSize'), t.metaGroupID ?? 0,
      t.metaLevel ?? num(id, 'metaLevelOld'), num(id, 'maxGroupFitted'), canGroup, canType, num(id, 'droneBandwidthUsed'), reqs(id)]);
  }
}
ships.sort((a, b) => a[0] - b[0]);
items.sort((a, b) => a[0] - b[0]);

// Fitting modifiers: effects of skills, implants, fittable items and hulls that change CPU, powergrid or
// calibration of the ship or of modules. Each row: [target, filter, filterId, attribute, operation, value, perLevel].
// target 'ship' changes the ship's own output; 'module' changes fitted modules that require skill filterId
// ('skill') or belong to group filterId ('group'). Skills scale with their level; hull bonuses that scale with a
// ship skill are listed in hullPerLevel instead, because the SDE does not say which skill multiplies them.
const FIT_ATTR = new Map([[A('cpu'), 'cpu'], [A('power'), 'power'], [A('cpuOutput'), 'cpuOutput'], [A('powerOutput'), 'powerOutput'], [A('upgradeCapacity'), 'calibration'], [A('upgradeCost'), 'calibration']]);
const effectById = new Map(effects.map((e) => [e.effectID, e]));
const attrName = new Map(attributes.map((a) => [a.attributeID, a.name]));
const fitMods = [];
const hullPerLevel = [];
for (const t of live) {
  const cat = categoryOf(t);
  if (![6, 7, 16, 20, 32].includes(cat)) continue;
  const d = dogma.get(t.typeID);
  if (!d) continue;
  const rows = [];
  for (const eid of d.e) {
    for (const m of effectById.get(eid)?.modifierInfo ?? []) {
      const attr = FIT_ATTR.get(m.modifiedAttributeID);
      if (!attr || m.domain !== 'shipID') continue;
      const value = d.a.get(m.modifyingAttributeID);
      if (value === undefined || value === 0) continue;
      let target; let filter = 'none'; let fid = 0;
      if (m.func === 'ItemModifier') target = 'ship';
      else if (m.func === 'LocationRequiredSkillModifier') { target = 'module'; filter = 'skill'; fid = m.skillTypeID; }
      else if (m.func === 'LocationGroupModifier') { target = 'module'; filter = 'group'; fid = m.groupID; }
      else continue;
      if (target === 'ship' && !['cpuOutput', 'powerOutput', 'calibration'].includes(attr)) continue;
      if (target === 'module' && !['cpu', 'power', 'calibration'].includes(attr)) continue;
      const perLevel = cat === 16;
      if (cat === 6 && !/role|Role/.test(attrName.get(m.modifyingAttributeID) ?? '')) {
        hullPerLevel.push(t.typeID);
        continue;
      }
      rows.push([target, filter, fid, attr, m.operation, value, perLevel ? 1 : 0]);
    }
  }
  if (rows.length) fitMods.push([t.typeID, rows]);
}

// Inventory group of every published type, for snapshot categories. Group names come with their category.
const typeGroups = live.map((t) => [t.typeID, t.groupID]).sort((a, b) => a[0] - b[0]).flat();
const usedGroups = new Set(live.map((t) => t.groupID));
const groupRows = [...usedGroups].map((g) => [g, groupOf.get(g).name.en, groupOf.get(g).categoryID]).sort((a, b) => a[0] - b[0]);
const catRows = categories.filter((c) => c.published).map((c) => [c.categoryID, c.name.en]);
// Names of fittable types and skills sde.json may lack (it only carries marketable items).
const sde = JSON.parse(await readFile(new URL('../public/sde.json', import.meta.url), 'utf8'));
const known = new Set(sde.types.map((t) => t[0]));
const byId = new Map(types.map((t) => [t.typeID, t]));
const names = [...new Set([...ships.map((s) => s[0]), ...items.map((s) => s[0])])].filter((id) => !known.has(id)).map((id) => [id, byId.get(id).name.en]);

const source = process.env.SDE_DIR ? `local SDE copy (${process.env.SDE_DIR.split('/').pop()})` : BASE;
const out = {
  builtAt: new Date().toISOString(), source, sdeBuild: sde.source,
  alphaSource: 'SDE cloneGrades (Alpha Caldari, Minmatar, Amarr, Gallente; identical lists)',
  skills, ships, items, fitMods, hullPerLevel: [...new Set(hullPerLevel)], names, groups: groupRows, categories: catRows, typeGroups,
};
await writeFile(new URL('../public/capsuleer.json', import.meta.url), JSON.stringify(out));
console.log(`fit modifiers ${fitMods.length}, hulls with per-level fitting bonuses ${new Set(hullPerLevel).size}`);
console.log(`skills ${skills.length} (alpha ${alpha.size}), ships ${ships.length}, items ${items.length}, extra names ${names.length}, groups ${groupRows.length}`);
