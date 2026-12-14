import type { ReactNode } from 'react';
import { CHECKED, SOURCES, SPACE_LABELS, THREAT_LABELS, type SourceId, type Space, type Threat } from '../core/intel/common';
import { Badge } from './components';

const TONE: Record<Threat, 'info' | 'warn' | 'bad'> = { calm: 'info', care: 'warn', danger: 'bad' };
/** The only severity mark of reference data. "Без NPC" never means that the place is safe. */
export const ThreatBadge = ({ v, children }: { v: Threat; children?: ReactNode }) => (
  <Badge tone={TONE[v]} title={v === 'calm' ? 'Відомих NPC і пасток немає. Інші гравці можливі завжди.' : undefined}>{v === 'danger' ? '■ ' : v === 'care' ? '▲ ' : ''}{children ?? THREAT_LABELS[v]}</Badge>
);

export const spacesText = (list: readonly Space[]) => (list.length ? list.map((s) => SPACE_LABELS[s]).join(', ') : 'не уточнено джерелом');

export function Sources({ ids, children }: { ids: readonly SourceId[]; children?: ReactNode }) {
  return (
    <p className="sources">
      Джерела: {ids.map((id, i) => <span key={id}>{i > 0 && ', '}<a href={SOURCES[id].url} target="_blank" rel="noreferrer">{SOURCES[id].title}</a></span>)}. Звірено {CHECKED}. {children}
    </p>
  );
}

/** A row that opens to its details, the shape of every reference entry. */
export function RefRow({ name, marks, children, open }: { name: ReactNode; marks: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details className="ref" open={open}>
      <summary><b>{name}</b><span className="marks">{marks}</span></summary>
      <div className="ref-body">{children}</div>
    </details>
  );
}

export function Facts({ rows }: { rows: readonly (readonly [string, ReactNode] | false | '' | 0 | null | undefined)[] }) {
  return <dl className="facts">{rows.map((r) => r && <div key={r[0]}><dt>{r[0]}</dt><dd>{r[1]}</dd></div>)}</dl>;
}
