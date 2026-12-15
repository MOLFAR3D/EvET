import { useEffect } from 'react';
import { BRAND } from '../../core/brand';
import { seenVersion } from '../../state/app';
import { Badge, Panel } from '../components';
import { RELEASES } from '../releases';

export function News() {
  useEffect(() => seenVersion.set(BRAND.version), []);
  return (
    <>
      <div className="page-head">
        <div><h1>Що нового</h1><p>Що змінилося в кожній версії NEXORA, від найновішої. Зараз встановлено v{BRAND.version}.</p></div>
      </div>
      {RELEASES.map((r) => (
        <Panel key={r.version} title={<>v{r.version}{r.title ? ` ${r.title}` : ''}{r.version === BRAND.version && <> <Badge tone="info">поточна</Badge></>}</>} side={<span className="dim">{r.date}</span>}>
          <ul className="news">{r.items.map((x) => <li key={x}>{x}</li>)}</ul>
        </Panel>
      ))}
      <p className="dim">Повний технічний список змін лежить у файлі CHANGELOG.md у репозиторії.</p>
    </>
  );
}
