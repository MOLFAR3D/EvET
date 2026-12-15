import type { Analysis } from '../core/analyze';
import type { BasketItem } from '../core/basket';
import { FILE_PREFIX } from '../core/brand';
import { ASSUMPTIONS, LIMITATIONS, analysisCsv, analysisMd, analysisRecord, basketCsv, basketMd, basketRecord, contextRecord, journalCsv, journalMd, journalRecord, type ExportContext } from '../core/exports';
import type { Experiment } from '../core/journal';
import type { PlannedOrder } from '../core/orderGen';
import { basketStore, currentHub, getAnalysis, journalStore, queueStore, sde, tradeSettingsStore } from '../state/app';
import { fact } from '../core/report';
import type { ExportSpec } from './AiExport';

export interface ExportSource {
  file: string;
  json: () => unknown;
  csv: () => string;
  md: () => string;
}

const context = (): ExportContext => ({ settings: tradeSettingsStore.get(), hub: currentHub(), now: Date.now() });
const basketAnalyses = (items: BasketItem[]) => new Map(items.flatMap((i) => {
  const a = getAnalysis(i.typeId);
  return a ? [[i.typeId, a] as const] : [];
}));

export function marketSource(list: Analysis[]): ExportSource {
  const rows = () => list.map((a) => ({ name: sde().name(a.typeId), a }));
  const s = () => tradeSettingsStore.get();
  return {
    file: `${FILE_PREFIX}-market`,
    json: () => ({ ...contextRecord(context()), items: rows().map((r) => analysisRecord(r.a, r.name, s())), basket: basketRecord(basketStore.get(), basketAnalyses(basketStore.get()), s()) }),
    csv: () => analysisCsv(rows(), s()),
    md: () => analysisMd(rows(), context()),
  };
}

export function planSource(items: BasketItem[], queue: PlannedOrder[] = queueStore.get()): ExportSource {
  const s = () => tradeSettingsStore.get();
  return {
    file: `${FILE_PREFIX}-plan`,
    json: () => {
      const analyses = basketAnalyses(items);
      return {
        ...contextRecord(context()), basket: basketRecord(items, analyses, s()), orders: queue,
        market: { ...contextRecord(context()).market, items: [...analyses].map(([id, a]) => analysisRecord(a, sde().name(id), s())) },
        journal: journalRecord(journalStore.get()).summary,
      };
    },
    csv: () => basketCsv(items, s()),
    md: () => basketMd(items, basketAnalyses(items), context()),
  };
}

export function journalSource(list: Experiment[]): ExportSource {
  return { file: `${FILE_PREFIX}-journal`, json: () => ({ ...contextRecord(context()), journal: journalRecord(list) }), csv: () => journalCsv(list), md: () => journalMd(list, context()) };
}

/**
 * Market, plan and journal reports keep their established format (it is also what Neural Link reads), wrapped into
 * the shared report so every page exports the same way.
 */
export function legacySpec(source: ExportSource, module: { id: string; title: string }, request: string, warnings: string[] = []): ExportSpec {
  return {
    file: module.id,
    csv: () => source.csv(),
    build: () => {
      const hub = currentHub();
      const s = tradeSettingsStore.get();
      return {
        module,
        location: [fact('Ринок', `${hub.name} (${hub.region})`, 'user', undefined, 'історія та обсяг стосуються всього регіону')],
        parameters: [
          fact('Податок з продажу', s.fees.salesTax, 'user', '%'), fact('Брокер купівлі', s.fees.buyBroker, 'user', '%'), fact('Брокер продажу', s.fees.sellBroker, 'user', '%'),
          fact('Капітал (бюджет)', s.budget, 'user', 'ISK', 'введено вручну, не звірено з гаманцем'),
        ],
        sections: [{ title: 'Звіт сторінки', text: source.md().split('\n').map((l) => (l.startsWith('#') ? `##${l}` : l)) }],
        sources: [{ name: 'EVE Swagger Interface (ESI): ринкові ордери (кеш 5 хв) та історія регіону (раз на добу)', url: 'https://esi.evetech.net' }],
        assumptions: ASSUMPTIONS, limitations: LIMITATIONS, warnings, request,
        payload: source.json(),
      };
    },
  };
}
