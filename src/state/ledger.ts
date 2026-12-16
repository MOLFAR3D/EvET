// The financial engine (core/ledger.ts) for a character, built once per change of its inputs and
// shared by the finance page, the capital breakdown, the AI export and the Neural Link snapshot.

import type { CharacterData } from '../core/capsuleer';
import { buildLedger, reconcileInventory, type InventoryRow, type Ledger } from '../core/ledger';
import { itemClassOf } from '../core/pilotData';
import { clock, journalStore, ledgerNotesStore, operationStore, tradeSettingsStore } from './app';
import { costMethodStore } from './capsuleer';
import { pilotDataStore } from './pilot';
import { useStore } from './store';

export interface CharacterLedger { ledger: Ledger; inventory: InventoryRow[] }

const cache = new WeakMap<object, { key: unknown[]; value: CharacterLedger }>();

export function ledgerOf(data: CharacterData | null | undefined): CharacterLedger | null {
  if (!data?.transactions || !data.journal) return null;
  const pilot = pilotDataStore.get();
  const experiments = journalStore.get();
  const notes = ledgerNotesStore.get();
  const method = costMethodStore.get();
  const rate = tradeSettingsStore.get().fees.salesTax;
  const operations = operationStore.get();
  const key = [data.transactions, data.journal, data.orders, data.orderHistory, data.assets, experiments, notes, method, rate, pilot, operations];
  const hit = cache.get(data);
  if (hit && hit.key.every((k, i) => k === key[i])) return hit.value;
  const orders = [...(data.orders?.value ?? []), ...(data.orderHistory?.value ?? [])];
  const ledger = buildLedger({
    transactions: data.transactions.value, journal: data.journal.value, orders, experiments, notes, method, salesTaxRate: rate, item: itemClassOf(pilot), now: clock.get(),
    operations, assets: data.assets?.value ?? null,
  });
  const value = { ledger, inventory: reconcileInventory(ledger, data.assets?.value ?? null, data.orders?.value ?? [], notes) };
  cache.set(data, { key, value });
  return value;
}

/** The same, re-rendering when any input changes. */
export function useLedger(data: CharacterData | null | undefined): CharacterLedger | null {
  useStore(pilotDataStore);
  useStore(journalStore);
  useStore(ledgerNotesStore);
  useStore(operationStore);
  useStore(costMethodStore);
  useStore(tradeSettingsStore);
  return ledgerOf(data);
}
