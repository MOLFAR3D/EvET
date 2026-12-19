// Builds public/agents.json, the agent directory, from CCP's static data export. Station names come
// from ESI /universe/names (the SDE has no station names). Nothing is typed by hand; a missing value
// stops the script. Run: npm run agents
import { writeFile } from 'node:fs/promises';

const SDE = 'https://sde.evetech.net/tranquility/latest/';
const ESI = 'https://esi.evetech.net';
const HEADERS = { 'X-Compatibility-Date': '2026-11-19', 'User-Agent': 'NEXORA build script (github.com/MOLFAR3D/EvET)' };

// The redirect names the SDE build, kept as the source version.
const head = await fetch(`${SDE}types.jsonl`, { method: 'HEAD', redirect: 'manual' });
const build = /tranquility\/([^/]+)\//.exec(head.headers.get('location') ?? '')?.[1];
if (!build) throw new Error('SDE build is unknown');

async function table(name) {
  const r = await fetch(`${SDE}${name}.jsonl`);
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return (await r.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
const [chars, corps, factions, divisions, agentTypes, stations, systems, regions, inSpace] = await Promise.all(
  ['npcCharacters', 'npcCorporations', 'factions', 'npcCorporationDivisions', 'agentTypes', 'npcStations', 'mapSolarSystems', 'mapRegions', 'agentsInSpace'].map(table),
);
const need = (v, what) => {
  if (v === undefined || v === null) throw new Error(`Missing in the SDE: ${what}`);
  return v;
};
const en = (n, what) => need(typeof n === 'string' ? n : n?.en, what);

const agents = chars.filter((c) => c.agent).map((c) => ({ ...c, a: c.agent }));
const stationById = new Map(stations.map((s) => [s.stationID, s]));
const spaceById = new Map(inSpace.map((s) => [s.agentID, s]));
const systemOf = (a) => (stationById.get(a.locationID)?.solarSystemID ?? spaceById.get(a.characterID)?.solarSystemID ?? null);

// Station names: ESI accepts up to 1000 ids a call.
const stationIds = [...new Set(agents.map((a) => a.locationID).filter((id) => stationById.has(id)))].sort((x, y) => x - y);
const stationName = new Map();
for (let i = 0; i < stationIds.length; i += 1000) {
  const r = await fetch(`${ESI}/universe/names`, { method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(stationIds.slice(i, i + 1000)) });
  if (!r.ok) throw new Error(`/universe/names: HTTP ${r.status}`);
  for (const n of await r.json()) stationName.set(n.id, n.name);
}

const usedCorps = new Set(agents.map((a) => a.corporationID));
const usedSystems = new Set(agents.map(systemOf).filter(Boolean));
const systemRows = systems.filter((s) => usedSystems.has(s.solarSystemID));
const usedRegions = new Set(systemRows.map((s) => s.regionID));
const corpRows = corps.filter((c) => usedCorps.has(c.corporationID));

const out = {
  format: 1,
  source: { title: 'EVE Static Data Export (CCP)', url: 'https://developers.eveonline.com/static-data', build, stationNames: 'ESI /universe/names' },
  builtAt: new Date().toISOString(),
  factions: factions.map((f) => [f.factionID, en(f.name, `faction ${f.factionID}`)]).sort((a, b) => a[0] - b[0]),
  corporations: corpRows.map((c) => [c.corporationID, en(c.name, `corporation ${c.corporationID}`), c.factionID ?? null]).sort((a, b) => a[0] - b[0]),
  divisions: divisions.map((d) => [d.divisionID, d.internalName ?? en(d.displayName, `division ${d.divisionID}`)]).sort((a, b) => a[0] - b[0]),
  agentTypes: agentTypes.map((t) => [t.agentTypeID, t.name]),
  regions: regions.filter((r) => usedRegions.has(r.regionID)).map((r) => [r.regionID, en(r.name, `region ${r.regionID}`)]).sort((a, b) => a[0] - b[0]),
  // Security as the SDE stores it, unrounded; the app rounds it the way the game shows it.
  systems: systemRows.map((s) => [s.solarSystemID, en(s.name, `system ${s.solarSystemID}`), Math.round(need(s.securityStatus, `security of ${s.solarSystemID}`) * 1e4) / 1e4, s.regionID]).sort((a, b) => a[0] - b[0]),
  stations: stationIds.map((id) => [id, need(stationName.get(id), `name of station ${id}`), stationById.get(id).solarSystemID]),
  // [id, name, corporation, division, level, agent type, locator 0/1, station or null, system or null]
  agents: agents.map((a) => [
    a.characterID, en(a.name, `agent ${a.characterID}`), a.corporationID, a.a.divisionID ?? null, need(a.a.level, `level of ${a.characterID}`), a.a.agentTypeID,
    a.a.isLocator ? 1 : 0, stationById.has(a.locationID) ? a.locationID : null, systemOf(a),
  ]).sort((x, y) => x[0] - y[0]),
};
await writeFile(new URL('../public/agents.json', import.meta.url), JSON.stringify(out));
console.log(`agents.json: ${out.agents.length} agents, ${out.stations.length} stations, ${out.systems.length} systems, SDE ${build}`);
