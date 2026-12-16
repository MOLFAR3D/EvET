import { useMemo, useState } from 'react';
import { ratioIsk } from '../../core/finance';
import { fmtDateTime, fmtPct, fmtQty } from '../../core/format';
import { emptyOperation, jobsToOperations, OPERATION_KINDS, OPERATION_LABELS, operationError, operationResult, summarizeOperations, type Operation, type OperationKind } from '../../core/operations';
import { clock, operationStore, toast } from '../../state/app';
import { activeStore, characterStore } from '../../state/capsuleer';
import { typeName } from '../../state/industry';
import { useStore } from '../../state/store';
import { Badge, Confirm, Dialog, Empty, Isk, NumberInput, Panel, Select, RoiTerm, PageHeader, Metric } from '../components';

const INDUSTRY: ReadonlySet<OperationKind> = new Set(['manufacturing', 'refining', 'planetary', 'research', 'invention', 'reactions', 'logistics']);
const toLocal = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const fromLocal = (s: string) => Date.parse(s) || 0;

/** Activities the player recorded, plus trading days added from the wallet. Results here are realized, not estimates. */
import { usePageExport } from '../AiExport';
import { fact, isk, num } from '../../core/report';

export function Operations() {
  const list = useStore(operationStore);
  const now = useStore(clock);
  const [edit, setEdit] = useState<Operation | null>(null);
  const [drop, setDrop] = useState<Operation | null>(null);
  const [kind, setKind] = useState<OperationKind | 'all'>('all');
  const summary = useMemo(() => summarizeOperations(list), [list]);
  const shown = [...list].filter((o) => kind === 'all' || o.kind === kind).sort((a, b) => b.start - a.start);
  const active = useStore(activeStore);
  const chars = useStore(characterStore);
  const jobs = active ? chars[active]?.jobs : undefined;
  const freshJobs = jobs && active ? jobsToOperations(jobs.value, active, new Set(list.map((o) => o.syncKey)), typeName) : [];
  const addJobs = () => {
    operationStore.set((l) => [...l, ...freshJobs]);
    toast(`Додано промислових робіт: ${freshJobs.length}. Допишіть матеріали й продаж.`);
  };
  usePageExport(list.length ? {
    file: 'operations', noCharacter: false,
    build: () => ({
      module: { id: 'operations', title: 'Журнал операцій' },
      parameters: [fact('Фільтр діяльності', kind === 'all' ? 'усі' : OPERATION_LABELS[kind], 'user'), fact('Записів у звіті', shown.length, 'calculated'), fact('Ще триває', summary.running, 'calculated', undefined, 'не входять у порівняння')],
      sections: [
        { title: 'Що приносить більше за годину', tables: [{ title: 'Порівняння діяльностей (завершені записи)', origin: 'calculated' as const,
          columns: ['Діяльність', 'Записів', 'Годин', 'Чистий результат, ISK', 'ISK за годину', 'Втрати, ISK', 'Увага 0–10', 'Небезпека 0–10', 'Задоволення 0–10'],
          rows: summary.kinds.map((k) => [OPERATION_LABELS[k.kind], k.count, num(k.hours, 1), isk(k.net), isk(k.netPerHour), isk(k.losses), num(k.attention, 1), num(k.danger, 1), num(k.enjoyment, 1)]) }] },
        { title: 'Записи', tables: [{ title: 'Операції', origin: 'user' as const, note: 'Суми й оцінки ввів гравець; позначка ESI означає, що запис створено з синхронізованих даних.',
          columns: ['Початок', 'Кінець', 'Діяльність', 'Що вироблено', 'Корабель', 'Місце', 'Виручка, ISK', 'Витрати, ISK', 'з них матеріали, ISK', 'Комісії, ISK', 'Втрати, ISK', 'Капітал, ISK', 'Чистий, ISK', 'ROI, %', 'За годину, ISK', 'Увага', 'Небезпека', 'Задоволення', 'Джерело', 'Нотатки'],
          rows: shown.map((o) => {
            const r = operationResult(o);
            const roi = o.capital > 0 ? ratioIsk(r.net, o.capital) : null;
            return [new Date(o.start).toISOString(), o.end === null ? 'триває' : new Date(o.end).toISOString(), OPERATION_LABELS[o.kind], o.output, o.ship, o.location, o.grossRevenue, o.expenses, o.materials, o.marketFees, o.losses, o.capital, isk(r.net), roi === null ? null : num(roi * 100, 1), isk(r.netPerHour), o.attention, o.danger, o.enjoyment, o.syncKey ? 'ESI' : 'вручну', o.notes];
          }) }] },
      ],
      sources: [{ name: 'Записи гравця на цьому пристрої; промислові роботи й торгівля частково з ESI персонажа' }],
      methodology: ['Чистий = виручка − витрати − комісії − втрати. За годину = чистий / тривалість. ROI = чистий / капітал.', 'Оцінки уваги, небезпеки й задоволення суб\'єктивні: їх ставить гравець.'],
      limitations: ['Журнал повний лише настільки, наскільки гравець його веде. Записи з ESI знають лише збір за промислову роботу, матеріали й продаж дописує гравець.'],
      request: 'Проаналізуй журнал операцій NEXORA. Порівняй діяльності за ISK за годину, ризиком, увагою й задоволенням, знайди, де записи неповні, і порадь, на що витрачати ігровий час. Записане гравцем відділи від розрахованого.',
      payload: { operations: shown, summary },
    }),
  } : null);
  const save = (o: Operation) => {
    const err = operationError(o);
    if (err) return toast(err, 'error');
    operationStore.set((l) => [...l.filter((x) => x.id !== o.id), o]);
    setEdit(null);
  };
  return (
    <>
      <PageHeader icon="operations" title="Журнал операцій" lead="Ваші вильоти, видобуток, торгівля й виробництво: скільки кожне принесло за годину." actions={<>
        {freshJobs.length > 0 && <button type="button" className="btn" onClick={addJobs} title="Завершені роботи з синхронізованих даних персонажа. Відомий лише збір за роботу.">Додати промислові роботи ({freshJobs.length})</button>}
        <button type="button" className="btn primary" onClick={() => setEdit(emptyOperation('ore', now))}>Додати операцію</button></>} />
      {summary.total.count > 0 && (
        <div className="metrics">
          <Metric icon="net" label="Чистий результат" tone={summary.total.net < 0 ? 'neg' : 'pos'} note={`${summary.total.count} завершених операцій`}><Isk v={summary.total.net} signed /></Metric>
          <Metric icon="bolt" label="За годину в середньому" tone="accent" note={`${summary.total.hours.toFixed(1)} год загалом`}><Isk v={summary.total.netPerHour} signed /></Metric>
          <Metric icon="income" label="Найкраще за годину" note={summary.kinds[0] ? OPERATION_LABELS[summary.kinds[0].kind] : '—'}><Isk v={summary.kinds[0]?.netPerHour ?? null} signed /></Metric>
          {summary.running > 0 && <Metric icon="info" label="Ще триває" note="не входять у порівняння">{summary.running}</Metric>}
        </div>
      )}
      <Panel icon="trading" title="Що приносить більше за годину">
        {summary.kinds.length ? (
          <div className="table-scroll"><table className="grid">
            <thead><tr><th>Діяльність</th><th>Записів</th><th>Годин</th><th>Чистий результат</th><th>ISK за годину</th><th>Втрати</th><th>Увага</th><th>Небезпека</th><th>Задоволення</th></tr></thead>
            <tbody>{summary.kinds.map((k) => (
              <tr key={k.kind}><td>{OPERATION_LABELS[k.kind]}</td><td className="num">{k.count}</td><td className="num">{k.hours.toFixed(1)}</td><td><Isk v={k.net} signed /></td><td><Isk v={k.netPerHour} signed /></td><td><Isk v={k.losses} /></td>
                <td className="num">{k.attention?.toFixed(1) ?? '—'}</td><td className="num">{k.danger?.toFixed(1) ?? '—'}</td><td className="num">{k.enjoyment?.toFixed(1) ?? '—'}</td></tr>
            ))}</tbody>
          </table></div>
        ) : <Empty icon="operations" title="Завершених операцій ще немає" action={<button type="button" className="btn primary" onClick={() => setEdit(emptyOperation('ore', now))}>Додати операцію</button>}><p>Запишіть виліт, видобуток чи торгову угоду: час, витрати й результат. NEXORA порівняє, що вигідніше за годину. Торгові цикли з гаманця можна записати на сторінці «Фінанси».</p></Empty>}
      </Panel>
      <Panel icon="journal" title={`Записи: ${list.length}`} side={<Select label="Діяльність" value={kind} options={[['all', 'Усі'], ...OPERATION_KINDS.map((k) => [k, OPERATION_LABELS[k]] as const)]} onChange={setKind} />}>
        {shown.length ? (
          <ul className="op-feed">{shown.map((o) => {
            const r = operationResult(o);
            const roi = o.capital > 0 ? ratioIsk(r.net, o.capital) : null;
            return (
              <li key={o.id} className="op-row">
                <div className="op-main">
                  <b>{OPERATION_LABELS[o.kind]}{o.output && <span className="dim"> · {o.output}</span>}</b>
                  <small className="dim">{fmtDateTime(o.start)}{[o.ship, o.location].filter(Boolean).length ? ` · ${[o.ship, o.location].filter(Boolean).join(', ')}` : ''}</small>
                  <span>{o.end === null && <Badge tone="info">триває</Badge>}{o.syncKey && <Badge tone="ok" title="Записано з синхронізованого гаманця">ESI</Badge>}</span>
                </div>
                <div className="op-num"><small className="dim">Чистий</small><Isk v={r.net} signed /></div>
                <div className="op-num"><small className="dim">За годину</small><Isk v={r.netPerHour} signed /></div>
                <div className="op-num"><small className="dim"><RoiTerm /></small><span className="num">{roi === null ? '—' : fmtPct(roi * 100)}</span></div>
                <div className="op-actions"><button type="button" className="btn small" onClick={() => setEdit(o)}>Змінити</button><button type="button" className="btn small danger" onClick={() => setDrop(o)}>Видалити</button></div>
              </li>
            );
          })}</ul>
        ) : <Empty icon="operations">{list.length ? 'Записів цієї діяльності немає.' : 'Записів ще немає.'}</Empty>}
      </Panel>
      {edit && <OperationForm op={edit} onSave={save} onClose={() => setEdit(null)} />}
      {drop && (
        <Confirm title="Видалити запис?" confirm="Видалити" danger onClose={() => setDrop(null)} onConfirm={() => operationStore.set((l) => l.filter((x) => x.id !== drop.id))}>
          <p>{OPERATION_LABELS[drop.kind]}, {fmtDateTime(drop.start)}. Відновити можна лише з резервної копії.</p>
        </Confirm>
      )}
    </>
  );
}

function OperationForm({ op, onSave, onClose }: { op: Operation; onSave: (o: Operation) => void; onClose: () => void }) {
  const [o, setO] = useState(op);
  const set = (p: Partial<Operation>) => setO((x) => ({ ...x, ...p }));
  const rating = (k: 'attention' | 'danger' | 'enjoyment', label: string) => (
    <Select label={label} value={o[k] ?? -1} options={[[-1, 'не оцінено'], ...Array.from({ length: 11 }, (_, i) => [i, String(i)] as const)]} onChange={(v) => set({ [k]: v < 0 ? null : v })} />
  );
  const r = operationResult(o);
  return (
    <Dialog title={op.grossRevenue || op.notes ? 'Змінити операцію' : 'Нова операція'} wide onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Відмінити</button><button type="button" className="btn primary" onClick={() => onSave(o)}>Зберегти</button></>}>
      <div className="form-grid">
        <Select label="Діяльність" value={o.kind} options={OPERATION_KINDS.map((k) => [k, OPERATION_LABELS[k]] as const)} onChange={(kind) => set({ kind })} />
        <div className="field"><label>Корабель<input value={o.ship} onChange={(e) => set({ ship: e.target.value.slice(0, 120) })} /></label></div>
        <div className="field"><label>Місце<input value={o.location} onChange={(e) => set({ location: e.target.value.slice(0, 120) })} /></label></div>
        <div className="field"><label>Початок<input type="datetime-local" value={toLocal(o.start)} onChange={(e) => set({ start: fromLocal(e.target.value) })} /></label></div>
        <div className="field"><label>Кінець (порожньо, якщо триває)<input type="datetime-local" value={o.end ? toLocal(o.end) : ''} onChange={(e) => set({ end: e.target.value ? fromLocal(e.target.value) : null })} /></label></div>
        <NumberInput label="Виручка" value={o.grossRevenue} onChange={(v) => set({ grossRevenue: v })} suffix="ISK" />
        <NumberInput label="Витрати" value={o.expenses} onChange={(v) => set({ expenses: v })} suffix="ISK" />
        <NumberInput label="Ринкові комісії й податки" value={o.marketFees} onChange={(v) => set({ marketFees: v })} suffix="ISK" />
        <NumberInput label="Втрати" value={o.losses} onChange={(v) => set({ losses: v })} suffix="ISK" />
        <NumberInput label="Капітал у роботі" value={o.capital} onChange={(v) => set({ capital: v })} suffix="ISK" />
        {INDUSTRY.has(o.kind) && <NumberInput label="З них матеріали" value={o.materials} onChange={(v) => set({ materials: v })} suffix="ISK" />}
        {INDUSTRY.has(o.kind) && <div className="field"><label>Що вироблено<input value={o.output} onChange={(e) => set({ output: e.target.value.slice(0, 300) })} /></label></div>}
        {rating('attention', 'Увага, 0–10')}
        {rating('danger', 'Небезпека, 0–10')}
        {rating('enjoyment', 'Задоволення, 0–10')}
        <div className="field wide"><label>Нотатки<textarea value={o.notes} onChange={(e) => set({ notes: e.target.value.slice(0, 2000) })} /></label></div>
      </div>
      <p className="dim">Чистий результат <Isk v={r.net} signed />{r.hours !== null && <>, {fmtQty(Math.round(r.hours * 10) / 10)} год, <Isk v={r.netPerHour} signed /> за годину</>}. Витрати на матеріали власного видобутку вказуйте за ринковою ціною: вони не безкоштовні.</p>
    </Dialog>
  );
}
