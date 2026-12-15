// Export of the fleet page. Built from the values the page shows; places can be left out.

import { READINESS_LABELS, REASON_LABELS, SCENARIO_LABELS, type RefitSuggestion, type Scenario, type ShipFit, type ShipReadiness } from '../../core/fleet';
import { fact, isk, type ReportInput } from '../../core/report';

type Built = Omit<ReportInput, 'character'>;

export interface FleetRow { fit: ShipFit; rs: Record<Scenario, ShipReadiness>; place: string }

export function fleetReport(rows: readonly FleetRow[], selected: { row: FleetRow; refits: RefitSuggestion[] } | null, assetsAt: number, skillsAt: number | null, hub: string, hidePlaces: boolean, dataBuiltAt: string): Built {
  const count = (sc: Scenario, r: ShipReadiness['readiness']) => rows.filter((x) => x.rs[sc].readiness === r).length;
  return {
    module: { id: 'fleet', title: 'Флот: готовність кораблів для Alpha й Omega' },
    parameters: [fact('Місця кораблів', hidePlaces ? 'приховано' : 'показано', 'user'), fact('Ціни замін', hub, 'user')],
    sections: [
      { title: 'Підсумок', facts: [
        fact('Кораблів', rows.length, 'character'), fact('Зібраних', rows.filter((x) => x.fit.assembled).length, 'character'),
        ...(['current', 'alpha', 'omega'] as const).flatMap((sc) => [
          fact(`${SCENARIO_LABELS[sc]}: готові`, count(sc, 'ready'), 'calculated'),
          fact(`${SCENARIO_LABELS[sc]}: потребують заміни модулів`, count(sc, 'refit'), 'calculated'),
          fact(`${SCENARIO_LABELS[sc]}: недоступні`, count(sc, 'unavailable'), 'calculated'),
        ]),
      ] },
      { title: 'Кораблі', tables: [{
        title: 'Флот', origin: 'calculated',
        columns: ['Корпус', 'Назва', ...(hidePlaces ? [] : ['Де']), 'Стан', 'Зараз', 'Alpha', 'Omega'],
        rows: rows.map((x) => [x.fit.hull, x.fit.name, ...(hidePlaces ? [] : [x.place]), x.fit.assembled ? 'зібраний' : `запакований × ${x.fit.qty}`,
          READINESS_LABELS[x.rs.current.readiness], READINESS_LABELS[x.rs.alpha.readiness], READINESS_LABELS[x.rs.omega.readiness]]),
      }] },
      ...(selected ? [{
        title: `Вибраний корабель: ${selected.row.fit.name ?? selected.row.fit.hull}`,
        facts: selected.row.rs.alpha.reasons.map((r, i) => fact(`Обмеження Alpha ${i + 1}`, `${REASON_LABELS[r.kind]}: ${r.text}`, 'calculated')),
        tables: [{
          title: 'Заміни для Alpha', origin: 'calculated' as const, note: 'ціна: найдешевший ордер на продаж у вибраному хабі',
          columns: ['Замінити', 'На', 'Перевірено', 'Ціна, ISK', 'Примітки'],
          rows: selected.refits.flatMap((s) => (s.candidates.length ? s.candidates : [null]).map((c) => [s.replace.name, c?.name ?? 'відповідника не знайдено', c?.validated ?? null, isk(c?.price ?? null), c?.notes.join(' ') ?? null])),
        }],
      }] : []),
    ],
    sources: [
      { name: 'ESI персонажа: майно', url: 'https://esi.evetech.net', at: assetsAt },
      ...(skillsAt ? [{ name: 'ESI персонажа: навички', url: 'https://esi.evetech.net', at: skillsAt }] : []),
      { name: `SDE: слоти, ресурси й вимоги кораблів і модулів, межі Alpha, зібрано ${dataBuiltAt}`, url: 'https://developers.eveonline.com/static-data', at: null },
    ],
    methodology: [
      'Фіт відновлено з дерева майна за прапорцями слотів ESI. Запакований корабель оцінюється лише як корпус.',
      'Зараз = активні рівні навичок з ESI; Omega = вивчені рівні; Alpha = вивчені рівні, обмежені межею Alpha з SDE.',
      'CPU і Powergrid рахуються з CPU Management і Power Grid Management, без бонусів корпусу й модулів, тобто із запасом.',
    ],
    limitations: ['Бонуси корпусу, імпланти й модулі, що збільшують CPU чи Powergrid, не враховано: «не вміщується» варто перевірити у грі.', 'Сумісність зарядів із модулями не перевіряється.'],
    request: 'Проаналізуй мій флот за звітом NEXORA. Які кораблі лишаться корисними на Alpha, що й на що замінити, і що варто продати чи переобладнати?',
    payload: { ships: rows.map((x) => ({ hull: x.fit.hull, name: x.fit.name, assembled: x.fit.assembled, readiness: { current: x.rs.current.readiness, alpha: x.rs.alpha.readiness, omega: x.rs.omega.readiness } })) },
  };
}
