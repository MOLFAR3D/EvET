const SUFFIX: Record<string, number> = { k: 1e3, 'к': 1e3, m: 1e6, 'м': 1e6, b: 1e9, 'б': 1e9 };

/**
 * Reads a number typed by a person: "1 234 567,89", "1,234,567.89", "30m".
 * Returns null for anything ambiguous or broken.
 */
export function parseNumber(text: string): number | null {
  let t = text.replace(/[\s  '’]/g, '').toLowerCase();
  let factor = 1;
  const unit = SUFFIX[t.slice(-1)];
  if (unit) {
    factor = unit;
    t = t.slice(0, -1);
  }
  const dots = (t.match(/\./g) ?? []).length;
  const commas = (t.match(/,/g) ?? []).length;
  if (dots && commas) {
    // The separator that comes last is the decimal one.
    const decimal = t.lastIndexOf('.') > t.lastIndexOf(',') ? '.' : ',';
    if ((decimal === '.' ? dots : commas) > 1) return null;
    t = t.replaceAll(decimal === '.' ? ',' : '.', '').replace(',', '.');
  } else if (dots > 1 || commas > 1) {
    if (!/^\d{1,3}([.,]\d{3})+$/.test(t)) return null;
    t = t.replace(/[.,]/g, '');
  } else t = t.replace(',', '.');
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(t)) return null;
  const n = Math.round(Number(t) * factor * 1e4) / 1e4;
  return Number.isFinite(n) ? n : null;
}
