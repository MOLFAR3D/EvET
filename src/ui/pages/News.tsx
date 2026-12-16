import { useEffect } from 'react';
import { BRAND } from '../../core/brand';
import { seenVersion } from '../../state/app';
import { Badge, Panel, PageHeader } from '../components';
import { RELEASES } from '../releases';

export function News() {
  useEffect(() => seenVersion.set(BRAND.version), []);
  return (
    <>
      <PageHeader icon="news" title="Що нового" lead={`Що змінилося в кожній версії NEXORA, від найновішої. Зараз встановлено v${BRAND.version}.`} />
      <ol className="releases">
        {RELEASES.map((r, i) => i < 3 ? (
          <li key={r.version} className={r.version === BRAND.version ? 'current' : undefined}>
            <Panel title={<>v{r.version}{r.title ? ` ${r.title}` : ''}{r.version === BRAND.version && <> <Badge tone="info">поточна</Badge></>}</>} side={<span className="dim">{r.date}</span>}>
              <ul className="news">{r.items.map((x) => <li key={x}>{x}</li>)}</ul>
            </Panel>
          </li>
        ) : (
          <li key={r.version}>
            <details className="fold">
              <summary><b>v{r.version}{r.title ? ` ${r.title}` : ''}</b> <span className="dim">{r.date}</span></summary>
              <ul className="news">{r.items.map((x) => <li key={x}>{x}</li>)}</ul>
            </details>
          </li>
        ))}
      </ol>
      <p className="dim">Повний технічний список змін лежить у файлі CHANGELOG.md у репозиторії.</p>
    </>
  );
}
