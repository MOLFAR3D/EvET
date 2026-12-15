// Export of the clone transition page. Built from the values the page shows.

import type { CloneOverview, PlanResult, QueueReport, SkillAnalysis } from '../../core/clone';
import { STATUS_LABELS } from '../../core/clone';
import type { CloneState } from '../../core/capsuleer';
import { fact, type ReportInput } from '../../core/report';

type Built = Omit<ReportInput, 'character'>;
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

export interface CloneReportInput {
  declared: CloneState;
  omegaUntil: number | null;
  overview: CloneOverview;
  skills: readonly SkillAnalysis[];
  queue: QueueReport | null;
  plan: { targets: string[]; result: PlanResult } | null;
  skillsAt: number;
  attributesAt: number | null;
  dataBuiltAt: string;
}

export function cloneReport(x: CloneReportInput): Built {
  const o = x.overview;
  const affected = x.skills.filter((s) => s.status === 'partial' || s.status === 'omega');
  return {
    module: { id: 'clone', title: 'Перехід клону Omega → Alpha' },
    parameters: [
      fact('Стан клону за словами гравця', x.declared === 'unknown' ? null : x.declared, 'user', undefined, 'ESI не повідомляє, Alpha чи Omega'),
      fact('Кінець Omega', iso(x.omegaUntil), 'user', undefined, 'введено вручну'),
    ],
    sections: [
      { title: 'Очки навичок', facts: [
        fact('Усього SP', o.totalSp, 'character'), fact('Нерозподілені SP', o.unallocatedSp, 'character'),
        fact('SP, що діють на Alpha', o.alphaSp, 'calculated'), fact('SP, що на Alpha не діють', o.inactiveOnAlphaSp, 'calculated', undefined, 'не втрачаються, лише вимикаються'),
        fact('Навичок діють повністю', o.counts.full, 'calculated'), fact('Навичок обмежено частково', o.counts.partial, 'calculated'),
        fact('Навичок лише для Omega', o.counts.omega, 'calculated'), fact('Навичок без статичних даних', o.counts.unknown, 'calculated'),
        fact('Дані схожі на клон Alpha', o.looksAlpha, 'estimate', undefined, 'ознака за активними рівнями, а не факт'),
      ] },
      { title: 'Що вимкнеться на Alpha', tables: [{
        title: 'Навички вище межі Alpha', origin: 'calculated',
        columns: ['Навичка', 'Група', 'Вивчено', 'Межа Alpha', 'Діятиме на Alpha', 'Статус', 'Ваші кораблі й модулі, яких це торкнеться'],
        rows: affected.map((s) => [s.name, s.group, s.trained, s.alphaMax, s.afterAlpha, STATUS_LABELS[s.status], s.affects.join('; ')]),
      }] },
      ...(x.queue ? [{ title: 'Черга навчання', facts: x.queue.advice.map((a, i) => fact(`Порада ${i + 1}`, a, 'calculated')), tables: [{
        title: 'Черга', origin: 'character' as const, columns: ['#', 'Навичка', 'Рівень', 'Межа Alpha', 'Оцінка', 'Завершення', 'Після кінця Omega'],
        rows: x.queue.rows.map((r) => [r.position + 1, r.name, r.level, r.alphaMax, r.verdict, iso(r.finish), r.afterOmegaEnds]),
      }] }] : []),
      ...(x.plan ? [{ title: 'План вільних SP', facts: [
        fact('Цілі', x.plan.targets.join('; '), 'user'), fact('Потрібно SP', x.plan.result.totalSp, 'calculated'),
        fact('Лишиться нерозподілених SP', x.plan.result.remainingUnallocated, 'calculated'), fact('Увесь план працює на Alpha', x.plan.result.alphaOk, 'calculated'),
        fact('Цілі лише для Omega', x.plan.result.omegaOnly.join('; ') || null, 'calculated'),
      ], tables: [{
        title: 'Кроки', origin: 'calculated' as const, columns: ['Навичка', 'З рівня', 'До рівня', 'SP', 'Працює на Alpha'],
        rows: x.plan.result.steps.map((s) => [s.name, s.from, s.to, s.sp, s.alphaOk]),
      }] }] : []),
    ],
    sources: [
      { name: 'ESI персонажа: навички й черга', url: 'https://esi.evetech.net', at: x.skillsAt },
      ...(x.attributesAt ? [{ name: 'ESI персонажа: атрибути', url: 'https://esi.evetech.net', at: x.attributesAt }] : []),
      { name: `SDE: межі Alpha (cloneGrades), ранги й передумови навичок, зібрано ${x.dataBuiltAt}`, url: 'https://developers.eveonline.com/static-data', at: null },
    ],
    methodology: [
      'Межа Alpha для кожної навички взята з таблиці SDE cloneGrades, а не з активних рівнів персонажа.',
      'SP для рівня = 250 × ранг × √32^(рівень − 1). SP, що діють на Alpha, рахуються до межі Alpha кожної навички.',
      'Швидкість навчання = основний атрибут + додатковий / 2 SP за хвилину; Alpha вчиться вдвічі повільніше.',
    ],
    limitations: [
      'Перехід на Alpha не видаляє очок навичок: навички вище межі лише перестають діяти, доки клон знову не стане Omega.',
      'Бонуси імплантів і прискорювачів до атрибутів ESI вже враховує в атрибутах; тимчасові прискорювачі можуть закінчитися.',
    ],
    request: 'Проаналізуй перехід мого клону з Omega на Alpha за звітом NEXORA. Що я втрачу, як переставити чергу навчання і на що краще витратити вільні SP, щоб лишитися корисним на Alpha?',
    payload: { overview: x.overview, affected, queue: x.queue, plan: x.plan },
  };
}
