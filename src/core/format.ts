const NBSP = ' ';
const cache = new Map<string, Intl.NumberFormat>();
function nf(min: number, max: number): Intl.NumberFormat {
  const key = `${min}/${max}`;
  let f = cache.get(key);
  if (!f) cache.set(key, (f = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: min, maximumFractionDigits: max })));
  return f;
}
const num = (n: number, min: number, max: number) => nf(min, max).format(Object.is(n, -0) ? 0 : n);

/** Exact price. Cents appear only where they matter. */
export function fmtPrice(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return num(n, Number.isInteger(n) ? 0 : 2, 2);
}

/** Whole ISK amount. */
export function fmtIsk(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return num(Math.abs(n) < 1000 ? n : Math.round(n), 0, 2);
}

/** Short amount for tables: 30,7 млн. */
export function fmtShort(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  for (const [limit, unit] of [[1e12, 'трлн'], [1e9, 'млрд'], [1e6, 'млн'], [1e4, 'тис.']] as const) {
    if (a >= limit) {
      const v = n / (unit === 'тис.' ? 1e3 : limit);
      return num(v, 0, Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2) + NBSP + unit;
    }
  }
  return num(n, 0, a < 100 ? 2 : 0);
}

export function fmtQty(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return num(n, 0, Math.abs(n) < 10 ? 1 : 0);
}

export function fmtPct(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return num(n, digits, digits) + '%';
}

export function fmtSigned(n: number | null | undefined, f: (n: number) => string): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return (n > 0 ? '+' : '') + f(n);
}

export function fmtDateTime(ms: number): string {
  return new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(ms);
}

/** Local time of day, hours and minutes. */
export function fmtTime(ms: number): string {
  return new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit' }).format(ms);
}

export function fmtAge(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return 'щойно';
  if (m < 60) return `${m} хв тому`;
  if (m < 48 * 60) return `${Math.floor(m / 60)} год тому`;
  return `${Math.floor(m / 1440)} дн. тому`;
}

export function fmtDuration(ms: number): string {
  const h = ms / 3_600_000;
  if (h < 1) return `${Math.max(1, Math.round(ms / 60_000))} хв`;
  return h < 48 ? `${num(h, 0, 1)} год` : `${num(h / 24, 0, 1)} дн.`;
}

/** Ukrainian plural: one, few, many. */
export function plural(n: number, one: string, few: string, many: string): string {
  const d = Math.abs(n) % 100;
  const u = d % 10;
  return d > 10 && d < 20 ? many : u === 1 ? one : u >= 2 && u <= 4 ? few : many;
}
