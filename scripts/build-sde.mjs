// Builds public/sde.json from CCP's static data export: marketable types, market
// groups and jump distances to the supported trade hubs. Run: npm run sde
import { writeFile } from 'node:fs/promises';

const BASE = 'https://sde.evetech.net/tranquility/latest/';
const HUBS = [
  { stationId: 60003760, short: 'Jita' },
  { stationId: 60008494, short: 'Amarr' },
  { stationId: 60011866, short: 'Dodixie' },
  { stationId: 60004588, short: 'Rens' },
  { stationId: 60005686, short: 'Hek' },
];

async function table(name) {
  const r = await fetch(`${BASE}${name}.jsonl`);
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return (await r.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

const [types, marketGroups, systems, gates, stations, regions] = await Promise.all(
  ['types', 'marketGroups', 'mapSolarSystems', 'mapStargates', 'npcStations', 'mapRegions'].map(table),
);
// /universe/stations is gone from the current ESI compatibility date, /universe/names is not.
const namesResponse = await fetch('https://esi.evetech.net/universe/names', {
  method: 'POST',
  headers: { 'X-Compatibility-Date': '2026-11-19', 'Content-Type': 'application/json' },
  body: JSON.stringify(HUBS.map((h) => h.stationId)),
});
if (!namesResponse.ok) throw new Error(`/universe/names: HTTP ${namesResponse.status}`);
const stationName = new Map((await namesResponse.json()).map((n) => [n.id, n.name]));

const systemById = new Map(systems.map((s) => [s.solarSystemID, s]));
const regionName = new Map(regions.map((r) => [r.regionID, r.name.en]));
const edges = new Map();
for (const g of gates) {
  if (!edges.has(g.solarSystemID)) edges.set(g.solarSystemID, []);
  edges.get(g.solarSystemID).push(g.destination.solarSystemID);
}

const hubs = [];
for (const hub of HUBS) {
  const st = stations.find((s) => s.stationID === hub.stationId);
  if (!st) throw new Error(`Station ${hub.stationId} is missing from the SDE`);
  const regionId = systemById.get(st.solarSystemID).regionID;
  const dist = new Map([[st.solarSystemID, 0]]);
  const queue = [st.solarSystemID];
  for (let i = 0; i < queue.length; i++)
    for (const n of edges.get(queue[i]) ?? [])
      if (!dist.has(n)) { dist.set(n, dist.get(queue[i]) + 1); queue.push(n); }
  const jumps = {};
  for (const s of systems) if (s.regionID === regionId && dist.has(s.solarSystemID)) jumps[s.solarSystemID] = dist.get(s.solarSystemID);
  hubs.push({ ...hub, name: stationName.get(hub.stationId), systemId: st.solarSystemID, regionId, region: regionName.get(regionId), jumps });
}

const usable = types.filter((t) => t.published && t.marketGroupID);
const sde = {
  builtAt: new Date().toISOString(),
  source: (await fetch(`${BASE}types.jsonl`, { method: 'HEAD', redirect: 'manual' })).headers.get('location'),
  // [typeID, name, marketGroupID, packaged volume m3]
  types: usable.map((t) => [t.typeID, t.name.en, t.marketGroupID, t.packagedVolume ?? t.volume ?? 0]).sort((a, b) => a[0] - b[0]),
  // Russian names that differ from English, so lists copied from a Russian client are recognised.
  ru: usable.filter((t) => t.name.ru && t.name.ru !== t.name.en).map((t) => [t.typeID, t.name.ru]).sort((a, b) => a[0] - b[0]),
  // [marketGroupID, parent or 0, name]
  groups: marketGroups.map((g) => [g.marketGroupID, g.parentGroupID ?? 0, g.name.en]),
  hubs,
};
await writeFile(new URL('../public/sde.json', import.meta.url), JSON.stringify(sde));
console.log(`types ${sde.types.length}, groups ${sde.groups.length}, source ${sde.source}`);
for (const h of hubs) console.log(h.short, h.name, h.region, h.regionId, 'systems', Object.keys(h.jumps).length);
