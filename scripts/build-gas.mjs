// Builds src/core/intel/gas.gen.json from the EVE University wiki: gas nebulae of known space and
// fullerite reservoirs of wormhole space. Tables are copied as the wiki gives them, unknown values ("?")
// stay null. Run: npm run gas
import { writeFile } from 'node:fs/promises';

const WIKI = 'https://wiki.eveuniversity.org/index.php?action=raw&title=';
async function page(title) {
  const r = await fetch(WIKI + encodeURIComponent(title));
  if (!r.ok) throw new Error(`${title}: HTTP ${r.status}`);
  const text = await r.text();
  if (!text.trim()) throw new Error(`${title}: empty page`);
  return text;
}

/** Plain text of a wiki cell: links, files, anchors, markup and attributes removed. */
const clean = (s) => s
  .replace(/\[\[File:[^\]]*\]\]/g, '')
  .replace(/\{\{Anchor\|[^}]*\}\}/gi, '')
  .replace(/<ref[^>]*\/>|<ref[\s\S]*?<\/ref>/g, '')
  .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1')
  .replace(/<br\s*\/?>/g, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/^[^|\n]*=[^|\n]*\|(?!\|)/, '') // cell attributes such as style="…" |
  .trim();

/** Rows of a wikitable as lists of raw cells with their rowspan. */
function table(src) {
  const body = src.slice(src.indexOf('{|'), src.indexOf('|}', src.indexOf('{|')));
  return body.split(/\n\|-[^\n]*/).slice(1).map((row) =>
    // A cell may go on over several lines, a new one starts with "|" at a line start or with "||".
    row.replace(/^\s*\n/, '').replace(/^\|/, '').split(/\|\||\n\|/)
      .map((c) => ({ span: Number(c.match(/rowspan="?(\d+)/)?.[1] ?? 1), text: clean(c.replace(/^\s*rowspan="?\d+"?\s*\|/, '')) })),
  ).filter((r) => r.length > 1);
}

/** Fills cells that a rowspan above covers. `width` is the full number of columns. */
function expand(rows, width) {
  const carry = [];
  return rows.map((cells) => {
    const out = [];
    let i = 0;
    for (let col = 0; col < width; col++) {
      if (carry[col]?.left > 0) {
        out.push(carry[col].text);
        carry[col].left--;
      } else {
        const c = cells[i++];
        if (!c) throw new Error(`Short row: ${JSON.stringify(cells)}`);
        out.push(c.text);
        carry[col] = { text: c.text, left: c.span - 1 };
      }
    }
    return out;
  });
}

const number = (s) => {
  const n = Number(String(s).replace(/[,\s]/g, ''));
  return s && Number.isFinite(n) && n > 0 ? n : null;
};
// "18,000" is one number, clouds are separated by a comma and a space.
const clouds = (s) => s.split(/,\s+/).map((x) => number(x.trim())).filter((x, i, all) => x !== null || all.length > 1);
const flavor = (s) => s.split('/')[0].trim();
const yes = (s) => /^yes/i.test(s.trim());

const gas = await page('Gas_cloud_harvesting');
const section = (name) => gas.slice(gas.indexOf(`=== ${name} ===`));

const mykoserocin = expand(table(section('Mykoserocin')), 5).map(([f, nebula, regions, units, total]) => ({
  flavor: flavor(f), nebula, regions: regions.split('\n').map((r) => r.trim()).filter(Boolean), clouds: clouds(units), total: number(total),
}));

const damage = (s) => (/^(none|no damage)$/i.test(s) ? 'none' : s === '?' ? null : s.replace(/\n/g, ' / '));
const cytoserocin = expand(table(section('Cytoserocin')), 8).map(([f, location, nebula, units, total, dmg, npc, deadspace]) => ({
  flavor: flavor(f), location, nebula, clouds: clouds(units), total: number(total), damage: damage(dmg), npc: yes(npc), deadspace: yes(deadspace),
}));

const RESERVOIRS = [
  ['Barren Perimeter Reservoir', 'perimeter'], ['Token Perimeter Reservoir', 'perimeter'], ['Minor Perimeter Reservoir', 'perimeter'],
  ['Ordinary Perimeter Reservoir', 'perimeter'], ['Sizeable Perimeter Reservoir', 'perimeter'], ['Bountiful Frontier Reservoir', 'frontier'],
  ['Vast Frontier Reservoir', 'frontier'], ['Instrumental Core Reservoir', 'core'], ['Vital Core Reservoir', 'core'],
];
const reservoirs = [];
for (const [name, tier] of RESERVOIRS) {
  const src = await page(name.replace(/ /g, '_'));
  const rows = expand(table(src), 6).map(([units, type]) => ({ gas: type, units: number(units) }));
  if (!rows.length || rows.some((r) => !/^Fullerite-C\d+$/.test(r.gas) || !r.units)) throw new Error(`${name}: unexpected table ${JSON.stringify(rows)}`);
  const sleepers = [...src.matchAll(/\{\{npcwh\|(?!start|end|wave)(\w+)\|(\d+)x\}\}/g)].reduce((n, m) => n + Number(m[2]), 0);
  reservoirs.push({
    name, tier, clouds: rows, sleepers: sleepers || null,
    dps: number(src.match(/total of ([\d,]+)\s*dps/i)?.[1]), neut: number(src.match(/([\d,]+)\s*GJ\/s of neut/i)?.[1]),
    waves: (src.match(/\{\{npcwh\|wave\|/g) ?? []).length || null,
  });
}

const out = { builtAt: new Date().toISOString(), source: 'https://wiki.eveuniversity.org/', mykoserocin, cytoserocin, reservoirs };
const rows = Object.entries(out).map(([k, v]) => `"${k}": ${Array.isArray(v) ? `[\n${v.map((x) => JSON.stringify(x)).join(',\n')}\n]` : JSON.stringify(v)}`);
await writeFile('src/core/intel/gas.gen.json', `{\n${rows.join(',\n')}\n}\n`);
console.log(`Nebulae: ${mykoserocin.length} Mykoserocin, ${cytoserocin.length} Cytoserocin. Reservoirs: ${reservoirs.length}.`);
