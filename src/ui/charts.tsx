import { AreaSeries, createChart, HistogramSeries, LineSeries, type IChartApi, type Time } from 'lightweight-charts';
import { useEffect, useRef, useState } from 'react';
import { fmtPrice, fmtQty, fmtShort } from '../core/format';
import type { HistoryDay, Level } from '../core/types';

// Validated pair for the dark panel surface, see README. Cyan is buying and price, amber is selling.
export const CYAN = '#1fa5c4';
export const AMBER = '#cf8b22';
const GRID = '#1a2025';
const TEXT = '#87939c';
const SURFACE = '#101316';

interface Hover {
  date: string;
  average: number;
  low: number;
  high: number;
  volume: number;
}

const day = (d: string) =>
  new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(d));

/** Price and regional volume in two separate panes with a shared time axis. */
export function HistoryChart({ days }: { days: HistoryDay[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || days.length === 0) return;
    const chart: IChartApi = createChart(el, {
      autoSize: true,
      layout: {
        background: { color: SURFACE }, textColor: TEXT, fontSize: 11, attributionLogo: true,
        panes: { separatorColor: GRID, enableResize: false },
      },
      grid: { vertLines: { visible: false }, horzLines: { color: GRID } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderColor: GRID, fixLeftEdge: true, fixRightEdge: true },
      localization: { locale: 'uk-UA' },
      handleScroll: false,
      handleScale: false,
      crosshair: { horzLine: { visible: false, labelVisible: false } },
    });
    const at = (d: HistoryDay) => d.date as Time;
    const priceFormat = { type: 'custom' as const, formatter: (p: number) => fmtShort(p), minMove: 0.01 };
    const quiet = { priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };
    // The band between the daily lowest and highest price: fill above, mask below.
    const high = chart.addSeries(AreaSeries, { ...quiet, priceFormat, lineColor: 'transparent', topColor: '#1fa5c42e', bottomColor: '#1fa5c42e', lineWidth: 1 });
    const low = chart.addSeries(AreaSeries, { ...quiet, priceFormat, lineColor: 'transparent', topColor: SURFACE, bottomColor: SURFACE, lineWidth: 1 });
    const avg = chart.addSeries(LineSeries, { ...quiet, priceFormat, color: CYAN, lineWidth: 2, crosshairMarkerVisible: true });
    high.setData(days.map((d) => ({ time: at(d), value: d.highest })));
    low.setData(days.map((d) => ({ time: at(d), value: d.lowest })));
    avg.setData(days.map((d) => ({ time: at(d), value: d.average })));
    const vol = chart.addSeries(HistogramSeries, { ...quiet, color: '#4d6570', priceFormat }, 1);
    vol.setData(days.map((d) => ({ time: at(d), value: d.volume })));
    chart.panes()[0]?.setStretchFactor(7);
    chart.panes()[1]?.setStretchFactor(3);
    chart.timeScale().fitContent();
    const byDate = new Map(days.map((d) => [d.date, d]));
    chart.subscribeCrosshairMove((p) => {
      const d = typeof p.time === 'string' ? byDate.get(p.time) : undefined;
      setHover(d ? { date: d.date, average: d.average, low: d.lowest, high: d.highest, volume: d.volume } : null);
    });
    return () => chart.remove();
  }, [days]);

  if (days.length === 0) return <p className="empty">За цей період угод не було.</p>;
  const last = days.at(-1)!;
  const s: Hover = hover ?? { date: last.date, average: last.average, low: last.lowest, high: last.highest, volume: last.volume };
  return (
    <figure className="chart">
      <figcaption>
        <b>{day(s.date)}</b>
        <span><i className="key line" /> середня {fmtPrice(s.average)}</span>
        <span><i className="key band" /> від {fmtPrice(s.low)} до {fmtPrice(s.high)}</span>
        <span><i className="key bar" /> обсяг регіону {fmtQty(s.volume)} од.</span>
      </figcaption>
      <div ref={box} className="chart-box" role="img" aria-label={`Графік ціни та обсягу за ${days.length} днів торгів`} />
      <details>
        <summary>Таблиця значень</summary>
        <div className="table-scroll short">
          <table className="grid">
            <thead><tr><th>День</th><th>Мін.</th><th>Середня</th><th>Макс.</th><th>Обсяг</th><th>Угод</th></tr></thead>
            <tbody>
              {[...days].reverse().map((d) => (
                <tr key={d.date}><td>{day(d.date)}</td><td>{fmtPrice(d.lowest)}</td><td>{fmtPrice(d.average)}</td><td>{fmtPrice(d.highest)}</td><td>{fmtQty(d.volume)}</td><td>{fmtQty(d.order_count)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

const W = 600;
const H = 220;
const BASE = H - 22;

interface Step {
  price: number;
  total: number;
}
const cumulative = (levels: Level[]): Step[] => {
  let total = 0;
  return levels.map(([price, volume]) => ({ price, total: (total += volume) }));
};

/** Cumulative units on both sides of the spread. */
export function DepthChart({ buys, sells }: { buys: Level[]; sells: Level[] }) {
  const [tip, setTip] = useState<{ x: number; side: 'buy' | 'sell'; s: Step } | null>(null);
  const bestBuy = buys[0]?.[0];
  const bestSell = sells[0]?.[0];
  if (bestBuy === undefined && bestSell === undefined) return <p className="empty">Ордерів немає.</p>;
  const mid = bestBuy !== undefined && bestSell !== undefined ? (bestBuy + bestSell) / 2 : (bestBuy ?? bestSell)!;
  const half = bestBuy !== undefined && bestSell !== undefined ? (bestSell - bestBuy) / 2 : mid * 0.02;
  // Far orders would squeeze the interesting part into one pixel.
  const reach = Math.max(half * 2.5, mid * 0.1);
  const from = Math.max(0, mid - reach);
  const to = mid + reach;
  const b = cumulative(buys.filter((l) => l[0] >= from));
  const s = cumulative(sells.filter((l) => l[0] <= to));
  const top = Math.max(1, b.at(-1)?.total ?? 0, s.at(-1)?.total ?? 0);
  const x = (p: number) => ((p - from) / (to - from)) * W;
  const y = (t: number) => BASE - (t / top) * (BASE - 14);
  const area = (steps: Step[], edge: number) => {
    if (!steps.length) return '';
    let d = `M${x(steps[0]!.price)},${BASE}`;
    steps.forEach((p, i) => {
      d += `V${y(p.total)}H${i + 1 < steps.length ? x(steps[i + 1]!.price) : edge}`;
    });
    return `${d}V${BASE}Z`;
  };
  const line = (d: string) => d.replace(/V[\d.]+Z$/, '').replace(/^M([\d.-]+),[\d.]+/, `M$1,${BASE}`);
  const buyArea = area(b, 0);
  const sellArea = area(s, W);
  return (
    <figure className="chart">
      <figcaption>
        <span><i className="key" style={{ background: CYAN }} /> купівля</span>
        <span><i className="key" style={{ background: AMBER }} /> продаж</span>
        <span>{tip ? `${tip.side === 'buy' ? 'Купують' : 'Продають'} ${fmtQty(tip.s.total)} од. до ціни ${fmtPrice(tip.s.price)}` : 'Накопичений обсяг на станції'}</span>
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="depth"
        role="img"
        aria-label="Глибина ринку: накопичений обсяг купівлі та продажу за ціною"
        onPointerLeave={() => setTip(null)}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const price = from + ((e.clientX - r.left) / r.width) * (to - from);
          const side = price < mid ? 'buy' : 'sell';
          const hit = side === 'buy' ? b.filter((p) => p.price >= price).at(-1) : s.filter((p) => p.price <= price).at(-1);
          setTip(hit ? { x: x(price), side, s: hit } : null);
        }}
      >
        <line x1="0" x2={W} y1={BASE} y2={BASE} stroke={GRID} />
        <path d={buyArea} fill={CYAN} fillOpacity=".18" />
        <path d={line(buyArea)} fill="none" stroke={CYAN} strokeWidth="2" />
        <path d={sellArea} fill={AMBER} fillOpacity=".18" />
        <path d={line(sellArea)} fill="none" stroke={AMBER} strokeWidth="2" />
        {tip && <line x1={tip.x} x2={tip.x} y1="8" y2={BASE} stroke={TEXT} strokeDasharray="2 3" />}
        <text x="2" y={H - 6}>{fmtShort(from)}</text>
        <text x={W / 2} y={H - 6} textAnchor="middle">{fmtShort(mid)}</text>
        <text x={W - 2} y={H - 6} textAnchor="end">{fmtShort(to)}</text>
        <text x="2" y="10">{fmtShort(top)} од.</text>
      </svg>
    </figure>
  );
}

