import { useMemo } from 'react';
import { basketTotals } from '../../core/basket';
import { DEFAULT_SETTINGS } from '../../core/settings';
import { fmtAge, fmtDateTime, fmtPct, fmtQty, plural } from '../../core/format';
import { summarizeJournal } from '../../core/journal';
import {
  apiStatus, basketStore, checkApi, clock, discovery, discoveryRunning, go, journalStore, queueStore, recentStore, sde, settingsStore, snapshotInfo, startDiscovery, useAnalyses, useOpportunities,
} from '../../state/app';
import { useStore } from '../../state/store';
import { Empty, FreshBadge, Isk, ItemLink, Panel, RiskBadge, ScoreBar, Stat } from '../components';
import { ActionButtons } from '../ResultsTable';

export function Overview() {
  const s = useStore(settingsStore);
  const basket = useStore(basketStore);
  const queue = useStore(queueStore);
  const journal = useStore(journalStore);
  const d = useStore(discovery);
  const info = useStore(snapshotInfo);
  const api = useStore(apiStatus);
  const now = useStore(clock);
  const recentIds = useStore(recentStore);
  const best = useOpportunities().filter((a) => a.rec.qty > 0).slice(0, 8);
  const recentShown = useMemo(() => recentIds.slice(0, 8), [recentIds]);
  const recent = useAnalyses(recentShown);
  const t = basketTotals(basket, s);
  const j = useMemo(() => summarizeJournal(journal), [journal]);
  const openOrders = queue.filter((o) => o.status === 'planned' || o.status === 'placed' || o.status === 'partial').length;
  const running = discoveryRunning(d);
  const note = (k: 'totalCapital' | 'budget') => (s[k] === DEFAULT_SETTINGS[k] ? 'типове, введіть своє' : 'введено вручну');
  return (
    <>
      <h1>Командний центр</h1>
      <div className="quick">
        <button type="button" className="btn primary" disabled={running} onClick={() => { go('discover'); void startDiscovery(); }}>{running ? 'Пошук триває' : 'Знайти можливості'}</button>
        <a className="btn" href="#/scanner">Сканувати ринок</a>
        <a className="btn" href="#/basket">Відкрити торговий кошик</a>
        <a className="btn" href="#/orders">Генерувати ордери</a>
      </div>
      <div className="split">
        <Panel title="Капітал" side={<a className="link" href="#/settings">Змінити</a>}>
          <dl className="stats">
            <Stat label="Загальний капітал" note={note('totalCapital')}><Isk v={s.totalCapital} /></Stat>
            <Stat label="Торговий бюджет" note={note('budget')}><Isk v={s.budget} /></Stat>
            <Stat label="Заплановано" note={fmtPct(s.budget ? (t.requiredCapital / s.budget) * 100 : 0, 0) + ' бюджету'}><Isk v={t.requiredCapital} /></Stat>
            <Stat label="Залишок бюджету" tone={t.remaining < 0 ? 'neg' : undefined}><Isk v={t.remaining} /></Stat>
          </dl>
          <p className="dim">Гаманець гри програма не бачить: ці суми ви вводите самі.</p>
        </Panel>
        <Panel title="План і результат">
          <dl className="stats">
            <Stat label="Предметів у кошику" note={<a href="#/basket">кошик</a>}>{basket.length}</Stat>
            <Stat label="Відкритих ордерів у черзі" note={<a href="#/orders">генератор</a>}>{openOrders}</Stat>
            <Stat label="Потенційний прибуток" note={`ROI портфеля ${fmtPct(t.roi)}`}><Isk v={t.netProfit} signed /></Stat>
            <Stat label="Реалізований прибуток" note={j.roi === null ? 'угод ще немає' : `ROI ${fmtPct(j.roi)}, з журналу`}><Isk v={j.realized} signed /></Stat>
          </dl>
        </Panel>
      </div>
      <Panel title="Найкращі можливості" side={<a className="link" href="#/discover">Усі</a>}>
        {best.length ? (
          <div className="table-scroll">
            <table className="grid">
              <thead><tr><th>Предмет</th><th>Оцінка</th><th>ROI</th><th>Прибуток</th><th>Капітал</th><th>Ризик</th><th>Дані</th><th /></tr></thead>
              <tbody>{best.map((a) => (
                <tr key={a.typeId}>
                  <td><ItemLink id={a.typeId} name={sde().name(a.typeId)} /></td><td><ScoreBar v={a.score.total} /></td><td className="pos">{fmtPct(a.rec.trade!.netRoi)}</td>
                  <td><Isk v={a.rec.trade!.netProfit} signed /></td><td><Isk v={a.rec.trade!.requiredCapital} /></td><td><RiskBadge v={a.risk} /></td><td><FreshBadge a={a} now={now} /></td><td><ActionButtons a={a} /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <Empty>{running ? 'Пошук триває, результати з\'являться тут.' : 'Результатів ще немає. Запустіть пошук можливостей.'}</Empty>}
      </Panel>
      <div className="split">
        <Panel title="Нещодавно проаналізовані">
          {recent.size ? <ul className="recent">{[...recent.values()].map((a) => <li key={a.typeId}><ItemLink id={a.typeId} name={sde().name(a.typeId)} /><span className={(a.rec.trade?.netRoi ?? 0) > 0 ? 'pos num' : 'neg num'}>{fmtPct(a.rec.trade?.netRoi)}</span><ScoreBar v={a.score.total} /></li>)}</ul> : <Empty>Тут з'являться предмети зі сканера та детального аналізу.</Empty>}
        </Panel>
        <Panel title="Дані" side={<button type="button" className="link" onClick={() => void checkApi()}>Перевірити ESI</button>}>
          <dl className="lines">
            <div><dt>ESI</dt><dd className={api.state === 'online' ? 'pos' : api.state === 'offline' ? 'neg' : ''}>{api.text}</dd></div>
            <div><dt>Знімок ринку</dt><dd>{info ? `${fmtQty(info.orders)} ордерів, ${fmtAge(now - info.lastModified)}` : 'ще не завантажено'}</dd></div>
            {info && <div><dt>Створено ESI</dt><dd>{fmtDateTime(info.lastModified)}</dd></div>}
            <div><dt>Журнал</dt><dd>{j.counts.active} {plural(j.counts.active, 'активна угода', 'активні угоди', 'активних угод')}, {j.counts.completed} завершено</dd></div>
            <div><dt>Довідник предметів</dt><dd>{fmtQty(sde().types.size)} предметів, {fmtDateTime(Date.parse(sde().builtAt))}</dd></div>
          </dl>
        </Panel>
      </div>
    </>
  );
}
