import { useEffect, useMemo, useState } from 'react';
import { FILE_PREFIX } from '../core/brand';
import { buildReport, reportCsv, reportJson, reportMarkdown, type ReportInput } from '../core/report';
import { reportCharacter } from '../state/capsuleer';
import { createStore, localStore, useStore } from '../state/store';
import { CopyButton, Dialog, download, fileStamp } from './components';

/** Hide the character's name in exports. Kept on this device. */
export const anonymizeStore = localStore<boolean>('nexora.exportAnonymize', (v) => v === true);

export interface ExportSpec {
  /** Part of the file name. */
  file: string;
  /** The exact values the page shows now. Null when there is nothing to export yet. */
  build: () => Omit<ReportInput, 'character'> | null;
  /** Ready CSV of a page that has its own table format. */
  csv?: () => string;
  /** Leave the character out: the page does not use it. */
  noCharacter?: boolean;
}

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** «Експорт для ШІ»: the same place and the same choices on every analytical page. Everything stays local. */
export function AiExport({ spec, disabled, className = 'btn' }: { spec: ExportSpec; disabled?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const anonymize = useStore(anonymizeStore);
  const make = () => {
    const input = spec.build();
    if (!input) return null;
    return buildReport({ ...input, character: spec.noCharacter ? null : reportCharacter() }, { now: Date.now(), timezone: zone(), anonymize });
  };
  const report = open ? make() : null;
  const name = (ext: string) => `${FILE_PREFIX}-${spec.file}-${fileStamp()}.${ext}`;
  const csv = report ? (spec.csv ? spec.csv() : reportCsv(report)) : null;
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => setOpen(true)} aria-label="Експорт для ШІ" title="Звіт сторінки для ChatGPT, Claude чи Gemini"><span className="desktop-only">Експорт для </span>ШІ</button>
      {open && (
        <Dialog title="Експорт для ШІ" onClose={() => setOpen(false)}>
          {!report ? <p>Поки нема чого експортувати: спершу отримайте результат на сторінці.</p> : (
            <>
              <p>
                Звіт містить усе, що бачите на сторінці: параметри, навички, ціни з часом отримання, припущення, попередження й результати, з позначкою, звідки кожне значення.
                Його можна завантажити в ChatGPT, Claude чи Gemini. NEXORA нічого нікуди не надсилає: файл створюється на пристрої, токенів входу в ньому немає.
              </p>
              <label className="check"><input type="checkbox" checked={anonymize} onChange={(e) => anonymizeStore.set(e.target.checked)} /> Приховати ім'я персонажа</label>
              <div className="export-list">
                <CopyButton text={() => reportMarkdown(make()!)} className="primary">Скопіювати звіт</CopyButton><span>Markdown, щоб вставити в розмову</span>
                <button type="button" className="btn" onClick={() => download(name('md'), reportMarkdown(report), 'text/markdown')}>Звіт Markdown</button><span>головний формат: читається і людиною, і ШІ</span>
                <button type="button" className="btn" onClick={() => download(name('json'), reportJson(report), 'application/json')}>Дані JSON</button><span>структура зі схемою {report.schema} v{report.schemaVersion}, для програм</span>
                {csv && <><button type="button" className="btn" onClick={() => download(name('csv'), csv, 'text/csv')}>Таблиця CSV</button><span>лише таблиці, без пояснень: доповнення до звіту</span></>}
              </div>
            </>
          )}
        </Dialog>
      )}
    </>
  );
}

// ---------- one place for the button on every page

/** The page on screen hands its export here; the button in the top bar reads it. Only the latest page owns the slot. */
const slot: { owner: symbol | null; spec: ExportSpec | null } = { owner: null, spec: null };
interface SlotView { file: string; csv: boolean; noCharacter: boolean }
export const pageExportStore = createStore<SlotView | null>(null);

const view = (s: ExportSpec | null): SlotView | null => (s ? { file: s.file, csv: !!s.csv, noCharacter: !!s.noCharacter } : null);
const same = (a: SlotView | null, b: SlotView | null) => a === b || (!!a && !!b && a.file === b.file && a.csv === b.csv && a.noCharacter === b.noCharacter);

/**
 * Registers the export of the page being shown. The spec is replaced on every render, so the report is built
 * from the same values the page has just drawn, never from a separate calculation.
 */
export function usePageExport(spec: ExportSpec | null) {
  const id = useMemo(() => Symbol('export'), []);
  useEffect(() => {
    slot.owner = id;
    slot.spec = spec;
    const v = view(spec);
    if (!same(pageExportStore.get(), v)) pageExportStore.set(v);
  });
  useEffect(() => () => {
    if (slot.owner !== id) return;
    slot.owner = null;
    slot.spec = null;
    pageExportStore.set(null);
  }, [id]);
}

/** «Експорт для ШІ» in the top bar: shown when the page on screen has something to export. */
export function PageExport() {
  const v = useStore(pageExportStore);
  if (!v) return null;
  return (
    <AiExport className="btn small ai-export" spec={{
      file: v.file, noCharacter: v.noCharacter,
      build: () => slot.spec?.build() ?? null,
      ...(v.csv ? { csv: () => slot.spec?.csv?.() ?? '' } : {}),
    }} />
  );
}

/** For pages that compute their result deep inside: render this where the values exist. */
export function RegisterExport({ spec }: { spec: ExportSpec | null }) {
  usePageExport(spec);
  return null;
}
