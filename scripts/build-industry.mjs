// Builds public/industry.json from CCP's static data export: blueprints (manufacturing, invention,
// research, copying, reactions), reprocessing outputs, decryptors and Planetary Industry schematics.
// Nothing is typed by hand except the planet types of raw PI resources, which the SDE does not carry:
// they come from the EVE University wiki (Planetary Commodities) and are checked against the SDE names.
// Run: npm run industry   (SDE_DIR=<folder with .jsonl files> reads a local copy instead)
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
const [types, groups, blueprints, typeMaterials, schematics, typeDogma, attributes, clones, systems] = await Promise.all(
  ['types', 'groups', 'blueprints', 'typeMaterials', 'planetSchematics', 'typeDogma', 'dogmaAttributes', 'cloneGrades', 'mapSolarSystems'].map(table),
);
const sde = JSON.parse(await readFile(new URL('../public/sde.json', import.meta.url), 'utf8'));
const known = new Set(sde.types.map((t) => t[0]));

const byId = new Map(types.map((t) => [t.typeID, t]));
const attrName = new Map(attributes.map((a) => [a.attributeID, a.name]));
const dogma = new Map(typeDogma.map((d) => [d.typeID, Object.fromEntries((d.dogmaAttributes ?? []).map((a) => [attrName.get(a.attributeID), a.value]))]));
const groupOf = new Map(groups.map((g) => [g.groupID, g]));
const live = (id) => byId.get(id)?.published === true;
const need = (v, what) => {
  if (v === undefined || v === null) throw new Error(`Missing in the SDE: ${what}`);
  return v;
};
// Every type referenced below that sde.json does not name gets its English name here.
const names = new Map();
const ref = (id) => {
  if (!known.has(id)) names.set(id, need(byId.get(id)?.name?.en, `name of ${id}`));
  return id;
};
const pairs = (list) => (list ?? []).map((m) => [ref(m.typeID), m.quantity]);
const skills = (list) => (list ?? []).map((s) => [ref(s.typeID), s.level]);
const categoryOf = (id) => groupOf.get(byId.get(id)?.groupID)?.categoryID ?? 0;

// ---------- manufacturing, research, copying
const manufacturing = [];
const invention = [];
const reactions = [];
for (const b of blueprints) {
  const a = b.activities;
  if (!live(b.blueprintTypeID)) continue;
  const m = a.manufacturing;
  if (m?.products?.length === 1 && live(m.products[0].typeID) && m.materials?.length) {
    const p = m.products[0];
    manufacturing.push([
      ref(b.blueprintTypeID), ref(p.typeID), p.quantity, m.time, b.maxProductionLimit,
      pairs(m.materials), skills(m.skills),
      a.copying?.time ?? 0, a.research_material?.time ?? 0, a.research_time?.time ?? 0, categoryOf(p.typeID),
    ]);
  }
  const i = a.invention;
  if (i?.products?.length) {
    const products = i.products.filter((p) => live(p.typeID)).map((p) => [ref(p.typeID), need(p.probability, `invention chance of ${b.blueprintTypeID}`), p.quantity]);
    if (products.length) invention.push([b.blueprintTypeID, i.time, pairs(i.materials), skills(i.skills), products]);
  }
  const r = a.reaction;
  if (r?.products?.length === 1 && live(r.products[0].typeID)) {
    reactions.push([ref(b.blueprintTypeID), ref(r.products[0].typeID), r.products[0].quantity, r.time, pairs(r.materials), skills(r.skills)]);
  }
}

// ---------- decryptors (group 1304)
const decryptors = types.filter((t) => t.published && t.groupID === 1304).map((t) => {
  const d = need(dogma.get(t.typeID), `dogma of ${t.name.en}`);
  return [ref(t.typeID), need(d.inventionPropabilityMultiplier, 'probability'), d.inventionMEModifier ?? 0, d.inventionTEModifier ?? 0, d.inventionMaxRunModifier ?? 0];
}).sort((a, b) => a[0] - b[0]);

// ---------- reprocessing: ore, ice, gas-free; everything sold on the market that breaks into something
const reprocessing = typeMaterials.filter((t) => known.has(t.typeID) && live(t.typeID) && t.materials?.length).map((t) => {
  const d = dogma.get(t.typeID) ?? {};
  return [t.typeID, byId.get(t.typeID).portionSize ?? 1, d.reprocessingSkillType ? ref(d.reprocessingSkillType) : 0, t.materials.map((m) => [ref(m.materialTypeID), m.quantity]), categoryOf(t.typeID)];
});

// ---------- Planetary Industry
const TIER_GROUPS = { 1032: 0, 1033: 0, 1035: 0, 1042: 1, 1034: 2, 1040: 3, 1041: 4 };
const tiers = types.filter((t) => t.published && TIER_GROUPS[t.groupID] !== undefined).map((t) => [ref(t.typeID), TIER_GROUPS[t.groupID]]).sort((a, b) => a[0] - b[0]);
const schematicRows = schematics.map((s) => {
  const out = s.types.filter((x) => !x.isInput);
  if (out.length !== 1) throw new Error(`Schematic ${s.schematicID} has ${out.length} outputs`);
  return [s.schematicID, s.cycleTime, s.types.filter((x) => x.isInput).map((x) => [ref(x.typeID), x.quantity]), ref(out[0].typeID), out[0].quantity];
}).sort((a, b) => a[0] - b[0]);
// Raw resource → planet types. Source: https://wiki.eveuniversity.org/Planetary_Commodities (Tier 1 table).
const PLANETS = {
  Microorganisms: ['Barren', 'Ice', 'Oceanic', 'Temperate'],
  'Carbon Compounds': ['Barren', 'Oceanic', 'Temperate'],
  'Planktic Colonies': ['Ice', 'Oceanic'],
  'Non-CS Crystals': ['Lava', 'Plasma'],
  'Ionic Solutions': ['Gas', 'Storm'],
  Autotrophs: ['Temperate'],
  'Reactive Gas': ['Gas'],
  'Noble Gas': ['Gas', 'Ice', 'Storm'],
  'Suspended Plasma': ['Lava', 'Plasma', 'Storm'],
  'Noble Metals': ['Barren', 'Plasma'],
  'Complex Organisms': ['Oceanic', 'Temperate'],
  'Base Metals': ['Barren', 'Gas', 'Lava', 'Plasma', 'Storm'],
  'Felsic Magma': ['Lava'],
  'Heavy Metals': ['Ice', 'Lava', 'Plasma'],
  'Aqueous Liquids': ['Barren', 'Gas', 'Ice', 'Oceanic', 'Storm', 'Temperate'],
};
const p0ByName = new Map(tiers.filter(([, t]) => t === 0).map(([id]) => [byId.get(id).name.en, id]));
const planets = Object.entries(PLANETS).map(([name, list]) => [need(p0ByName.get(name), `raw PI resource ${name}`), list]);

// ---------- Alpha limits of every skill referenced above: the lowest level any Alpha clone grade allows.
// Skills the calculators read by name: time, yield and planet limits.
const NAMED = ['Industry', 'Advanced Industry', 'Reactions', 'Science', 'Research', 'Metallurgy', 'Reprocessing', 'Reprocessing Efficiency',
  'Scrapmetal Processing', 'Command Center Upgrades', 'Interplanetary Consolidation', 'Planetology', 'Advanced Planetology', 'Customs Code Expertise'];
const skillByName = new Map(types.filter((t) => t.published && groupOf.get(t.groupID)?.categoryID === 16).map((t) => [t.name.en, t.typeID]));
const named = NAMED.map((n) => [n, ref(need(skillByName.get(n), `skill ${n}`))]);
const skillIds = new Set([
  ...manufacturing.flatMap((b) => b[6].map((x) => x[0])), ...reactions.flatMap((b) => b[5].map((x) => x[0])),
  ...invention.flatMap((i) => i[3].map((x) => x[0])), ...reprocessing.map((r) => r[2]).filter(Boolean), ...named.map((x) => x[1]),
]);
const alpha = [...skillIds].map((id) => [id, Math.min(...clones.map((c) => c.skills.find((x) => x.typeID === id)?.level ?? 0))]).sort((a, b) => a[0] - b[0]);

// ---------- solar systems: name, true security, region. ESI dropped /universe/systems, the SDE keeps them.
const systemRows = systems.map((x) => [x.solarSystemID, need(x.name?.en, `name of system ${x.solarSystemID}`), Math.round(need(x.securityStatus, 'security') * 1000) / 1000, x.regionID])
  .sort((a, b) => a[0] - b[0]);

const out = {
  builtAt: new Date().toISOString(),
  source: 'https://sde.evetech.net/tranquility/latest/',
  manufacturing, invention, reactions, decryptors, reprocessing, alpha, skills: named,
  pi: { tiers, schematics: schematicRows, planets },
  systems: systemRows,
  names: [...names].sort((a, b) => a[0] - b[0]),
};
await writeFile(new URL('../public/industry.json', import.meta.url), JSON.stringify(out));
console.log(`manufacturing ${manufacturing.length}, invention ${invention.length}, reactions ${reactions.length}, decryptors ${decryptors.length}, reprocessing ${reprocessing.length}, PI ${tiers.length}/${schematicRows.length}, extra names ${names.size}`);
