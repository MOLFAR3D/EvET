// Builds public/combat.json: damage types of ammunition and drones, and which charges each weapon
// takes, from CCP's static data export (dogma attributes). Used by the mission preparation assistant.
// Nothing is typed by hand. Run: npm run combat
import { writeFile } from 'node:fs/promises';

const SDE = 'https://sde.evetech.net/tranquility/latest/';
async function table(name) {
  const r = await fetch(`${SDE}${name}.jsonl`);
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return { url: r.url, rows: (await r.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}
const [types, groups, typeDogma, attributes] = await Promise.all(['types', 'groups', 'typeDogma', 'dogmaAttributes'].map(table));
const head = await fetch(`${SDE}types.jsonl`, { method: 'HEAD', redirect: 'manual' });
const build = /tranquility\/([^/]+)\//.exec(head.headers.get('location') ?? '')?.[1];
if (!build) throw new Error('SDE build is unknown');

const attrId = new Map(attributes.rows.map((a) => [a.name, a.attributeID]));
const A = (name) => {
  const id = attrId.get(name);
  if (id === undefined) throw new Error(`Missing dogma attribute ${name}`);
  return id;
};
const DMG = ['emDamage', 'thermalDamage', 'kineticDamage', 'explosiveDamage'].map(A);
const CHARGE_GROUPS = ['chargeGroup1', 'chargeGroup2', 'chargeGroup3', 'chargeGroup4', 'chargeGroup5'].map(A);
const CHARGE_SIZE = A('chargeSize');
const dogma = new Map(typeDogma.rows.map((d) => [d.typeID, new Map((d.dogmaAttributes ?? []).map((a) => [a.attributeID, a.value]))]));
const groupOf = new Map(groups.rows.map((g) => [g.groupID, g]));
const en = (n) => (typeof n === 'string' ? n : n?.en);

const charges = [];
const drones = [];
const weapons = [];
for (const t of types.rows) {
  if (!t.published || !t.marketGroupID) continue;
  const g = groupOf.get(t.groupID);
  if (!g) continue;
  const d = dogma.get(t.typeID) ?? new Map();
  const dmg = DMG.map((id) => Math.round((d.get(id) ?? 0) * 100) / 100);
  const total = dmg.reduce((a, b) => a + b, 0);
  if (g.categoryID === 8 && total > 0) charges.push([t.typeID, en(t.name), t.groupID, d.get(CHARGE_SIZE) ?? null, ...dmg]);
  else if (g.categoryID === 18 && total > 0) drones.push([t.typeID, en(t.name), t.groupID, ...dmg]);
  else if (g.categoryID === 7) {
    const takes = CHARGE_GROUPS.map((id) => d.get(id)).filter((x) => typeof x === 'number' && x > 0);
    if (takes.length) weapons.push([t.typeID, en(t.name), takes, d.get(CHARGE_SIZE) ?? null]);
  }
}
const usedGroups = new Set([...charges.map((c) => c[2]), ...drones.map((c) => c[2])]);
const out = {
  format: 1,
  source: { title: 'EVE Static Data Export (CCP)', url: 'https://developers.eveonline.com/static-data', build },
  builtAt: new Date().toISOString(),
  groups: [...usedGroups].sort((a, b) => a - b).map((id) => [id, en(groupOf.get(id).name)]),
  // [type, name, group, charge size or null, em, thermal, kinetic, explosive]
  charges: charges.sort((a, b) => a[0] - b[0]),
  // [type, name, group, em, thermal, kinetic, explosive]
  drones: drones.sort((a, b) => a[0] - b[0]),
  // [type, name, charge groups it takes, charge size or null]
  weapons: weapons.sort((a, b) => a[0] - b[0]),
};
await writeFile(new URL('../public/combat.json', import.meta.url), JSON.stringify(out));
console.log(`combat.json: ${charges.length} charges, ${drones.length} drones, ${weapons.length} modules that take charges, SDE ${build}`);
