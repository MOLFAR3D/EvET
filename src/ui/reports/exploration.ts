// Export of the exploration page: the cards of the current search and the pilot's sortie, from the same data.

import type { KindSummary } from '../../core/operations';
import { CHECKED, SOURCES, THREAT_LABELS } from '../../core/intel/common';
import { shipVerdict, VERDICT_LABELS } from '../../core/intel/expedition';
import { SIGNATURES } from '../../core/intel/signatures';
import { SITE_KIND_LABELS, UNARMED_LABELS, type Site } from '../../core/intel/sites';
import { destinationText, originText, sizeOf, type Wormhole } from '../../core/intel/wormholes';
import { fact, isk, type ReportInput } from '../../core/report';

type Built = Omit<ReportInput, 'character'>;

export interface ExplorationReportInput {
  query: string;
  sites: readonly Site[];
  wormholes: readonly Wormhole[];
  ship: { name: string; path: string; at: number } | null;
  cloneState: string | null;
  virus: { analyzer: string; coherence: number; strength: number; skill: number; skillFromEsi: boolean };
  checklist: { done: number; all: number };
  mine: KindSummary | null;
}

export function explorationReport(x: ExplorationReportInput): Built {
  const sites = x.sites.slice(0, 20);
  return {
    module: { id: 'exploration', title: 'Розвідка' },
    parameters: [
      fact('Пошук', x.query.trim() || null, 'user'),
      fact('Поточний корабель', x.ship?.name ?? null, 'character', undefined, x.ship ? `ESI, ${new Date(x.ship.at).toISOString()}` : 'невідомо'),
      fact('Стан клону за словами гравця', x.cloneState && x.cloneState !== 'unknown' ? x.cloneState : null, 'user', undefined, 'ESI не повідомляє, Alpha чи Omega'),
    ],
    sections: [
      ...(sites.length ? [{ title: 'Знайдені сайти', tables: [{
        title: 'Картки сайтів', origin: 'static' as const,
        columns: ['Сайт', 'Тип', 'Рівень', 'Небезпека', 'Без зброї', 'NPC', 'Пастки', 'Alpha', 'Корабель', 'Чому', 'Контейнери', 'Де'],
        rows: sites.map((s) => {
          const v = x.ship ? shipVerdict(s.kind, s.unarmed, x.ship.name, x.ship.path) : null;
          return [s.name, SITE_KIND_LABELS[s.kind], s.level ?? null, THREAT_LABELS[s.threat], UNARMED_LABELS[s.unarmed], s.npc, s.hazard,
            SIGNATURES.find((g) => g.id === s.kind)?.alpha ?? null, v ? VERDICT_LABELS[v.verdict] : null, v ? `${v.text}${v.alphaNote ? ` ${v.alphaNote}` : ''}` : null, s.containers ?? null, s.where ?? null];
        }),
      }] }] : []),
      ...(x.wormholes.length ? [{ title: 'Червоточини', tables: [{
        title: 'Коди', origin: 'static' as const, columns: ['Код', 'Звідки', 'Куди', 'Розмір', 'Час життя, год', 'Маса стрибка, т', 'Загальна маса, т'],
        rows: x.wormholes.slice(0, 20).map((w) => [w.code, originText(w), destinationText(w), sizeOf(w.jumpMass).label, w.lifetime, w.jumpMass, w.totalMass]),
      }] }] : []),
      { title: 'Мій виліт', facts: [
        fact('Аналізатор', x.virus.analyzer, 'user'),
        fact('Навичка Hacking / Archaeology', x.virus.skill, x.virus.skillFromEsi ? 'character' : 'user'),
        fact('Virus coherence', x.virus.coherence, 'calculated'),
        fact('Virus strength', x.virus.strength, 'calculated'),
        fact('Чекліст виконано', `${x.checklist.done} з ${x.checklist.all}`, 'user'),
        fact('Записаних вильотів «Дослідження космосу»', x.mine?.count ?? null, 'user'),
        fact('Разом з вильотів', isk(x.mine?.net), 'user', 'ISK', 'з журналу операцій гравця'),
        fact('За годину', isk(x.mine?.netPerHour), 'calculated', 'ISK'),
      ] },
    ],
    sources: [
      { name: `${SOURCES.sites.title} (звірено ${CHECKED})`, url: SOURCES.sites.url },
      { name: `${SOURCES.signatures.title} (звірено ${CHECKED})`, url: SOURCES.signatures.url },
    ],
    limitations: [
      'Придатність корабля оцінено лише за корпусом. Фіт, модулі й навички пілота тут не перевірено.',
      'Жоден сайт не безпечний: «Без NPC» означає лише, що сам сайт не стріляє. Інші гравці можливі завжди.',
      'Ціни здобичі наперед невідомі. Досвід гравця показано з його власних записів.',
    ],
    request: 'Я досліджую космос в EVE Online. За цим звітом підкажи, чи варто заходити на знайдені сайти моїм кораблем, на що зважати й як зменшити ризик. Не вигадуй ціну здобичі.',
  };
}
