import { useState } from 'react';
import type { Analysis } from '../core/analyze';
import type { BasketItem } from '../core/basket';
import { FILE_PREFIX } from '../core/brand';
import { analysisCsv, analysisMd, analysisRecord, basketCsv, basketMd, basketRecord, contextRecord, journalCsv, journalMd, journalRecord, type ExportContext } from '../core/exports';
import type { Experiment } from '../core/journal';
import type { PlannedOrder } from '../core/orderGen';
import { basketStore, currentHub, getAnalysis, journalStore, queueStore, sde, settingsStore } from '../state/app';
import { CopyButton, Dialog, download, fileStamp } from './components';

export interface ExportSource {
  file: string;
  json: () => unknown;
  csv: () => string;
  md: () => string;
}

const context = (): ExportContext => ({ settings: settingsStore.get(), hub: currentHub(), now: Date.now() });
const basketAnalyses = (items: BasketItem[]) => new Map(items.flatMap((i) => {
  const a = getAnalysis(i.typeId);
  return a ? [[i.typeId, a] as const] : [];
}));

export function marketSource(list: Analysis[]): ExportSource {
  const rows = () => list.map((a) => ({ name: sde().name(a.typeId), a }));
  const s = () => settingsStore.get();
  return {
    file: `${FILE_PREFIX}-market`,
    json: () => ({ ...contextRecord(context()), items: rows().map((r) => analysisRecord(r.a, r.name, s())), basket: basketRecord(basketStore.get(), basketAnalyses(basketStore.get()), s()) }),
    csv: () => analysisCsv(rows(), s()),
    md: () => analysisMd(rows(), context()),
  };
}

export function planSource(items: BasketItem[], queue: PlannedOrder[] = queueStore.get()): ExportSource {
  const s = () => settingsStore.get();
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

export function ExportButton({ label, source, disabled, className = 'btn' }: { label: string; source: () => ExportSource; disabled?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const s = open ? source() : null;
  const save = (ext: string, text: string, type: string) => download(`${s!.file}-${fileStamp()}.${ext}`, text, type);
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => setOpen(true)}>{label}</button>
      {s && (
        <Dialog title={label} onClose={() => setOpen(false)}>
          <p>Файл або звіт можна передати ChatGPT чи Claude. Він містить ціни, історію, оцінки, ризики, припущення й обмеження даних. Дані нікуди не надсилаються, поки ви самі їх не передасте.</p>
          <div className="export-list">
            <CopyButton text={() => s.md()} className="primary">Скопіювати звіт</CopyButton><span>Markdown, щоб вставити в розмову</span>
            <button type="button" className="btn" onClick={() => save('md', s.md(), 'text/markdown')}>Звіт Markdown</button><span>той самий звіт файлом</span>
            <button type="button" className="btn" onClick={() => save('json', JSON.stringify(s.json(), null, 2), 'application/json')}>Дані JSON</button><span>найповніша версія для перевірки розрахунків</span>
            <button type="button" className="btn" onClick={() => save('csv', s.csv(), 'text/csv')}>Таблиця CSV</button><span>для електронних таблиць: кома між колонками, крапка в дробах</span>
          </div>
        </Dialog>
      )}
    </>
  );
}
