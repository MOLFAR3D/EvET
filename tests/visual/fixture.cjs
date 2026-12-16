// Shared fixture for tests/visual/shoot.cjs. Needs Playwright with Chromium (not a project dependency).
const { chromium } = require('playwright');
const SCOPES = ['esi-assets.read_assets.v1','esi-characters.read_blueprints.v1','esi-characters.read_standings.v1','esi-clones.read_clones.v1','esi-clones.read_implants.v1','esi-industry.read_character_jobs.v1','esi-location.read_location.v1','esi-location.read_online.v1','esi-location.read_ship_type.v1','esi-markets.read_character_orders.v1','esi-planets.manage_planets.v1','esi-skills.read_skillqueue.v1','esi-skills.read_skills.v1','esi-universe.read_structures.v1','esi-wallet.read_character_wallet.v1'];
async function setup(p, empty) {
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
  const H = 3600e3, D = 24 * H;
  const tx = (id, t, type, qty, price, buy, jr) => ({ transaction_id: id, date: iso(t), type_id: type, quantity: qty, unit_price: price, is_buy: buy, is_personal: true, location_id: 60003760, client_id: 5, journal_ref_id: jr });
  const txs = [tx(100, now - 9 * D, 31788, 5, 311700, true, 900), tx(101, now - 3 * D, 31788, 20, 21351980.25, true, 901), tx(102, now - 3 * D + 60e3, 31788, 30, 21351980.25, true, 902), tx(103, now - 2 * D, 31788, 30, 23100000.37, false, 903), tx(104, now - 2 * D, 31788, 20, 23100000.37, false, 904), tx(105, now - 5 * D, 40520, 7, 720000000, true, 905), tx(106, now - 4 * H, 34, 10000, 4, true, 906), tx(107, now - 2 * H, 34, 10000, 5, false, 907)];
  const je = txs.map((t) => ({ id: t.journal_ref_id, date: t.date, ref_type: 'market_transaction', amount: (t.is_buy ? -1 : 1) * t.quantity * t.unit_price, description: 'x', context_id: t.transaction_id, context_id_type: 'market_transaction_id' }));
  je.push({ id: 950, date: txs[3].date, ref_type: 'transaction_tax', amount: -38_920_500.63, description: 'tax' });
  je.push({ id: 952, date: iso(now - 3 * D - H), ref_type: 'brokers_fee', amount: -1_281_118.82, description: 'fee' });
  je.push({ id: 953, date: iso(now - 2 * H), ref_type: 'bounty_prizes', amount: 2500000, description: 'bounty' });
  const sk = (id, level, sp) => ({ skill_id: id, trained_skill_level: level, active_skill_level: level, skillpoints_in_skill: sp });
  const skills = { total_sp: 7_412_300, unallocated_sp: 50_000, skills: [sk(3327, 4, 45255), sk(3330, 4, 45255), sk(3328, 3, 8000), sk(3386, 4, 45255), sk(21718, 4, 90510), sk(13278, 4, 90510), sk(3412, 3, 32000), sk(32918, 3, 32000), sk(17940, 3, 40000), sk(3413, 4, 45255), sk(3426, 3, 8000)] };
  const queue = [{ skill_id: 3412, finished_level: 4, queue_position: 0, start_date: iso(now - D), finish_date: iso(now + 2 * D) }, { skill_id: 17940, finished_level: 4, queue_position: 1, start_date: iso(now + 2 * D), finish_date: iso(now + 6 * D) }, { skill_id: 32918, finished_level: 4, queue_position: 2, start_date: iso(now + 6 * D), finish_date: iso(now + 9 * D) }];
  const it = (item_id, type_id, location_id, flag, singleton = true, quantity = 1, ltype = 'item') => ({ item_id, type_id, quantity, location_id, location_flag: flag, location_type: ltype, is_singleton: singleton });
  const assets = [
    it(1, 31788, 60003760, 'Hangar', false, 5, 'station'),
    it(10, 605, 60003760, 'Hangar', true, 1, 'station'), it(11, 22175, 10, 'MedSlot0'), it(12, 22177, 10, 'MedSlot1'), it(13, 17938, 10, 'HiSlot0'),
    it(20, 32880, 60003760, 'Hangar', true, 1, 'station'), it(21, 483, 20, 'HiSlot0'), it(22, 483, 20, 'HiSlot1'),
    it(30, 17478, 60003760, 'Hangar', true, 1, 'station'),
    it(40, 34, 60003760, 'Hangar', false, 125000, 'station'), it(41, 35, 60003760, 'Hangar', false, 40000, 'station'),
  ];
  const names = { 30000142: 'Jita', 60003760: 'Jita IV - Moon 4 - Caldari Navy Assembly Plant', 1000044: 'School of Applied Knowledge', 10000002: 'The Forge' };
  await p.route(/esi\.evetech\.net/, async (r) => {
    const u = new URL(r.request().url());
    const hd = { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', expires: new Date(Date.now() + 60000).toUTCString(), 'last-modified': new Date().toUTCString(), 'x-pages': '1' };
    const P = u.pathname.replace(/^\/(latest|v\d+)/, '');
    let body = '[]';
    const ch = (s) => P.endsWith(s);
    if (empty) body = P === '/status' ? JSON.stringify({ players: 1 }) : ch('/wallet') ? '0' : '[]';
    else if (ch('/wallet/journal')) body = JSON.stringify(je);
    else if (ch('/wallet/transactions')) body = JSON.stringify(txs);
    else if (ch('/wallet')) body = '812000000.47';
    else if (P === '/status') body = JSON.stringify({ players: 21345 });
    else if (ch('/orders/history')) body = JSON.stringify([{ order_id: 1, type_id: 31788, is_buy_order: true, issued: iso(now - 3 * D - H), price: 220700, volume_total: 50, volume_remain: 0, duration: 90, location_id: 60003760, region_id: 10000002, range: 'station', state: 'expired' }]);
    else if (ch('/orders')) body = JSON.stringify([{ order_id: 7, type_id: 31788, is_buy_order: false, issued: iso(now - 5 * H), price: 23500000.5, volume_total: 10, volume_remain: 6, duration: 90, location_id: 60003760, region_id: 10000002, range: 'region', escrow: 0, min_volume: 1 }]);
    else if (ch('/assets/names')) body = JSON.stringify([{ item_id: 10, name: 'Тихий пошук' }, { item_id: 20, name: 'Копачка' }, { item_id: 30, name: 'Ret' }]);
    else if (ch('/assets')) body = JSON.stringify(assets);
    else if (ch('/skillqueue')) body = JSON.stringify(queue);
    else if (ch('/skills')) body = JSON.stringify(skills);
    else if (ch('/attributes')) body = JSON.stringify({ charisma: 19, intelligence: 21, memory: 21, perception: 23, willpower: 20 });
    else if (ch('/implants')) body = '[]';
    else if (ch('/location')) body = JSON.stringify({ solar_system_id: 30000142, station_id: 60003760 });
    else if (ch('/ship')) body = JSON.stringify({ ship_type_id: 605, ship_item_id: 10, ship_name: 'Тихий пошук' });
    else if (ch('/online')) body = JSON.stringify({ online: true, last_login: iso(now - H) });
    else if (ch('/clones')) body = JSON.stringify({ home_location: { location_id: 60003760, location_type: 'station' }, jump_clones: [] });
    else if (ch('/standings')) body = JSON.stringify([{ from_id: 500001, from_type: 'faction', standing: 1.84 }]);
    else if (/\/characters\/\d+$/.test(P)) body = JSON.stringify({ name: 'Fixture Pilot', corporation_id: 1000044, birthday: '2020-01-01T00:00:00Z', security_status: 1.234 });
    else if (/\/corporations\/\d+$/.test(P)) body = JSON.stringify({ name: 'School of Applied Knowledge', ticker: 'SAK' });
    else if (P.replace(/\/$/, '') === '/universe/names') body = JSON.stringify(JSON.parse(r.request().postData() || '[]').filter((i) => names[i]).map((i) => ({ id: i, name: names[i], category: 'station' })));
    else if (ch('/planets') || ch('/blueprints') || ch('/jobs')) body = '[]';
    r.fulfill({ status: 200, headers: hd, body });
  });
  await p.goto('http://localhost:4801/');
  await p.evaluate(async ({ now, SCOPES, empty }) => {
    localStorage.setItem('nexora.boot', JSON.stringify({ mode: 'off', sound: false, fullFor: null }));
    const db = await new Promise((res) => { const q = indexedDB.open('molfar-market-terminal', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => res(q.result); });
    const exp = empty ? [] : [{ id: 'e1', name: 'STATION TRADING #001', createdAt: now - 4 * 864e5, startingCapital: 20000000, notes: '', trades: [{ id: 't1', typeId: 31788, name: 'Small Core Defense Field Extender I', plannedBuy: 220700, plannedSell: 322000, plannedQty: 50, plannedProfit: 4000000, buyMode: 'order', sellMode: 'order', fees: { salesTax: 3.37, broker: 1.5 }, fills: [], txIds: [], cancelled: false, closed: false, notes: '' }] }];
    await new Promise((res) => { const t = db.transaction('kv', 'readwrite'); const s = t.objectStore('kv');
      if (empty) s.delete('nexora.accounts'); else s.put([{ characterId: 90000001, name: 'Fixture Pilot', scopes: SCOPES, accessToken: 'A', accessExpires: Date.now() + 3600e3, refreshToken: 'R', owner: 'o', addedAt: 1, cloneState: 'omega' }], 'nexora.accounts');
      s.put(exp, 'journal'); t.oncomplete = res; });
    if (!empty) localStorage.setItem('nexora.active', '90000001');
  }, { now, SCOPES, empty });
  await p.goto('http://localhost:4801/#/pilot');
  await p.reload();
  await p.waitForTimeout(1500);
  if (!empty) { await p.getByRole('button', { name: /Синхронізувати/ }).first().click().catch(() => console.log('no sync button')); await p.waitForTimeout(4500); }
}
async function shoot(routes, { tag, empty = false, widths = [[1440, 900], [375, 812]], dir = 'shots' }) {
  const fs = require('fs'); fs.mkdirSync(dir, { recursive: true });
  const b = await chromium.launch();
  const report = [];
  for (const [w, h] of widths) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: w > 500 ? 1 : 1 });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(String(e)));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
    await setup(p, empty);
    for (const r of routes) {
      await p.goto('http://localhost:4801/#/' + r); await p.waitForTimeout(1300);
      const ov = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const f = `${dir}/${tag}-${r.replace(/\//g, '-') || 'cc'}-${w}${empty ? '-empty' : ''}.jpg`;
      await p.screenshot({ path: f, fullPage: true, type: 'jpeg', quality: 80 });
      report.push(`${f} ov=${ov}`);
    }
    report.push(`${w}${empty ? ' empty' : ''} errors ${JSON.stringify(errs)}`);
    await ctx.close();
  }
  await b.close();
  console.log(report.join('\n'));
}
module.exports = { setup, shoot };
