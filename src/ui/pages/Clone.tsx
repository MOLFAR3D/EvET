import { useEffect, useMemo, useState } from 'react';
import type { CloneState } from '../../core/capsuleer';
import {
  analyzeQueue, analyzeSkills, cloneOverview, planSp, PLAN_PRESETS, presetTargets, STATUS_HINTS, STATUS_LABELS,
  type PlanResult, type PlanTarget, type SkillAnalysis, type SkillStatus,
} from '../../core/clone';
import { ownedDependents, reconstructFleet } from '../../core/fleet';
import { fmtDateTime, fmtDuration, fmtQty, plural } from '../../core/format';
import type { PilotData } from '../../core/pilotData';
import { clock, sde, toast } from '../../state/app';
import { accountsStore, activeStore, characterStore, setCloneState } from '../../state/capsuleer';
import { cloneSettings, loadPilotData, MAX_PLANS, pilotDataError, pilotDataStore, pilotName, type CloneMode } from '../../state/pilot';
import { useStore } from '../../state/store';
import { OmegaUntilField } from '../OmegaUntil';
import { RegisterExport } from '../AiExport';
import { cloneReport } from '../reports/clone';
import { Badge, Confirm, Empty, ItemSearch, Metric, PageHeader, Panel, Segmented, Select, Stat, cx } from '../components';

const TONE: Record<SkillStatus, 'ok' | 'warn' | 'bad' | 'dim'> = { full: 'ok', partial: 'warn', omega: 'bad', unknown: 'dim' };
const VERDICT: Record<string, [string, 'ok' | 'warn' | 'bad' | 'dim']> = {
  alpha: ['корисно й на Alpha', 'ok'], above: ['вище межі Alpha', 'warn'], omega: ['лише Omega', 'bad'], unknown: ['невідомо', 'dim'],
};
const MODES: readonly (readonly [CloneMode, string])[] = [['capsuleer', 'Капсулір'], ['expert', 'Експерт']];
const STATES: readonly (readonly [CloneState, string])[] = [['unknown', 'Не вказано'], ['omega', 'Omega'], ['alpha', 'Alpha']];
const minutes = (m: number | null) => (m === null ? '—' : m <= 0 ? '0' : fmtDuration(m * 60_000));

export function Clone() {
  const accounts = useStore(accountsStore);
  const active = useStore(activeStore);
  const all = useStore(characterStore);
  const pd = useStore(pilotDataStore);
  const err = useStore(pilotDataError);
  const settings = useStore(cloneSettings);
  const acc = accounts.find((a) => a.characterId === active) ?? null;
  const data = acc ? all[acc.characterId] ?? null : null;
  useEffect(() => { void loadPilotData().catch(() => undefined); }, []);

  const skills = data?.skills;
  const fleet = useMemo(() => (pd && data?.assets ? reconstructFleet(data.assets.value, pd, pilotName, data.assetNames?.value) : []), [pd, data?.assets, data?.assetNames]);
  const rows = useMemo(() => (pd && skills ? analyzeSkills(skills.value.skills, pd, ownedDependents(fleet, pd)) : []), [pd, skills, fleet]);
  const overview = useMemo(() => (skills ? cloneOverview(rows, skills.value.totalSp, skills.value.unallocatedSp) : null), [rows, skills]);

  return (
    <>
      <PageHeader icon="clone" title="Перехід клону" lead="Що зміниться, якщо Omega закінчиться. Очки навичок не зникають: навички вище межі Alpha лише перестають діяти до повернення Omega."
        actions={<Segmented label="Режим сторінки" value={settings.mode} options={MODES} onChange={(mode) => cloneSettings.set((s) => ({ ...s, mode }))} />} />
      {err && <p className="notice danger" role="alert">{err} <button type="button" className="btn small" onClick={() => void loadPilotData().catch(() => undefined)}>Спробувати ще</button></p>}
      {!acc ? <Panel><Empty icon="clone" title="Немає з чим порівнювати" action={<a className="btn primary" href="#/pilot">Підключити персонажа</a>}><p>Щоб показати, що зміниться на Alpha, потрібні навички персонажа з ESI (дозвіл «Навички»).</p></Empty></Panel>
        : !skills ? <Panel><Empty icon="clone" title="Навички ще не синхронізовано" action={<a className="btn primary" href="#/pilot">Синхронізувати на сторінці «Пілот»</a>}><p>Персонаж {acc.name} підключений, але навичок NEXORA ще не бачила. Потрібен дозвіл «Навички».</p></Empty></Panel>
          : !pd || !overview ? <Panel><Empty icon="clone">Завантажуємо дані навичок і кораблів…</Empty></Panel>
            : <CloneBody pd={pd} name={acc.name} characterId={acc.characterId} declared={acc.cloneState} rows={rows} overview={overview} data={data!} expert={settings.mode === 'expert'} omegaUntil={settings.omegaUntil} />}
    </>
  );
}

type Data = NonNullable<ReturnType<typeof characterStore.get>[string]>;

function CloneBody({ pd, name, characterId, declared, rows, overview, data, expert, omegaUntil }: {
  pd: PilotData; name: string; characterId: number; declared: CloneState; rows: SkillAnalysis[]; overview: ReturnType<typeof cloneOverview>; data: Data; expert: boolean; omegaUntil: number | null;
}) {
  const now = useStore(clock);
  const skills = data.skills!;
  const queue = useMemo(() => (data.queue ? analyzeQueue(data.queue.value, skills.value.skills, pd, omegaUntil, now) : null), [data.queue, skills, pd, omegaUntil, now]);
  const [showAll, setShowAll] = useState(false);
  const [plan, setPlan] = useState<{ targets: PlanTarget[]; result: PlanResult } | null>(null);
  const affected = rows.filter((r) => r.status === 'partial' || r.status === 'omega');
  const shown = showAll && expert ? rows : affected;
  const label = (t: PlanTarget) => (t.kind === 'skill' ? `${pd.skills.get(t.id)?.name ?? pilotName(t.id)} ${t.level}` : pilotName(t.id));
  const o = overview;

  return (
    <>
      <RegisterExport spec={{ file: 'clone', build: () => cloneReport({
        declared, omegaUntil, overview: o, skills: rows, queue, plan: plan ? { targets: plan.targets.map(label), result: plan.result } : null,
        skillsAt: skills.fetchedAt, attributesAt: data.attributes?.fetchedAt ?? null, dataBuiltAt: pd.builtAt,
      }) }} />
      <div className="metrics">
        <Metric icon="pilot" label="Усього очок навичок" tone="accent" note={`нерозподілених ${fmtQty(o.unallocatedSp)}`}>{fmtQty(o.totalSp)}</Metric>
        <Metric icon="ok" label="Діятимуть на Alpha" tone="pos" note="очки, що працюють і без Omega">{fmtQty(o.alphaSp)}</Metric>
        <Metric icon="warn" label="Вимкнуться на Alpha" tone={o.inactiveOnAlphaSp ? 'neg' : undefined} note="не втрачаються, повернуться з Omega">{fmtQty(o.inactiveOnAlphaSp)}</Metric>
        <Metric icon="clone" label="Навичок зачепить" tone="amber" note={`${o.counts.partial} ${STATUS_LABELS.partial.toLowerCase()}, ${o.counts.omega} ${STATUS_LABELS.omega.toLowerCase()}`}>{o.counts.partial + o.counts.omega}</Metric>
      </div>
      <div className="split">
        <Panel title="Стан клону" icon="clone" side={<small className="dim">ESI, навички отримано {fmtDateTime(skills.fetchedAt)}</small>}>
          <Segmented label={`Стан клону ${name}`} value={declared} options={STATES} onChange={(v) => setCloneState(characterId, v)} />
          <small className="dim">ESI не повідомляє, Alpha чи Omega. Вкажіть самі.</small>
          {o.looksAlpha && declared !== 'alpha' && <p className="notice warn">Активні рівні {o.inactiveNow} {plural(o.inactiveNow, 'навички', 'навичок', 'навичок')} стоять рівно на межі Alpha. Схоже, на момент синхронізації клон був Alpha. Це ознака, а не факт.</p>}
          <OmegaUntilField id="omega-until" />
        </Panel>
        <Panel title="Що зміниться на Alpha" icon="warn">
          <ul className="consequences">
            <li><b>{o.counts.omega + o.counts.partial ? `${o.counts.omega + o.counts.partial} ${plural(o.counts.omega + o.counts.partial, 'навичка працюватиме', 'навички працюватимуть', 'навичок працюватимуть')} слабше або ніяк` : 'Усі навички діють і на Alpha'}</b><small className="dim">{fmtQty(o.inactiveOnAlphaSp)} SP вимкнуться, але не зникнуть.</small></li>
            {o.totalSp >= o.alphaFreeLimit
              ? <li><b>Навчання зупиниться</b><small className="dim">На Alpha черга працює лише до {fmtQty(o.alphaFreeLimit)} SP, у вас {fmtQty(o.totalSp)}.</small></li>
              : <li><b>Навчання триватиме повільніше</b><small className="dim">Alpha вчиться вдвічі повільніше й лише до {fmtQty(o.alphaFreeLimit)} SP.</small></li>}
            {queue && queue.rows.some((r) => r.verdict !== 'alpha') && <li><b>Частина черги стане марною</b><small className="dim">{queue.rows.filter((r) => r.verdict !== 'alpha').length} з {queue.rows.length} пунктів черги вище межі Alpha.</small></li>}
            {affected.some((r) => r.affects.length) && <li><b>Зачепить ваші кораблі й модулі</b><small className="dim">{[...new Set(affected.flatMap((r) => r.affects))].slice(0, 6).join(', ')}</small></li>}
          </ul>
          <p>
            <Badge tone="ok">{o.counts.full} {STATUS_LABELS.full}</Badge> <Badge tone="warn">{o.counts.partial} {STATUS_LABELS.partial}</Badge>{' '}
            <Badge tone="bad">{o.counts.omega} {STATUS_LABELS.omega}</Badge>{o.counts.unknown > 0 && <> <Badge>{o.counts.unknown} {STATUS_LABELS.unknown}</Badge></>}
          </p>
        </Panel>
      </div>

      <Panel title={showAll && expert ? 'Усі навички' : 'Що вимкнеться на Alpha'} side={expert ? <label className="check"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Усі навички</label> : undefined}>
        {!data.assets && <p className="dim">Синхронізуйте майно, щоб побачити, яких ваших кораблів і модулів це торкнеться.</p>}
        {shown.length ? (
          <div className="table-scroll"><table className="grid">
            <thead><tr><th>Навичка</th>{expert && <th>Група</th>}<th>Вивчено</th><th>На Alpha</th><th>Статус</th>{expert && <th>SP</th>}{expert && <th>SP на Alpha</th>}<th>Що зачепить</th></tr></thead>
            <tbody>{shown.map((r) => (
              <tr key={r.id}>
                <td>{r.name}{r.inactiveNow && <small className="warn" title="Активний рівень нижчий за вивчений на момент синхронізації"> (зараз {r.active})</small>}</td>
                {expert && <td className="dim">{r.group}</td>}
                <td className="num">{r.trained}</td>
                <td className={cx('num', !!r.lost && 'neg')}>{r.afterAlpha ?? '—'}</td>
                <td><Badge tone={TONE[r.status]} title={STATUS_HINTS[r.status]}>{STATUS_LABELS[r.status]}</Badge></td>
                {expert && <td className="num">{fmtQty(r.sp)}</td>}
                {expert && <td className="num">{r.alphaSp === null ? '—' : fmtQty(r.alphaSp)}</td>}
                <td className="dim">{r.affects.length ? r.affects.join(', ') : ''}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <Empty>Жодна вивчена навичка не виходить за межі Alpha.</Empty>}
      </Panel>

      <Panel title="Черга навчання" side={data.queue ? <small className="dim">ESI, отримано {fmtDateTime(data.queue.fetchedAt)}</small> : undefined}>
        {!queue ? <Empty>Чергу ще не синхронізовано.</Empty> : (
          <>
            {queue.advice.map((a) => <p key={a} className="notice">{a}</p>)}
            {queue.rows.length > 0 && (
              <div className="table-scroll short"><table className="grid text2">
                <thead><tr><th>#</th><th>Навичка</th><th>Рівень</th><th>Межа Alpha</th><th>Оцінка</th><th>Завершення</th></tr></thead>
                <tbody>{queue.rows.map((r) => (
                  <tr key={`${r.id}-${r.level}`}>
                    <td className="num">{r.position + 1}</td><td>{r.name}</td><td className="num">{r.level}</td><td className="num">{r.alphaMax ?? '—'}</td>
                    <td><Badge tone={VERDICT[r.verdict]![1]}>{VERDICT[r.verdict]![0]}</Badge></td>
                    <td className={cx(r.afterOmegaEnds && 'warn')}>{r.finish ? fmtDateTime(r.finish) : 'на паузі'}{r.afterOmegaEnds && ' · після кінця Omega'}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
            {expert && queue.alternatives.length > 0 && (
              <details><summary>Alpha-навички тих самих груп, ще не вивчені до межі ({queue.alternatives.length})</summary>
                <ul className="dim">{queue.alternatives.slice(0, 40).map((a) => <li key={a.id}>{a.name}: {a.trained} → {a.alphaMax} <small>({a.group})</small></li>)}</ul>
              </details>
            )}
          </>
        )}
      </Panel>

      <Planner pd={pd} skills={skills.value.skills} unallocated={o.unallocatedSp} attrs={data.attributes?.value ?? null} expert={expert} label={label} onPlan={setPlan} />
    </>
  );
}

function Planner({ pd, skills, unallocated, attrs, expert, label, onPlan }: {
  pd: PilotData; skills: Parameters<typeof planSp>[1]; unallocated: number; attrs: Parameters<typeof planSp>[4]; expert: boolean;
  label: (t: PlanTarget) => string; onPlan: (p: { targets: PlanTarget[]; result: PlanResult } | null) => void;
}) {
  const settings = useStore(cloneSettings);
  const [targets, setTargets] = useState<PlanTarget[]>([]);
  const [planName, setPlanName] = useState('');
  const [drop, setDrop] = useState<string | null>(null);
  const trained = useMemo(() => new Map(skills.map((s) => [s.skillId, s.level])), [skills]);
  const run = (t: readonly PlanTarget[]) => planSp(t, skills, unallocated, pd, attrs, pilotName);
  const result = useMemo(() => (targets.length ? run(targets) : null), [targets, skills, unallocated, pd, attrs]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => onPlan(result ? { targets, result } : null), [result]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = (t: PlanTarget) => setTargets((list) => [...list.filter((x) => !(x.kind === t.kind && x.id === t.id)), t]);
  const usePreset = (key: string) => {
    if (!key) return;
    const p = presetTargets(key, pd, (n) => sde().find(n)?.id ?? null);
    setTargets(p.targets);
    if (p.missing.length) toast(`Не знайдено в даних: ${p.missing.join(', ')}`, 'error');
  };
  const pick = (id: number) => {
    const sk = pd.skills.get(id);
    if (sk) add({ kind: 'skill', id, level: Math.min(5, Math.max(1, (trained.get(id) ?? 0) + 1)) });
    else if (pd.ships.has(id) || pd.items.has(id)) add({ kind: 'type', id });
    else toast(`${pilotName(id)}: для цього предмета не потрібні навички, або його немає в даних кораблів і модулів.`, 'error');
  };
  const save = () => {
    const name = planName.trim() || `План ${settings.plans.length + 1}`;
    cloneSettings.set((s) => ({ ...s, plans: [...s.plans.filter((p) => p.name !== name), { name, targets }].slice(-MAX_PLANS) }));
    setPlanName('');
    toast(`План «${name}» збережено`);
  };
  const compared = useMemo(() => settings.plans.map((p) => ({ p, r: run(p.targets) })), [settings.plans, skills, unallocated, pd, attrs]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Panel title="Планувальник вільних SP" side={<small className="dim">нерозподілених: {fmtQty(unallocated)}</small>}>
      <p className="dim">Виберіть, що хочете вміти: навичку, корабель або модуль. NEXORA додасть усі передумови й покаже, скільки SP треба і чи працюватиме це на Alpha. Пресети нижче лише стартова точка, змінюйте їх як завгодно.</p>
      <div className="row">
        <Select label="Пресет" value="" options={[['', 'Виберіть…'], ...Object.entries(PLAN_PRESETS).map(([k, p]) => [k, p.label] as const)]} onChange={usePreset} />
        <ItemSearch placeholder="Додати навичку, корабель або модуль" onPick={(t) => pick(t.id)} />
      </div>
      {!attrs && <p className="dim">Атрибути персонажа не синхронізовано, тому час навчання не рахується.</p>}
      {targets.length > 0 && (
        <ul className="chips targets">
          {targets.map((t, i) => (
            <li key={`${t.kind}-${t.id}`}>
              {t.kind === 'skill' ? (
                <>
                  {pd.skills.get(t.id)?.name}{' '}
                  <select aria-label="Рівень" value={t.level} onChange={(e) => setTargets((list) => list.map((x, j) => (j === i && x.kind === 'skill' ? { ...x, level: Number(e.target.value) } : x)))}>
                    {[1, 2, 3, 4, 5].map((l) => <option key={l} value={l}>{l}</option>)}
                  </select>
                </>
              ) : pilotName(t.id)}
              <button type="button" className="btn small" aria-label={`Прибрати ${label(t)}`} onClick={() => setTargets((list) => list.filter((_, j) => j !== i))}>×</button>
            </li>
          ))}
        </ul>
      )}
      {result && (
        <>
          <dl className="stats">
            <Stat label="Потрібно SP">{fmtQty(result.totalSp)}</Stat>
            <Stat label="Лишиться нерозподілених" tone={result.remainingUnallocated < 0 ? 'neg' : undefined} note={result.remainingUnallocated < 0 ? 'решту треба довчити' : undefined}>{fmtQty(result.remainingUnallocated)}</Stat>
            <Stat label="Навчання на Omega" note="без вільних SP">{minutes(result.minutesOmega)}</Stat>
            <Stat label="Навчання на Alpha" note={result.minutesAlpha === null ? 'частина плану не для Alpha' : 'вдвічі повільніше'}>{minutes(result.minutesAlpha)}</Stat>
          </dl>
          {result.alphaOk ? <p className="notice info">Увесь план працює на Alpha.</p> : <p className="notice warn">Лише для Omega: {result.omegaOnly.join(', ') || 'частина кроків вище межі Alpha'}.</p>}
          {result.unknown.length > 0 && <p className="notice warn">Немає в даних: {result.unknown.join(', ')}.</p>}
          {result.steps.length ? (
            <div className="table-scroll short"><table className="grid">
              <thead><tr><th>Навичка</th><th>Рівні</th><th>SP</th><th>Alpha</th>{expert && <th>Час Omega</th>}{expert && <th>Час Alpha</th>}</tr></thead>
              <tbody>{result.steps.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td><td className="num">{s.from} → {s.to}</td><td className="num">{fmtQty(s.sp)}</td>
                  <td>{s.alphaOk ? <Badge tone="ok">так</Badge> : <Badge tone="bad">ні</Badge>}</td>
                  {expert && <td className="num">{minutes(s.minutesOmega)}</td>}{expert && <td className="num">{minutes(s.minutesAlpha)}</td>}
                </tr>
              ))}</tbody>
            </table></div>
          ) : <p className="dim">Усе вже вивчено.</p>}
          <div className="row">
            <input aria-label="Назва плану" value={planName} maxLength={60} placeholder="Назва плану" onChange={(e) => setPlanName(e.target.value)} />
            <button type="button" className="btn" onClick={save}>Зберегти план</button>
            <button type="button" className="btn" onClick={() => setTargets([])}>Очистити</button>
          </div>
        </>
      )}
      {compared.length > 0 && (
        <>
          <h3>Збережені плани ({compared.length} з {MAX_PLANS})</h3>
          <div className="table-scroll"><table className="grid">
            <thead><tr><th>План</th><th>Потрібно SP</th><th>Лишиться</th><th>Alpha</th><th>Час Omega</th><th></th></tr></thead>
            <tbody>{compared.map(({ p, r }) => (
              <tr key={p.name}>
                <td>{p.name}<small className="dim"> · {p.targets.map(label).join(', ')}</small></td>
                <td className="num">{fmtQty(r.totalSp)}</td><td className={cx('num', r.remainingUnallocated < 0 && 'neg')}>{fmtQty(r.remainingUnallocated)}</td>
                <td>{r.alphaOk ? <Badge tone="ok">так</Badge> : <Badge tone="bad">ні</Badge>}</td><td className="num">{minutes(r.minutesOmega)}</td>
                <td>
                  <button type="button" className="btn small" onClick={() => setTargets(p.targets)}>Відкрити</button>{' '}
                  <button type="button" className="btn small" onClick={() => setDrop(p.name)}>Видалити</button>
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        </>
      )}
      {drop !== null && (
        <Confirm title="Видалити план?" confirm="Видалити" danger onClose={() => setDrop(null)} onConfirm={() => cloneSettings.set((s) => ({ ...s, plans: s.plans.filter((x) => x.name !== drop) }))}>
          План «{drop}» буде видалено з цього браузера.
        </Confirm>
      )}
    </Panel>
  );
}
