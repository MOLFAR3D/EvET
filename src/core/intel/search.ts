import { matches, type Threat } from './common';
import { findGasSites } from './gas';
import { SUBSYSTEMS } from './hacking';
import { SIGNATURES } from './signatures';
import { findSites, type Site } from './sites';
import { WORMHOLES, type Wormhole } from './wormholes';

export interface RefHit {
  title: string;
  kind: string;
  text: string;
  /** Route without "#/". */
  path: string;
  threat?: Threat;
  /** Text for the search of the opened section. */
  focus?: string;
}

export interface RefResults {
  wormholes: Wormhole[];
  sites: Site[];
  other: RefHit[];
}

const CODE = /^[a-z]\d{0,3}$/i;

/** One search for everything a scanner window may show. */
export function searchReference(query: string): RefResults {
  const q = query.trim();
  if (q.length < 2) return { wormholes: [], sites: [], other: [] };
  const wormholes = CODE.test(q) ? WORMHOLES.filter((w) => w.code.startsWith(q.toUpperCase())) : [];
  const other: RefHit[] = [
    ...SIGNATURES.filter((s) => matches(q, `${s.name} ${s.contents}`)).map((s) => ({ title: s.name, kind: 'Тип сигнатури', text: s.contents, path: 'exploration/signatures', threat: s.threat })),
    ...findGasSites(q).slice(0, 8).map((s) => ({ title: s.name, kind: 'Газовий сайт', text: s.hazard, path: 'gas/sites', threat: s.threat, focus: s.name })),
    ...SUBSYSTEMS.filter((s) => matches(q, s.name)).map((s) => ({ title: s.name, kind: 'Злом', text: `${s.effect} ${s.advice}`, path: 'exploration/hacking' })),
  ];
  if (/^k162$/i.test(q)) other.push({ title: 'K162', kind: 'Wormhole', text: 'Вихід чужої червоточини. Клас і масу за цим кодом визначити неможливо, дивіться Show Info і колір.', path: 'exploration/wormholes', threat: 'care' });
  return { wormholes, sites: wormholes.length ? [] : findSites(q), other };
}
