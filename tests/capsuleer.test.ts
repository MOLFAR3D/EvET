// Fixtures here are made up for the tests and never shipped. They follow the ESI shapes from openapi.json.
import { describe, expect, it } from 'vitest';
import { buildAssetTree, totalOf } from '../src/core/assets';
import { readAccounts, readCharacterData, readJournal, readOrders, readTransactions, type CharOrder, type WalletEntry, type WalletTransaction } from '../src/core/capsuleer';
import { lineValue, prorate } from '../src/core/finance';
import { omegaProgress, plexInAssets, readGoal, savingRate } from '../src/core/omega';
import { competitionFor, summarizePortfolio, viewOrder } from '../src/core/portfolio';
import { realizedBetween, reconcile } from '../src/core/reconcile';
import { authorizeUrl, base64url, groupsOf, readClaims, scopesFor, SCOPE_GROUPS } from '../src/core/sso';
import { flowKind, periodRange, refTypeLabel, summarizeWallet } from '../src/core/wallet';
import { beginLogin, finishLogin, pkcePair, refreshTokens, revokeToken, verifyAccessToken, forgetJwks } from '../src/data/sso';
import type { EsiOrder } from '../src/core/types';

const FEES = { salesTax: 4.5, buyBroker: 3, sellBroker: 3, relistDiscount: 50 } as never;
const CLIENT = '0123456789abcdef0123456789abcdef';
const T0 = Date.UTC(2026, 11, 1);

describe('scopes', () => {
  it('asks only for read scopes of chosen groups', () => {
    expect(scopesFor(['wallet', 'market'])).toEqual(['esi-markets.read_character_orders.v1', 'esi-wallet.read_character_wallet.v1']);
    expect(scopesFor(['nope'])).toEqual([]);
    for (const g of SCOPE_GROUPS) for (const s of g.scopes) expect(s).toMatch(/\.read_|manage_planets/);
    expect(groupsOf(scopesFor(['skills', 'assets']))).toEqual(['skills', 'assets']);
  });
  it('builds the authorize address with PKCE and refuses unknown scopes', () => {
    const u = new URL(authorizeUrl({ clientId: CLIENT, redirectUri: 'https://molfar3d.github.io/EvET/', scopes: scopesFor(['wallet']), state: 's1', challenge: 'c1' }));
    expect(u.origin + u.pathname).toBe('https://login.eveonline.com/v2/oauth/authorize');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('scope')).toBe('esi-wallet.read_character_wallet.v1');
    expect(() => authorizeUrl({ clientId: CLIENT, redirectUri: 'x', scopes: ['esi-mail.send_mail.v1'], state: 's', challenge: 'c' })).toThrow();
  });
  it('produces the RFC 7636 challenge', async () => {
    // Appendix B of RFC 7636.
    const bytes = new Uint8Array([116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121]);
    const p = await pkcePair(() => bytes);
    expect(p.verifier).toBe('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
    expect(p.challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
});

describe('token claims', () => {
  const good = { iss: 'https://login.eveonline.com/', aud: [CLIENT, 'EVE Online'], exp: T0 / 1000 + 1200, sub: 'CHARACTER:EVE:2112000001', name: 'Test Pilot', scp: ['esi-wallet.read_character_wallet.v1'], owner: 'abc' };
  it('accepts a good token', () => {
    expect(readClaims(good, CLIENT, T0)).toMatchObject({ characterId: 2112000001, name: 'Test Pilot', scopes: ['esi-wallet.read_character_wallet.v1'] });
    expect(readClaims({ ...good, scp: 'one' }, CLIENT, T0).scopes).toEqual(['one']);
  });
  it('rejects wrong issuer, audience, expiry and subject', () => {
    expect(() => readClaims({ ...good, iss: 'https://evil.example/' }, CLIENT, T0)).toThrow();
    expect(() => readClaims({ ...good, aud: ['other', 'EVE Online'] }, CLIENT, T0)).toThrow();
    expect(() => readClaims({ ...good, exp: T0 / 1000 - 3600 }, CLIENT, T0)).toThrow();
    expect(() => readClaims({ ...good, sub: 'CORPORATION:EVE:1' }, CLIENT, T0)).toThrow();
  });
});

// ---------- SSO round trip against a fake SSO with a real RSA key

async function fakeSso() {
  const pair = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const enc = (o: unknown) => base64url(new TextEncoder().encode(JSON.stringify(o)));
  const sign = async (payload: object, kid = 'JWT-Signature-Key') => {
    const head = `${enc({ alg: 'RS256', kid, typ: 'JWT' })}.${enc(payload)}`;
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(head)));
    return `${head}.${base64url(sig)}`;
  };
  const claims = { iss: 'login.eveonline.com', aud: [CLIENT, 'EVE Online'], exp: T0 / 1000 + 1200, sub: 'CHARACTER:EVE:2112000001', name: 'Test Pilot', scp: ['esi-wallet.read_character_wallet.v1'], owner: 'o1' };
  const calls: { url: string; body: string }[] = [];
  let answer: () => Promise<Response> = async () => new Response(JSON.stringify({ access_token: await sign(claims), refresh_token: 'r-new', expires_in: 1199 }), { status: 200 });
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: String(init?.body ?? '') });
    if (String(url).endsWith('/oauth/jwks')) return new Response(JSON.stringify({ keys: [{ ...jwk, kid: 'JWT-Signature-Key', alg: 'RS256' }] }));
    if (String(url).endsWith('/revoke')) return new Response('', { status: 200 });
    return answer();
  }) as typeof fetch;
  return { sign, claims, calls, fetchFn, setAnswer: (f: () => Promise<Response>) => (answer = f) };
}

class MemoryStore {
  m = new Map<string, string>();
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, v);
  removeItem = (k: string) => void this.m.delete(k);
}

describe('SSO in the browser', () => {
  it('verifies the signature and refuses a forged one', async () => {
    forgetJwks();
    const s = await fakeSso();
    const token = await s.sign(s.claims);
    await expect(verifyAccessToken(token, CLIENT, { fetchFn: s.fetchFn, now: () => T0 })).resolves.toMatchObject({ characterId: 2112000001 });
    const [h, p] = token.split('.');
    const forged = `${h}.${base64url(new TextEncoder().encode(JSON.stringify({ ...s.claims, name: 'Someone Else' })))}.${token.split('.')[2]}`;
    await expect(verifyAccessToken(forged, CLIENT, { fetchFn: s.fetchFn, now: () => T0 })).rejects.toThrow(/Підпис/);
    expect(p).toBeTruthy();
    await expect(verifyAccessToken(await s.sign(s.claims, 'unknown'), CLIENT, { fetchFn: s.fetchFn, now: () => T0 })).rejects.toThrow(/Ключ/);
  });

  it('logs in once per state and never reuses the verifier', async () => {
    forgetJwks();
    const s = await fakeSso();
    const store = new MemoryStore();
    const deps = { fetchFn: s.fetchFn, now: () => T0 };
    const url = new URL(await beginLogin(CLIENT, 'https://molfar3d.github.io/EvET/', scopesFor(['wallet']), store, deps));
    const state = url.searchParams.get('state')!;
    await expect(finishLogin(`?code=abc&state=wrong`, store, deps)).rejects.toThrow(/не відповідає/);
    // The failed attempt removed the pending login, so even the right state no longer works.
    await expect(finishLogin(`?code=abc&state=${state}`, store, deps)).rejects.toThrow();

    const url2 = new URL(await beginLogin(CLIENT, 'https://molfar3d.github.io/EvET/', scopesFor(['wallet']), store, deps));
    const t = await finishLogin(`?code=abc&state=${url2.searchParams.get('state')}`, store, deps);
    expect(t).toMatchObject({ characterId: 2112000001, refreshToken: 'r-new' });
    const body = new URLSearchParams(s.calls.find((c) => c.url.endsWith('/token'))!.body);
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code_verifier')).toBeTruthy();
    expect(body.get('client_secret')).toBeNull();
    expect(store.m.size).toBe(0);
  });

  it('refreshes, reports revoked access and revokes', async () => {
    forgetJwks();
    const s = await fakeSso();
    const deps = { fetchFn: s.fetchFn, now: () => T0 };
    expect((await refreshTokens('r-old', CLIENT, deps)).refreshToken).toBe('r-new');
    expect((await refreshTokens('r-old', CLIENT, deps)).clientId).toBe(CLIENT);
    s.setAnswer(async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }));
    await expect(refreshTokens('r-old', CLIENT, deps)).rejects.toMatchObject({ kind: 'revoked' });
    expect(await revokeToken('r-new', CLIENT, deps)).toBe(true);
    expect(new URLSearchParams(s.calls.at(-1)!.body).get('token')).toBe('r-new');
  });
});

// ---------- wallet

const j = (id: number, day: number, refType: string, amount: number, balance: number | null, extra: Partial<WalletEntry> = {}): WalletEntry =>
  ({ id, date: T0 + day * 86_400_000, refType, amount, balance, description: '', contextId: null, contextType: null, tax: null, ...extra });

describe('wallet summary', () => {
  const entries = [
    j(1, 0, 'market_transaction', -1000, 9000),
    j(2, 0, 'brokers_fee', -30, 8970),
    j(3, 1, 'market_transaction', 1500, 10470),
    j(4, 1, 'transaction_tax', -67.5, 10402.5, { contextId: 501, contextType: 'market_transaction_id' }),
    j(5, 2, 'bounty_prizes', 200.1, 10602.6),
    j(6, 2, 'player_donation', 0.2, 10602.8),
    j(7, 3, 'market_escrow', -400, 10202.8),
  ];
  it('keeps capital moves apart from earnings and costs', () => {
    const s = summarizeWallet(entries, T0, T0 + 10 * 86_400_000, T0);
    expect(s.netCashFlow).toBe(202.8);
    expect(s.operatingIn).toBe(200.1);
    expect(s.operatingOut).toBe(97.5);
    expect(s.marketCosts).toBe(97.5);
    expect(s.balanceStart).toBe(10000);
    expect(s.balanceEnd).toBe(10202.8);
    expect(s.partial).toBe(false);
    expect(s.lines.find((l) => l.kind === 'escrow')?.out).toBe(400);
  });
  it('marks a period the journal does not fully cover', () => {
    expect(summarizeWallet(entries, T0 - 86_400_000, T0 + 86_400_000, T0).partial).toBe(true);
  });
  it('classifies reference types', () => {
    expect(flowKind('market_transaction', -1)).toBe('purchase');
    expect(flowKind('planetary_export_tax', -1)).toBe('planetary');
    // Journal types read as words; unknown ones fall back to their group.
    expect(refTypeLabel('market_transaction', 5)).toBe('Продаж на ринку');
    expect(refTypeLabel('bounty_prizes', 5)).toBe('Нагорода за піратів');
    expect(refTypeLabel('some_new_type', -1)).toBe('Інше');
    expect(flowKind('agent_mission_reward', 5)).toBe('income');
    expect(flowKind('something_new', 5)).toBe('other');
  });
  it('starts today at UTC midnight', () => {
    expect(periodRange('today', Date.UTC(2026, 11, 15, 13, 5))).toEqual({ from: Date.UTC(2026, 11, 15), to: Date.UTC(2026, 11, 15, 13, 5) + 1 });
  });
});

// ---------- reconciliation

const tx = (id: number, day: number, typeId: number, qty: number, unitPrice: number, isBuy: boolean, isPersonal = true): WalletTransaction =>
  ({ id, date: T0 + day * 86_400_000, typeId, qty, unitPrice, isBuy, locationId: 60003760, journalRefId: id * 10, isPersonal });

describe('reconciliation', () => {
  const trades = [tx(1, 0, 34, 100, 10, true), tx(2, 1, 34, 100, 20, true), tx(3, 2, 34, 150, 30, false)];
  const tax = [j(9, 2, 'transaction_tax', -202.5, null, { contextId: 3, contextType: 'market_transaction_id' })];
  it('FIFO matches oldest purchases first, with partial lots', () => {
    const r = reconcile(trades, tax, 'fifo');
    // 100 × 10 + 50 × 20 = 2000 cost; 4500 gross − 202.5 tax.
    expect(r.sales[0]).toMatchObject({ matchedQty: 150, cost: 2000, tax: 202.5, realized: 2297.5 });
    expect(r.types[0]).toMatchObject({ openQty: 50, openCost: 1000 });
  });
  it('weighted average uses the pool price', () => {
    const r = reconcile(trades, tax, 'wac');
    expect(r.sales[0]).toMatchObject({ cost: 2250, realized: 2047.5 });
    expect(r.types[0]).toMatchObject({ openQty: 50, openCost: 750 });
  });
  it('never invents a cost for units without a known purchase', () => {
    const r = reconcile([tx(1, 0, 35, 10, 5, true), tx(2, 1, 35, 30, 8, false)], [], 'fifo');
    expect(r.sales[0]).toMatchObject({ qty: 30, matchedQty: 10, tax: null, cost: 50, realized: prorate(lineValue(8, 30), 10, 30) - 50 });
    expect(r.unmatchedSales).toBe(1);
    expect(r.salesWithoutTax).toBe(1);
    const lone = reconcile([tx(5, 0, 36, 1, 100, false)], [], 'fifo');
    expect(lone.sales[0]!.realized).toBeNull();
    expect(lone.realized).toBe(0);
  });
  it('skips corporation trades and splits by period', () => {
    const r = reconcile([...trades, tx(8, 3, 34, 5, 1, false, false)], tax, 'fifo');
    expect(r.skippedCorporate).toBe(1);
    expect(realizedBetween(r, T0 + 2 * 86_400_000, T0 + 3 * 86_400_000)).toEqual({ realized: 2297.5, sales: 1, unmatched: 0 });
    expect(realizedBetween(r, T0, T0 + 86_400_000).sales).toBe(0);
  });
});

// ---------- live orders

const order = (o: Partial<CharOrder>): CharOrder => ({
  orderId: 1, typeId: 34, isBuy: false, price: 10, volumeTotal: 100, volumeRemain: 60, minVolume: 1, locationId: 60003760, regionId: 10000002,
  range: 'station', issued: T0, durationDays: 90, escrow: null, state: 'open', isCorporation: false, ...o,
});
const mkt = (o: Partial<EsiOrder>): EsiOrder => ({
  order_id: 99, type_id: 34, is_buy_order: false, price: 9, volume_remain: 500, volume_total: 500, min_volume: 1, location_id: 60003760, system_id: 30000142,
  range: 'region', issued: new Date(T0 - 1000).toISOString(), duration: 90, ...o,
});

describe('portfolio', () => {
  it('sees an undercut sell order and ignores own orders', () => {
    const mine = order({});
    const c = competitionFor(mine, [mkt({}), mkt({ order_id: 1, price: 5 }), mkt({ order_id: 3, price: 12 }), mkt({ order_id: 4, price: 8, location_id: 1 })], new Set([1]));
    expect(c).toEqual({ best: 9, aheadVolume: 500, aheadOrders: 1, maybeAhead: 0 });
    const v = viewOrder(mine, T0, c, FEES, 11);
    expect(v.flags).toEqual(expect.arrayContaining(['undercut', 'partial', 'below-cost']));
    expect(v.exposure).toBe(600);
  });
  it('sees an outbid buy order, possible competitors elsewhere and expiry', () => {
    const mine = order({ isBuy: true, price: 10, escrow: 550.5, durationDays: 1 });
    const c = competitionFor(mine, [mkt({ is_buy_order: true, price: 11, location_id: 2 }), mkt({ is_buy_order: true, price: 9 })], new Set());
    expect(c).toMatchObject({ aheadOrders: 0, maybeAhead: 1, best: 9 });
    const v = viewOrder(mine, T0 + 3600_000, c, FEES, null);
    expect(v.flags).toEqual(expect.arrayContaining(['top', 'expiring']));
    expect(v.exposure).toBe(550.5);
    expect(summarizePortfolio([v, viewOrder(order({}), T0, null, FEES, null)])).toMatchObject({ escrow: 550.5, sellValue: 600, exposure: 1150.5 });
  });
});

// ---------- assets

describe('assets', () => {
  const a = (itemId: number, typeId: number, qty: number, locationId: number, extra = {}) =>
    ({ itemId, typeId, qty, locationId, locationType: locationId > 1e9 ? 'item' : 'station', locationFlag: 'Hangar', isSingleton: false, isBpc: false, ...extra });
  it('nests containers, values items and counts what has no price', () => {
    const places = buildAssetTree(
      [a(1e12, 3467, 1, 60003760, { isSingleton: true }), a(1e12 + 1, 34, 1000, 1e12), a(1e12 + 2, 99999, 1, 1e12), a(1e12 + 3, 35, 10, 60008494)],
      (t) => (t === 34 ? { bid: 4, ask: 5 } : t === 35 ? { bid: null, ask: 10 } : null),
      FEES,
    );
    expect(places).toHaveLength(2);
    const jita = places.find((p) => p.locationId === 60003760)!;
    expect(jita.roots[0]!.children).toHaveLength(2);
    expect(jita.total.immediate).toBe(3820); // 4000 − 4.5% tax
    expect(jita.unpriced).toBe(2);
    expect(totalOf(places)).toMatchObject({ immediate: 3820, items: 4, unpriced: 2 });
  });
  it('survives a container that contains itself through broken data', () => {
    const places = buildAssetTree([a(10, 1, 1, 11), a(11, 1, 1, 10), a(12, 1, 1, 60003760)], () => null, FEES);
    expect(places).toHaveLength(1);
  });
});

// ---------- omega

describe('omega goal', () => {
  const hist = [{ time: T0, balance: 1000 }, { time: T0 + 10 * 86_400_000, balance: 6000 }];
  it('needs the PLEX amount from the player', () => {
    const p = omegaProgress(readGoal({}), { plexPrice: 5_000_000, balance: null, tradingBudget: 0, plexInAssets: null, omegaUntil: null }, [], T0);
    expect(p.targetIsk).toBeNull();
    expect(p.missing[0]).toMatch(/PLEX/);
    expect(p.missing.join(' ')).toMatch(/кінця Omega/);
  });
  const x = (o: Partial<Parameters<typeof omegaProgress>[1]> = {}) => ({ plexPrice: 5_000_000, balance: 500_000_000, tradingBudget: 0, plexInAssets: 0, omegaUntil: null, ...o });
  it('counts savings outside the wallet, owned PLEX and the wallet trend', () => {
    const goal = { ...readGoal({}), plexNeeded: 500, plexOwned: 100, saved: 1_000_000_000, savedInWallet: false, useWallet: true, excludeTrading: false };
    const p = omegaProgress(goal, x(), hist, T0 + 10 * 86_400_000);
    expect(p.targetIsk).toBe(2_000_000_000);
    expect(p.renewalCost).toBe(2_500_000_000);
    expect(p.remaining).toBe(500_000_000);
    expect(p.share).toBe(0.75);
    expect(p.dailyRate).toBe(500);
    expect(p.daysLeft).toBe(1_000_000);
    expect(savingRate(hist.slice(0, 1), T0)).toBeNull();
  });
  it('never counts savings in the wallet twice', () => {
    const goal = { ...readGoal({}), plexNeeded: 500, saved: 300_000_000, useWallet: true, excludeTrading: false };
    expect(goal.savedInWallet).toBe(true);
    const p = omegaProgress(goal, x(), [], T0);
    expect(p.available).toBe(500_000_000);
    expect(p.warnings.join(' ')).toMatch(/уже лежать у гаманці/);
    // Without the wallet the savings count, but never more than the balance.
    expect(omegaProgress({ ...goal, useWallet: false, saved: 900_000_000 }, x(), [], T0).available).toBe(500_000_000);
  });
  it('leaves the trading budget out of the wallet', () => {
    const goal = { ...readGoal({}), plexNeeded: 500, useWallet: true };
    expect(goal.excludeTrading).toBe(true);
    expect(omegaProgress(goal, x({ tradingBudget: 200_000_000 }), [], T0).available).toBe(300_000_000);
    expect(omegaProgress(goal, x({ tradingBudget: 900_000_000 }), [], T0).available).toBe(0);
  });
  it('adds PLEX from assets (ESI) to the vault count (typed) and marks the vault unverified', () => {
    const goal = { ...readGoal({}), plexNeeded: 500, plexOwned: 100 };
    const p = omegaProgress(goal, x({ plexInAssets: 50 }), [], T0);
    expect(p.plexToBuy).toBe(350);
    expect(p.warnings.join(' ')).toMatch(/не може це перевірити/);
    expect(plexInAssets([{ typeId: 44992, qty: 30 }, { typeId: 44992, qty: 20 }, { typeId: 34, qty: 5 }])).toBe(50);
    expect(plexInAssets(null)).toBeNull();
  });
  it('counts down to the Omega end date the player typed', () => {
    expect(omegaProgress(readGoal({}), x({ omegaUntil: T0 + 86_400_000 }), [], T0).omegaLeft).toBe(86_400_000);
  });
  it('reads old goals: savings were money in the wallet', () => {
    expect(readGoal({ plexNeeded: 500, saved: 5, useWallet: true })).toMatchObject({ savedInWallet: true, excludeTrading: true });
  });
});

// ---------- stored data

describe('stored character data', () => {
  it('reads accounts and drops broken ones', () => {
    const ok = { characterId: 5, name: 'A', scopes: ['x'], accessToken: 'a', refreshToken: 'r', accessExpires: 1, owner: 'o', addedAt: 1, cloneState: 'omega' };
    expect(readAccounts([ok, { ...ok }, { ...ok, characterId: 6, refreshToken: 1 }, null])).toHaveLength(1);
    expect(readAccounts([{ ...ok, cloneState: 'gold' }])[0]!.cloneState).toBe('unknown');
    // The issuing application is kept so refresh and revoke use it; anything else is dropped.
    expect(readAccounts([{ ...ok, clientId: 'a'.repeat(32) }])[0]!.clientId).toBe('a'.repeat(32));
    expect(readAccounts([{ ...ok, clientId: 'secret' }])[0]!.clientId).toBeUndefined();
    expect(readAccounts([ok])[0]!.clientId).toBeUndefined();
  });
  it('survives a save and load round trip', () => {
    const journal = readJournal([{ id: 1, date: '2026-12-01T00:00:00Z', ref_type: 'bounty_prizes', amount: 10, balance: 20, description: 'x', context_id: 5, context_id_type: 'system_id' }]);
    const transactions = readTransactions([{ transaction_id: 7, date: '2026-12-01T00:00:00Z', type_id: 34, quantity: 3, unit_price: 5.5, is_buy: true, is_personal: true, location_id: 1, journal_ref_id: 2, client_id: 3 }]);
    const orders = readOrders([{ order_id: 8, type_id: 34, is_buy_order: true, price: 5, volume_total: 10, volume_remain: 4, issued: '2026-12-01T00:00:00Z', duration: 90, location_id: 1, region_id: 2, range: 'station', is_corporation: false, escrow: 20 }]);
    const saved = JSON.parse(JSON.stringify({
      characterId: 5,
      journal: { value: journal, fetchedAt: 1 }, transactions: { value: transactions, fetchedAt: 1 }, orders: { value: orders, fetchedAt: 1 },
      skills: { value: { totalSp: 100, unallocatedSp: 0, skills: [{ skillId: 3386, level: 4, active: 4, sp: 50 }] }, fetchedAt: 1 },
      queue: { value: [{ skillId: 3386, level: 5, position: 0, start: 1, finish: 2 }], fetchedAt: 1 },
      balance: { value: 'lots', fetchedAt: 1 },
    }));
    const back = readCharacterData(saved)!;
    expect(back.journal!.value).toEqual(journal);
    expect(back.transactions!.value).toEqual(transactions);
    expect(back.orders!.value).toEqual(orders);
    expect(back.skills!.value.skills[0]).toEqual({ skillId: 3386, level: 4, active: 4, sp: 50 });
    expect(back.queue!.value[0]).toMatchObject({ level: 5 });
    expect(back.balance).toBeUndefined();
  });
});
