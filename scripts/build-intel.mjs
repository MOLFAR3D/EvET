// Builds src/core/intel/sde.gen.json from CCP's static data export: ores, gases, wormholes,
// mining ships, modules and Alpha skill limits. Nothing here is typed by hand, a missing
// value stops the script. Run: npm run intel
import { mkdir, writeFile } from 'node:fs/promises';

const BASE = 'https://sde.evetech.net/tranquility/latest/';
async function table(name) {
  const r = await fetch(`${BASE}${name}.jsonl`);
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return (await r.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
const [types, groups, typeDogma, attributes, compressible, clones, bonuses, dungeons, effects, typeLists] = await Promise.all(
  ['types', 'groups', 'typeDogma', 'dogmaAttributes', 'compressibleTypes', 'cloneGrades', 'typeBonus', 'dungeons', 'dogmaEffects', 'typeLists'].map(table),
);

const byId = new Map(types.map((t) => [t.typeID, t]));
const published = new Map(types.filter((t) => t.published).map((t) => [t.name.en, t]));
const attrName = new Map(attributes.map((a) => [a.attributeID, a.name]));
const dogma = new Map(typeDogma.map((d) => [d.typeID, Object.fromEntries((d.dogmaAttributes ?? []).map((a) => [attrName.get(a.attributeID), a.value]))]));
const compressed = new Map(compressible.map((c) => [c.typeID, c.compressedTypeID]));
const need = (v, what) => {
  if (v === undefined || v === null) throw new Error(`Missing in the SDE: ${what}`);
  return v;
};
const volume = (id) => need(byId.get(id)?.volume, `volume of ${id}`);

// ---------- ores, ice, gas
const ORE_GROUPS = {
  classic: [450, 451, 452, 453, 454, 455, 456, 457, 458, 459, 460, 461, 462, 467, 469], mercoxit: [468], pochven: [4029, 4030, 4031],
  border: [4513, 4514, 4515, 4516], equinox: [4755, 4756, 4757, 4758, 4759], special: [4568, 4857, 4915, 5083, 5084, 5085, 5086],
  moon4: [1884], moon8: [1920], moon16: [1921], moon32: [1922], moon64: [1923], ice: [465],
};
const GAS_GROUP = 711;
const kindOf = new Map(Object.entries(ORE_GROUPS).flatMap(([k, ids]) => ids.map((id) => [id, k])));
const groupName = new Map(groups.map((g) => [g.groupID, g.name.en]));
const onMarket = types.filter((t) => t.published && t.marketGroupID && !/Compressed/.test(t.name.en));
const resource = (t) => {
  const c = compressed.get(t.typeID);
  return [t.typeID, t.name.en, volume(t.typeID), c && byId.get(c)?.published ? c : null, c && byId.get(c)?.published ? volume(c) : null];
};
// Moon ore variants carry their own words ("Brimful Zeolites"), the family is the last word. Everything else belongs to its group.
const family = (t, kind) => (kind.startsWith('moon') ? t.name.en.split(' ').at(-1) : kind === 'ice' ? t.name.en.replace(/ IV-Grade$/, '') : groupName.get(t.groupID));
const ores = onMarket.filter((t) => kindOf.has(t.groupID))
  .map((t) => [...resource(t), kindOf.get(t.groupID), family(t, kindOf.get(t.groupID))]).sort((a, b) => a[0] - b[0]);
const gasKind = (n) => (n.startsWith('Fullerite') ? 'fullerite' : n.endsWith('Mykoserocin') ? 'mykoserocin' : n.endsWith('Cytoserocin') ? 'cytoserocin' : null);
const gases = onMarket.filter((t) => t.groupID === GAS_GROUP && gasKind(t.name.en)).map((t) => [...resource(t), gasKind(t.name.en)]).sort((a, b) => a[0] - b[0]);

// ---------- wormholes
const wormholes = types.filter((t) => t.groupID === 988 && /^Wormhole [A-Z]\d{3}$/.test(t.name.en)).flatMap((t) => {
  const d = dogma.get(t.typeID) ?? {};
  if (d.wormholeTargetSystemClass === undefined) return [];
  return [[t.name.en.slice(9), d.wormholeTargetSystemClass, d.wormholeMaxStableTime / 60, d.wormholeMaxStableMass, d.wormholeMaxJumpMass, d.wormholeMassRegeneration ?? 0]];
}).sort((a, b) => (a[0] < b[0] ? -1 : 1));

// ---------- ships
const plain = (s) => (s ?? '').replace(/<[^>]+>/g, '');
const bonusOf = new Map(bonuses.map((b) => [b.typeID, b]));
const ships = ['Venture', 'Pioneer', 'Pioneer Consortium Issue', 'Prospect', 'Endurance', 'Procurer', 'Retriever', 'Covetor', 'Skiff', 'Mackinaw', 'Hulk'].map((name) => {
  const t = need(published.get(name), name);
  const d = dogma.get(t.typeID);
  const b = need(bonusOf.get(t.typeID), `bonuses of ${name}`);
  const role = (re) => b.roleBonuses.filter((x) => re.test(plain(x.bonusText?.en))).reduce((s, x) => s + Math.abs(x.bonus), 0);
  const skill = (re) => b.types.flatMap((k) => (k.bonuses ?? k._value).filter((x) => re.test(plain(x.bonusText?.en))).map((x) => [byId.get(k.typeID ?? k._key).name.en, Math.abs(x.bonus)]));
  const required = [1, 2, 3].filter((i) => d[`requiredSkill${i}`]).map((i) => [byId.get(d[`requiredSkill${i}`]).name.en, d[`requiredSkill${i}Level`]]);
  return {
    id: t.typeID, name, hold: need(d.generalMiningHoldCapacity, `hold of ${name}`), turrets: d.turretSlotsLeft ?? 0, highSlots: d.hiSlots ?? 0,
    oreRole: role(/(?:Mining|Strip Miner)(?: and Gas Cloud Scoop)? yield$/), oreSkills: skill(/(?:Mining|Strip Miner) yield$/),
    gasYieldRole: role(/Gas Cloud Scoop yield$/), gasTimeRole: role(/Gas (?:Cloud Scoop|Harvester) duration$/), gasTimeSkills: skill(/Gas (?:Cloud Scoop|Harvester) duration$/),
    // Cycle reductions of strip miners and ice tools: role bonus and per skill level, percent.
    oreTimeRole: role(/Strip Miner duration(?: and activation cost)?$/), oreTimeSkills: skill(/Strip Miner duration$/),
    iceTimeRole: role(/Ice Harvest(?:er|ing) duration$/), iceTimeSkills: skill(/Ice Harvest(?:er|ing) duration$/),
    holdSkills: skill(/ore hold capacity$/), required,
    rigSlots: d.rigSlots ?? 0, rigSize: d.rigSize ?? 0, calibration: d.upgradeCapacity ?? 0,
  };
});

// ---------- modules
const module_ = (name) => {
  const t = need(published.get(name), name);
  const d = dogma.get(t.typeID);
  const required = [1, 2, 3].filter((i) => d[`requiredSkill${i}`]).map((i) => [byId.get(d[`requiredSkill${i}`]).name.en, d[`requiredSkill${i}Level`]]);
  // Charge groups: mining crystals (482) and Mercoxit crystals (663) the module can load.
  const charges = [1, 2, 3].map((i) => d[`chargeGroup${i}`]).filter((g) => g === 482 || g === 663);
  return { id: t.typeID, name, amount: need(d.miningAmount, `amount of ${name}`), cycle: need(d.duration, `cycle of ${name}`) / 1000, residueChance: d.miningWasteProbability ?? 0, residueMultiplier: d.miningWastedVolumeMultiplier ?? 0, critChance: (d.miningCritChance ?? 0) * 100, critBonus: (d.miningCritBonusYield ?? 0) * 100, required, charges };
};
const modules = {
  laser: ['Miner I', 'EP-S Gaussian Scoped Mining Laser', 'Particle Bore Compact Mining Laser', 'Miner II', 'ORE Miner'].map(module_),
  strip: ['Strip Miner I', 'Modulated Strip Miner II', 'ORE Strip Miner'].map(module_),
  // Deep core modules mine every ore and are the only ones that mine Mercoxit.
  deepLaser: ['Deep Core Mining Laser I', 'ORE Deep Core Mining Laser', 'Modulated Deep Core Miner II'].map(module_),
  deepStrip: ['Modulated Deep Core Strip Miner II', 'ORE Deep Core Strip Miner'].map(module_),
  scoop: ['Gas Cloud Scoop I', "'Crop' Gas Cloud Scoop", "'Plow' Gas Cloud Scoop", 'Gas Cloud Scoop II', 'Syndicate Gas Cloud Scoop'].map(module_),
  harvester: ['Gas Cloud Harvester I', 'Gas Cloud Harvester II', 'ORE Gas Cloud Harvester'].map(module_),
  iceHarvester: ['Ice Harvester I', 'Ice Harvester II'].map(module_),
  iceLaser: ['Ice Mining Laser I', 'Ice Mining Laser II'].map(module_),
};
// Ice: every cycle gives one block, so only the cycle time matters. Percent per level and per module from the SDE.
const ice = {
  skillPercent: Math.abs(need(dogma.get(need(published.get('Ice Harvesting'), 'Ice Harvesting').typeID).iceHarvestCycleBonus, 'Ice Harvesting bonus')),
  upgrades: ['Ice Harvester Upgrade I', 'Ice Harvester Upgrade II'].map((name) => {
    const t = need(published.get(name), name);
    return { id: t.typeID, name, bonus: Math.abs(need(dogma.get(t.typeID).iceHarvestCycleBonus, name)) };
  }),
};
const upgrades = ['Mining Laser Upgrade I', 'Mining Laser Upgrade II', 'Elara Restrained Mining Laser Upgrade', "'Aoede' Mining Laser Upgrade"].map((name) => {
  const t = need(published.get(name), name);
  return { id: t.typeID, name, bonus: need(dogma.get(t.typeID).miningAmountBonus, name) };
});

// ---------- mining crystals
// Asteroid and moon crystals: yield multiplier, cycle multiplier, extra residue chance and the ores they work on,
// all from dogma and the SDE type list the crystal names (specializationAsteroidTypeList).
const listOf = new Map(typeLists.map((l) => [l.typeListID ?? l._key, l.includedTypeIDs ?? []]));
const crystals = types.filter((t) => t.published && (t.groupID === 482 || t.groupID === 663) && /Mining Crystal Type [ABC] I{1,2}$/.test(t.name.en)).map((t) => {
  const d = dogma.get(t.typeID);
  const m = t.name.en.match(/^(.+?) Mining Crystal Type ([ABC]) (I{1,2})$/);
  const required = [1, 2, 3].filter((i) => d[`requiredSkill${i}`]).map((i) => [byId.get(d[`requiredSkill${i}`]).name.en, d[`requiredSkill${i}Level`]]);
  const ores = need(listOf.get(need(d.specializationAsteroidTypeList, `ore list of ${t.name.en}`)), `type list of ${t.name.en}`);
  if (!ores.length) throw new Error(`No ores for ${t.name.en}`);
  return {
    id: t.typeID, name: t.name.en, family: m[1], grade: m[2], tech: m[3].length, group: t.groupID,
    yield: need(d.specializationAsteroidYieldMultiplier, `yield of ${t.name.en}`), cycle: d.specializationAsteroidDurationMultiplier ?? 1,
    residueBonus: d.specializationCrystalMiningWasteProbabilityBonus ?? 0, volatility: need(d.crystalVolatilityChance, `volatility of ${t.name.en}`),
    damage: need(d.crystalVolatilityDamage, `damage of ${t.name.en}`), required, ores: [...ores].sort((a, b) => a - b),
  };
}).sort((a, b) => a.family.localeCompare(b.family) || a.grade.localeCompare(b.grade) || a.tech - b.tech);
if (crystals.length < 60) throw new Error(`Only ${crystals.length} mining crystals found`);

// ---------- implants and rigs
// Found by their dogma effect, not by name: the three effects that change mining yield, ice cycle and gas cycle
// of the modules that need the Mining, Ice Harvesting or Gas Cloud Harvesting skill, and the Deep Core rig
// effect, which changes only modules that need Deep Core Mining.
const effectName = new Map(effects.map((e) => [e.effectID ?? e._key, e.name]));
const EFFECTS = {
  astrogeologyMiningAmountBonusPostPercentMiningAmountLocationShipModulesRequiringMining: ['ore', 'miningAmountBonus'],
  iceHarvestCycleTimeModulesRequiringIceHarvesting: ['ice', 'iceHarvestCycleBonus'],
  gasHarvestingCycleTimeModulesRequiringGasCloudHarvesting: ['gas', 'durationBonus'],
  deepcoreMiningBonus: ['ore', 'miningAmountBonus', true],
};
const categoryOf = new Map(groups.map((g) => [g.groupID ?? g._key, g.categoryID]));
const fitted = typeDogma.flatMap((d) => {
  const t = byId.get(d.typeID);
  if (!t?.published) return [];
  const found = (d.dogmaEffects ?? []).map((e) => EFFECTS[effectName.get(e.effectID)]).filter(Boolean);
  if (found.length !== 1) return [];
  const [kind, attr, deepOnly] = found[0];
  const a = dogma.get(d.typeID);
  const bonus = Math.abs(need(a[attr], `${attr} of ${t.name.en}`));
  const category = categoryOf.get(t.groupID);
  if (category === 20 && a.implantness) return [{ type: 'implant', id: t.typeID, name: t.name.en, kind, bonus, slot: a.implantness }];
  if (category === 7 && a.rigSize) return [{ type: 'rig', id: t.typeID, name: t.name.en, kind, bonus, size: a.rigSize, calibration: need(a.upgradeCost, `calibration of ${t.name.en}`), ...(deepOnly ? { deepOnly: true } : {}) }];
  return [];
}).sort((a, b) => a.kind.localeCompare(b.kind) || a.bonus - b.bonus || a.name.localeCompare(b.name));
const implants = fitted.filter((x) => x.type === 'implant').map(({ type, ...x }) => x);
const rigs = fitted.filter((x) => x.type === 'rig').map(({ type, ...x }) => x);
if (!implants.some((x) => x.kind === 'ore') || !implants.some((x) => x.kind === 'gas')) throw new Error('Mining implants not found');

// ---------- Alpha limits, the lowest of the four races
const SKILLS = ['Mining', 'Astrogeology', 'Mining Precision', 'Mining Upgrades', 'Mining Frigate', 'Mining Destroyer', 'Mining Barge', 'Exhumers', 'Expedition Frigates', 'Gas Cloud Harvesting', 'Deep Core Mining', 'Ice Harvesting', 'Hacking', 'Archaeology', 'Astrometrics', 'Astrometric Rangefinding', 'Astrometric Acquisition', 'Astrometric Pinpointing', 'Cloaking', 'Drones', 'Reprocessing'];
const alpha = Object.fromEntries(SKILLS.map((name) => {
  const id = need(published.get(name), name).typeID;
  return [name, Math.min(...clones.map((c) => c.skills.find((s) => s.typeID === id)?.level ?? 0))];
}));

// ---------- Mining Foreman Burst: charges, module, skills, mindlinks, industrial cores and ship bonuses
// Strength multiplies every bonus of the charge (EVE University wiki, Command Bursts). Values from the SDE.
const attr = (name, a) => need(dogma.get(need(published.get(name), name).typeID)[a], `${a} of ${name}`);
const shipBurst = (name) => {
  const t = need(published.get(name), name);
  const b = bonuses.find((x) => x.typeID === t.typeID);
  for (const { typeID: skill, bonuses: list } of b?.types ?? []) {
    const hit = list.find((x) => /showinfo:22536>Mining Foreman Burst<\/a> effect strength/.test(x.bonusText?.en ?? ''));
    if (hit) return { id: t.typeID, name, skill: byId.get(Number(skill)).name.en, perLevel: hit.bonus };
  }
  throw new Error(`Mining Foreman Burst bonus of ${name}`);
};
const charge = (name, n) => ({ buff: attr(name, `warfareBuff${n}ID`), value: attr(name, `warfareBuff${n}Multiplier`) });
const opt = charge('Mining Laser Optimization Charge', 1);
const eff = charge('Mining Laser Efficiency Charge', 1);
if (opt.buff !== 24 || eff.buff !== 2516) throw new Error('Mining burst charges changed');
const bursts = {
  cycle: opt.value, crit: eff.value,
  director: attr('Mining Director', 'commandStrengthBonus'), directorSkill: 'Mining Director',
  t2: attr('Mining Foreman Burst II', 'warfareBuff1Value'), t1: attr('Mining Foreman Burst I', 'warfareBuff1Value'),
  mindlink: attr('Mining Foreman Mindlink', 'mindlinkBonus'),
  ships: [
    { ...shipBurst('Porpoise'), core: [attr('Medium Industrial Core I', 'industrialCoreBonusMiningBurstStrength'), attr('Medium Industrial Core II', 'industrialCoreBonusMiningBurstStrength')] },
    { ...shipBurst('Orca'), core: [attr('Large Industrial Core I', 'industrialCoreBonusMiningBurstStrength'), attr('Large Industrial Core II', 'industrialCoreBonusMiningBurstStrength')] },
    { ...shipBurst('Rorqual'), core: [attr('Capital Industrial Core I', 'industrialCoreBonusMiningBurstStrength'), attr('Capital Industrial Core II', 'industrialCoreBonusMiningBurstStrength')] },
  ],
};

// ---------- names of ore and ice sites, also in Russian for players with that client
const oreSites = dungeons.filter((d) => [27, 28].includes(d.archetypeID) && d.name?.en && !/OLD|Training|Penalty/.test(d.name.en))
  .map((d) => [d.name.en.trim(), d.name.ru && d.name.ru.trim() !== d.name.en.trim() ? d.name.ru.trim() : null]);
const uniqueSites = [...new Map(oreSites.map((s) => [s[0], s])).values()].sort((a, b) => a[0].localeCompare(b[0]));

const source = (await fetch(`${BASE}types.jsonl`, { method: 'HEAD', redirect: 'manual' })).headers.get('location');
const out = { builtAt: new Date().toISOString(), source, ores, gases, wormholes, ships, modules, upgrades, ice, implants, rigs, crystals, alpha, bursts, oreSites: uniqueSites };
await mkdir('src/core/intel', { recursive: true });
const rows = Object.entries(out).map(([k, v]) => `"${k}": ${Array.isArray(v) ? `[\n${v.map((x) => JSON.stringify(x)).join(',\n')}\n]` : JSON.stringify(v)}`);
await writeFile('src/core/intel/sde.gen.json', `{\n${rows.join(',\n')}\n}\n`);
console.log(`${ores.length} ores, ${gases.length} gases, ${wormholes.length} wormholes, ${uniqueSites.length} ore sites; ${source}`);
