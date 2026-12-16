import { useMemo, useState } from 'react';
import { fmtQty, plural } from '../../core/format';
import { parseItemList, type ParseResult } from '../../core/parseList';
import { batch, cancelBatch, runBatch, scannerText, sde, settingsStore, toast, useAnalyses } from '../../state/app';
import { useStore } from '../../state/store';
import { Empty, ItemSearch, Panel, Progress, Segmented, PageHeader } from '../components';
import { legacySpec, marketSource } from '../ExportDialog';
import { usePageExport } from '../AiExport';
import { ResultsTable } from '../ResultsTable';
import { PERIODS } from '../../core/stats';

const EXAMPLE = 'Hobgoblin II\nHammerhead II\nMultispectrum Shield Hardener II\nDrone Damage Amplifier II\nSisters Core Scanner Probe';
const MAX_ITEMS = 300;

export function ParseReport({ parsed }: { parsed: ParseResult }) {
  return (
    <>
      <p className="dim">
        Розпізнано {parsed.items.length} {plural(parsed.items.length, 'предмет', 'предмети', 'предметів')}
        {parsed.duplicates > 0 && `, об'єднано повторів: ${parsed.duplicates}`}
        {parsed.items.some((i) => i.qty) && `, кількість указано для ${fmtQty(parsed.items.filter((i) => i.qty).length)}`}.
      </p>
      {parsed.unknown.length > 0 && (
        <div className="notice warn">
          <b>Не знайдено на ринку ({parsed.unknown.length}):</b>
          <ul>{parsed.unknown.slice(0, 20).map((u) => <li key={u.line}>рядок {u.line}: {u.text}</li>)}</ul>
          {parsed.unknown.length > 20 && <p>і ще {parsed.unknown.length - 20}</p>}
        </div>
      )}
    </>
  );
}

export function Scanner() {
  const text = useStore(scannerText);
  const b = useStore(batch);
  const settings = useStore(settingsStore);
  const [filter, setFilter] = useState('');
  const [onlyGood, setOnlyGood] = useState(false);
  const analyses = useAnalyses(b.ids);
  const running = b.running && b.owner === 'scanner';
  const list = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return [...analyses.values()].filter((a) => (!q || sde().name(a.typeId).toLowerCase().includes(q)) && (!onlyGood || a.rec.worthwhile));
  }, [analyses, filter, onlyGood]);
  usePageExport(list.length ? legacySpec(marketSource(list), { id: 'market-scanner', title: 'Сканер списку предметів' }, "Проаналізуй ці ринкові можливості NEXORA. Перевір розрахунки прибутку й комісій, оціни ліквідність входу й виходу, ризики маніпуляцій і тонкого ринку, і скажи, які позиції варто брати з урахуванням капіталу, а які ні.") : null);

  const scan = () => {
    const parsed = parseItemList(text, (n) => sde().find(n));
    if (parsed.items.length > MAX_ITEMS) {
      toast(`За раз можна аналізувати до ${MAX_ITEMS} предметів, у списку ${parsed.items.length}.`, 'error');
      return;
    }
    if (parsed.items.length === 0) {
      batch.set((x) => ({ ...x, parsed, ids: [] }));
      toast('У списку немає відомих предметів', 'error');
      return;
    }
    void runBatch(parsed.items.map((i) => i.type.id), 'scanner', parsed);
  };

  return (
    <>
      <PageHeader icon="scanner" title="Сканер ринку" lead="Перевірте свій список предметів: ціни, маржа й ліквідність на вашій станції." />
      <div className="split">
        <Panel title="Список предметів" side={<button type="button" className="link" onClick={() => scannerText.set(EXAMPLE)}>Вставити приклад</button>}>
          <textarea
            className="scan-input"
            aria-label="Список предметів, по одному в рядку"
            placeholder={'Hammerhead II\nHobgoblin II 50\n10x Cap Booster 800'}
            rows={9}
            spellCheck={false}
            value={text}
            onChange={(e) => scannerText.set(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && scan()}
          />
          <ItemSearch placeholder="Додати предмет за назвою" onPick={(t) => scannerText.set((x) => (x.trim() ? `${x.trimEnd()}\n${t.name}` : t.name))} />
          <div className="row">
            <button type="button" className="btn primary" disabled={!text.trim() || running} onClick={scan}>Сканувати ринок</button>
            {running && <button type="button" className="btn" onClick={cancelBatch}>Зупинити</button>}
            <button type="button" className="btn ghost" disabled={!text} onClick={() => scannerText.set('')}>Очистити</button>
          </div>
        </Panel>
        <Panel title="Перебіг">
          {running && <Progress done={b.done} total={b.total} label={`Оброблено ${b.done} з ${b.total}`} />}
          {b.parsed ? <ParseReport parsed={b.parsed} /> : (
            <div className="dim">
              <p>Підходять списки з інвентарю, контрактів, Multibuy і фітингів. Регістр не важливий, кількість необов'язкова.</p>
              <p>Ctrl+Enter запускає сканування.</p>
            </div>
          )}
          {b.owner === 'scanner' && b.errors.length > 0 && (
            <div className="notice danger">
              <b>Не вдалося отримати ({b.errors.length}):</b>
              <ul>{b.errors.map((e) => <li key={e.id}>{sde().name(e.id)}: {e.text}</li>)}</ul>
              <button type="button" className="btn small" disabled={running} onClick={() => void runBatch(b.ids, 'scanner', b.parsed ?? undefined)}>Повторити</button>
            </div>
          )}
        </Panel>
      </div>
      <Panel
        title={`Результати${list.length ? ` (${list.length})` : ''}`}
      >
        <div className="toolbar">
          <input type="search" aria-label="Фільтр за назвою" placeholder="Фільтр за назвою" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <label className="check"><input type="checkbox" checked={onlyGood} onChange={(e) => setOnlyGood(e.target.checked)} /> Лише з маржею понад мінімум</label>
          <Segmented label="Період історії" value={settings.period} options={PERIODS.map((p) => [p, `${p} днів`] as const)} onChange={(period) => settingsStore.set((s) => ({ ...s, period }))} />
        </div>
        {list.length ? <ResultsTable list={list} /> : <Empty icon="scanner" title={analyses.size ? undefined : 'Результатів ще немає'}>{analyses.size ? 'Жоден предмет не пройшов фільтр.' : <p>Вставте список предметів ліворуч або натисніть «Вставити приклад», потім «Сканувати ринок».</p>}</Empty>}
      </Panel>
    </>
  );
}
