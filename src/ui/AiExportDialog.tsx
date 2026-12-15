import { FILE_PREFIX } from '../core/brand';
import { buildReport, reportCsv, reportJson, reportMarkdown } from '../core/report';
import { reportCharacter } from '../state/capsuleer';
import { useStore } from '../state/store';
import { anonymizeStore, type ExportSpec } from './AiExport';
import { CopyButton, Dialog, download, fileStamp } from './components';

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** The dialog with the report: loaded only when the player opens it, so the serializers stay out of the start-up bundle. */
export default function AiExportDialog({ spec, onClose }: { spec: ExportSpec; onClose: () => void }) {
  const anonymize = useStore(anonymizeStore);
  const make = () => {
    const input = spec.build();
    if (!input) return null;
    return buildReport({ ...input, character: spec.noCharacter ? null : reportCharacter() }, { now: Date.now(), timezone: zone(), anonymize });
  };
  const report = make();
  const name = (ext: string) => `${FILE_PREFIX}-${spec.file}-${fileStamp()}.${ext}`;
  const csv = report ? (spec.csv ? spec.csv() : reportCsv(report)) : null;
  return (
    <Dialog title="Експорт для ШІ" onClose={onClose}>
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
  );
}
