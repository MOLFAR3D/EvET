// Builds public/missions.json, the mission database, from:
// - EVE University Wiki (CC BY-SA 4.0): mission pages, read through the public MediaWiki API
//   (api.php), 50 pages a request, one request a second. Briefing text (CCP's) is not copied.
// - CCP's Static Data Export: localized mission names, matched by the exact English name.
// Nothing is typed by hand. Each record keeps the page URL and revision it came from.
// Run: npm run missions
import { writeFile } from 'node:fs/promises';

const WIKI = 'https://wiki.eveuniversity.org/';
const API = `${WIKI}api.php`;
const SDE = 'https://sde.evetech.net/tranquility/latest/';
const UA = 'NEXORA build script (github.com/MOLFAR3D/EvET)';
const today = new Date().toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(params) {
  const q = new URLSearchParams({ format: 'json', formatversion: '2', ...params });
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(`${API}?${q}`, { headers: { 'User-Agent': UA } });
    if (r.ok) {
      await sleep(1000);
      return r.json();
    }
    if (r.status !== 429 && r.status < 500) throw new Error(`api.php: HTTP ${r.status}`);
    await sleep(5000 * (attempt + 1));
  }
  throw new Error('api.php does not answer');
}

// Category on the wiki → category here. A page in several takes the first one listed.
const CATEGORIES = [
  ['Category:Anomic missions', 'burner'],
  ['Category:Epic arc missions', 'epic'],
  ['Category:COSMOS missions', 'cosmos'],
  ['Category:Storyline missions', 'storyline'],
  ['Category:Mining Missions', 'mining'],
  ['Category:Distribution Missions', 'distribution'],
  ['Category:Security missions', 'security'],
];

async function members(cat) {
  const out = [];
  let cont = {};
  do {
    const d = await api({ action: 'query', list: 'categorymembers', cmtitle: cat, cmnamespace: '0', cmlimit: '500', ...cont });
    out.push(...d.query.categorymembers.map((m) => m.title));
    cont = d.continue ?? null;
  } while (cont);
  return out;
}

async function pages(titles) {
  const out = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const d = await api({ action: 'query', prop: 'revisions', rvprop: 'content|ids|timestamp', rvslots: 'main', titles: titles.slice(i, i + 50).join('|') });
    for (const p of d.query.pages) {
      const rev = p.revisions?.[0];
      if (rev) out.set(p.title, { revid: rev.revid, timestamp: rev.timestamp, text: rev.slots.main.content });
    }
    process.stdout.write(`\rpages ${Math.min(i + 50, titles.length)}/${titles.length}`);
  }
  process.stdout.write('\n');
  return out;
}

// ---------- wikitext

/** Finds a template call by name and returns its full text, braces balanced. */
function templateCalls(text, name) {
  const out = [];
  const re = new RegExp(`\\{\\{\\s*${name}\\s*[|}]`, 'gi');
  let m;
  while ((m = re.exec(text))) {
    let depth = 0, i = m.index;
    for (; i < text.length - 1; i++) {
      if (text[i] === '{' && text[i + 1] === '{') { depth++; i++; } else if (text[i] === '}' && text[i + 1] === '}') { depth--; i++; if (!depth) break; }
    }
    out.push({ start: m.index, end: i + 1, body: text.slice(m.index + 2, i - 1) });
  }
  return out;
}
/** Splits template arguments on top-level pipes. */
function args(body) {
  const parts = [];
  let depth = 0, link = 0, cur = '';
  for (let i = 0; i < body.length; i++) {
    const two = body.slice(i, i + 2);
    if (two === '{{') { depth++; cur += two; i++; continue; }
    if (two === '}}') { depth--; cur += two; i++; continue; }
    if (two === '[[') { link++; cur += two; i++; continue; }
    if (two === ']]') { link--; cur += two; i++; continue; }
    if (body[i] === '|' && !depth && !link) { parts.push(cur); cur = ''; continue; }
    cur += body[i];
  }
  parts.push(cur);
  const named = {}, positional = [];
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=');
    const key = eq > 0 ? p.slice(0, eq).trim() : '';
    if (key && /^[\w ]+$/.test(key) && !p.slice(0, eq).includes('{')) named[key.toLowerCase().replace(/\s+/g, '')] = p.slice(eq + 1).trim();
    else positional.push(p.trim());
  }
  return { named, positional };
}

const DAMAGE_CODES = { em: 'em', th: 'thermal', thermal: 'thermal', ki: 'kinetic', kin: 'kinetic', kinetic: 'kinetic', ex: 'explosive', exp: 'explosive', explosive: 'explosive' };
const ALL = ['em', 'thermal', 'kinetic', 'explosive'];
/** Damage types named by {{Damagetype|…}} calls, in order. */
function damageOf(text) {
  if (!text) return null;
  const out = [];
  for (const c of templateCalls(text, 'Damagetype')) {
    for (const a of args(c.body).positional) {
      const k = a.toLowerCase().trim();
      if (k === 'all' || k === 'omni') out.push(...ALL);
      else if (DAMAGE_CODES[k]) out.push(DAMAGE_CODES[k]);
    }
  }
  return out.length ? [...new Set(out)] : null;
}

/** Plain text from wikitext: links to their labels, templates and markup removed. */
function plain(text) {
  if (!text) return '';
  let t = text.replace(/<ref[^>]*\/>|<ref[^>]*>[\s\S]*?<\/ref>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  for (const c of templateCalls(t, 'Damagetype').reverse()) t = t.slice(0, c.start) + (damageOf(t.slice(c.start, c.end)) ?? []).join('/') + t.slice(c.end);
  for (let k = 0; k < 5 && /\{\{/.test(t); k++) t = t.replace(/\{\{[^{}]*\}\}/g, '');
  return t
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/\[https?:\/\/\S+\s+([^\]]+)\]/g, '$1')
    .replace(/'{2,}/g, '')
    .replace(/<br\s*\/?>/gi, '; ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}

const EWAR_WORDS = [
  [/tracking/i, 'tracking'], [/guidance/i, 'guidance'], [/scram/i, 'scram'], [/(?<!tracking |guidance )disrupt|\bpoint\b|warp/i, 'disrupt'], [/\bweb/i, 'web'], [/\bjam|\becm\b/i, 'ecm'], [/damp/i, 'damp'],
  [/paint|\btp\b/i, 'paint'], [/neut|\bnos\b|energy/i, 'neut'],
];
function ewarOf(text) {
  const out = [];
  for (const [re, k] of EWAR_WORDS) if (re.test(text)) out.push(k);
  return out;
}

async function factionTemplate(name) {
  const d = await api({ action: 'query', prop: 'revisions', rvprop: 'content|ids', rvslots: 'main', titles: name });
  const p = d.query.pages[0];
  const text = p.revisions[0].slots.main.content;
  const map = new Map();
  let pending = [];
  for (const line of text.split('\n')) {
    const m = /^\s*\|\s*([^=|#]+?)\s*(?:=\s*(.*))?$/.exec(line);
    if (!m) continue;
    pending.push(m[1].toLowerCase());
    if (m[2] !== undefined) {
      const dmg = damageOf(m[2]);
      for (const k of pending) map.set(k, dmg);
      pending = [];
    }
  }
  return { map, revid: p.revisions[0].revid, title: name };
}

// ---------- read everything

const byTitle = new Map();
for (const [cat, category] of CATEGORIES) {
  for (const t of await members(cat)) if (!byTitle.has(t)) byTitle.set(t, category);
  console.log(`${cat}: ${byTitle.size} pages so far`);
}
const titles = [...byTitle.keys()].sort();
const texts = await pages(titles);
const dealT = await factionTemplate('Template:Damage to deal');
const resistT = await factionTemplate('Template:Damage to resist');

const sdeResp = await fetch(`${SDE}missions.jsonl`);
if (!sdeResp.ok) throw new Error(`SDE missions: HTTP ${sdeResp.status}`);
const sdeHead = await fetch(`${SDE}missions.jsonl`, { method: 'HEAD', redirect: 'manual' });
const sdeBuild = /tranquility\/([^/]+)\//.exec(sdeHead.headers.get('location') ?? '')?.[1];
if (!sdeBuild) throw new Error('SDE build is unknown');
const localized = new Map();
for (const line of (await sdeResp.text()).split('\n').filter(Boolean)) {
  const m = JSON.parse(line);
  const en = m.name?.en?.trim();
  if (en && !localized.has(en)) localized.set(en, Object.fromEntries(Object.entries(m.name).filter(([k, v]) => k !== 'en' && v && v !== en)));
}

const KNOWN_FACTIONS = new Set([...dealT.map.keys(), ...resistT.map.keys()]);
const SOURCES = [
  {
    id: 'eveuni', title: 'EVE University Wiki contributors', url: WIKI, retrieved: today, revision: null, kind: 'community',
    license: 'CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/). Змінено: структуровано й скорочено.',
  },
  {
    id: 'sde', title: 'EVE Static Data Export (CCP): локалізовані назви місій', url: 'https://developers.eveonline.com/static-data', retrieved: today, revision: sdeBuild, kind: 'canonical',
    license: '© CCP hf. Використано за CCP Developer License.',
  },
  {
    id: 'ccp-alpha', title: 'CCP Support: Alpha and Omega Clone', url: 'https://support.eveonline.com/hc/en-us/articles/213020969-Alpha-and-Omega-Clone', retrieved: today, revision: null, kind: 'canonical',
    license: '© CCP hf.',
  },
];

const missions = [];
const ids = new Set();
const stats = { pages: titles.length, indexPages: 0, noTemplate: 0, kept: 0, damageFromPage: 0, damageFromFaction: 0, localized: 0, conflicts: 0 };
for (const title of titles) {
  const page = texts.get(title);
  if (!page || /^#redirect/i.test(page.text)) continue;
  const category = byTitle.get(title);
  const details = templateCalls(page.text, 'Missiondetails')[0];
  // Index pages ("Anomic missions", "Distribution mission reports") sit in the same categories.
  if (!details && !/\{\{\s*NPCTableRow/i.test(page.text) && /\bmissions\b|mission reports?\b/i.test(title)) { stats.indexPages++; continue; }
  if (!details) stats.noTemplate++;
  const a = details ? args(details.body).named : {};

  // Title: "Name (1 of 3) (Faction) (Level 4)".
  let base = title;
  let titleLevel = null, variant = null;
  const lv = /\s*\(Level (\d)\)\s*$/i.exec(base);
  if (lv) { titleLevel = Number(lv[1]); base = base.slice(0, lv.index); }
  const fv = /\s*\(([^()]+)\)\s*$/.exec(base);
  if (fv && KNOWN_FACTIONS.has(fv[1].toLowerCase())) { variant = fv[1]; base = base.slice(0, fv.index); }
  const fieldLevel = /^\s*(\d)\b/.exec(plain(a.level ?? ''))?.[1];
  const level = titleLevel ?? (fieldLevel ? Number(fieldLevel) : null);
  const limitations = [];
  let verification = 'sourced';
  if (titleLevel && fieldLevel && Number(fieldLevel) !== titleLevel) {
    verification = 'conflict';
    stats.conflicts++;
    limitations.push(`Рівень у назві сторінки (${titleLevel}) і в картці (${fieldLevel}) різний.`);
  }

  const factions = [a.faction, a.faction1, a.faction2, a.faction3, a.faction4].map(plain).filter(Boolean);
  const enemies = [...new Set(factions.flatMap((f) => f.split(/\s*(?:,|\/|&| and )\s*/)).filter(Boolean))].slice(0, 8);
  const fromPage = (k) => [a[k], a[`${k}1`], a[`${k}2`], a[`${k}3`], a[`${k}4`]].map(damageOf).filter(Boolean).flat();
  let deal = fromPage('damagetodeal'), resist = fromPage('damagetoresist');
  let damageNote = null;
  if (deal.length || resist.length) stats.damageFromPage++;
  const fromFaction = (t) => enemies.map((e) => t.map.get(e.toLowerCase())).filter(Boolean).flat();
  if (!deal.length && enemies.length) { deal = fromFaction(dealT); if (deal.length) damageNote = 'faction'; }
  if (!resist.length && enemies.length) { resist = fromFaction(resistT); if (resist.length) damageNote = 'faction'; }
  if (damageNote) {
    stats.damageFromFaction++;
    limitations.push('Типи шкоди взято з типових для фракції (шаблони вікі «Damage to deal» і «Damage to resist»), а не з опису цієї місії.');
  }

  // Pockets and NPC groups.
  const pockets = [];
  let ewarFound = [];
  let hasTable = false;
  const headingRe = /^(={2,4})\s*(.+?)\s*\1\s*$/gm;
  const sections = [];
  let hm, last = { title: '', start: 0 };
  while ((hm = headingRe.exec(page.text))) { sections.push({ ...last, end: hm.index }); last = { title: plain(hm[2]), start: hm.index + hm[0].length }; }
  sections.push({ ...last, end: page.text.length });
  let blitz = null;
  for (const s of sections) {
    const body = page.text.slice(s.start, s.end);
    if (/blitz/i.test(s.title) && !blitz) blitz = plain(body).slice(0, 600) || null;
    const notes = [];
    for (const c of [...templateCalls(body, 'NPCTableHead'), ...templateCalls(body, 'NPCTableRow')].sort((x, y) => x.start - y.start)) {
      const { named, positional } = args(c.body);
      if (/^\s*NPCTableHead/i.test(c.body)) { const h = plain(positional[0] ?? ''); if (h) notes.push(`▸ ${h}`); continue; }
      hasTable = true;
      const [cls, count, names] = positional.map(plain);
      const ew = [named.ewar, named.ewar2, named.ewar3].map(plain).filter(Boolean);
      ewarFound.push(...ewarOf(ew.join(' ')));
      // point= marks warp disruption; its value is often just "yes".
      const point = plain(named.point ?? '');
      if (point) {
        const k = /scram/i.test(point) ? 'scram' : 'disrupt';
        ewarFound.push(k);
        ew.push(k === 'scram' ? 'Warp scramble' : 'Warp disrupt');
      }
      const extra = [ew.length ? `EWAR: ${ew.join(', ')}` : '', named.trigger !== undefined ? `тригер${plain(named.trigger) ? `: ${plain(named.trigger)}` : ''}` : '', plain(named.note ?? '')].filter(Boolean);
      notes.push(`${count ? `${count}× ` : ''}${cls || '?'}${names ? `: ${names}` : ''}${extra.length ? ` (${extra.join('; ')})` : ''}`.slice(0, 300));
    }
    if (notes.length) pockets.push({ title: s.title || 'Кишеня', notes: notes.slice(0, 60) });
  }
  const ewarText = [a.ewar, a.webpoint].map(plain).filter(Boolean).join(' ');
  ewarFound.push(...ewarOf(ewarText));
  let ewar = null;
  if (ewarText || hasTable) {
    ewar = [...new Set(ewarFound)];
    if (!ewarText) limitations.push('EWAR зібрано з таблиць NPC вікі: відсутність позначки не гарантує, що EWAR немає.');
  }

  const omegaOnly = level === null ? null : level >= 4;
  const sources = [{ ...SOURCES[0], title: `EVE University Wiki: ${title}`, url: `${WIKI}${encodeURIComponent(title.replace(/ /g, '_')).replace(/%2F/g, '/').replace(/%3A/g, ':')}`, revision: String(page.revid) }];
  const names = localized.get(base.trim()) ?? null;
  if (names) { stats.localized++; sources.push(SOURCES[1]); }
  if (omegaOnly !== null) sources.push(SOURCES[2]);

  const slugOf = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  let id = [slugOf(base), level ? `l${level}` : '', variant ? slugOf(variant) : ''].filter(Boolean).join('-');
  for (let n = 2; ids.has(id); n++) id = `${id.replace(/-\d+$/, '')}-${n}`;
  ids.add(id);
  const shipLimit = plain(a.shipsizelimit ?? '');
  const standing = plain(a.standingloss ?? '');
  missions.push({
    id, name: base.trim(), names: names ?? {}, category, level, variant,
    type: plain(a.type ?? '') || null,
    enemies, damageDealt: resist.length ? [...new Set(resist)] : null, damageToDeal: deal.length ? [...new Set(deal)] : null, ewar,
    objective: plain(a.objective ?? '').slice(0, 600) || null, completion: null,
    pockets: pockets.length ? pockets : null,
    blitz, hazards: [plain(a.extra ?? '')].filter(Boolean).map((x) => x.slice(0, 600)),
    restrictions: standing ? [`Втрата репутації: ${standing}`.slice(0, 400)] : [],
    shipLimits: shipLimit || null, shipSuggestion: plain(a.shipsuggestion ?? '').slice(0, 400) || null,
    omegaOnly,
    reference: { reward: null, bonus: null, lp: null, bounties: null },
    sources, verification, limitations,
    page: { title, revision: page.revid, edited: page.timestamp },
  });
  stats.kept++;
}

const out = {
  format: 1,
  builtAt: new Date().toISOString(),
  license: 'Дані місій: EVE University Wiki contributors, CC BY-SA 4.0, змінено (структуровано й скорочено). Назви місій: © CCP hf. Цей файл поширюється на умовах CC BY-SA 4.0, окремо від ліцензії коду.',
  templates: { deal: { title: dealT.title, revision: dealT.revid }, resist: { title: resistT.title, revision: resistT.revid } },
  stats,
  sources: SOURCES,
  missions,
};
await writeFile(new URL('../public/missions.json', import.meta.url), JSON.stringify(out));
console.log(stats);
