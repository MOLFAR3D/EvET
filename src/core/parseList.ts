import { normalizeName, type ItemType } from './sde';

export interface ParsedItem {
  type: ItemType;
  /** Null when the list had no quantity for this item. */
  qty: number | null;
}

export interface ParseResult {
  items: ParsedItem[];
  /** Lines that match no marketable item. */
  unknown: { line: number; text: string }[];
  duplicates: number;
}

const GROUPED = /^\d{1,3}(?:[ ,.'’  ]\d{3})+$/;

/** Whole number with optional thousands separators of any client locale. */
export function parseQty(s: string): number | null {
  const t = s.trim();
  if (!/^\d+$/.test(t) && !GROUPED.test(t)) return null;
  const n = Number(t.replace(/\D/g, ''));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

type Guess = [name: string, qty: number | null];

/**
 * Readings of one line, most literal first. The full line wins, so items whose own
 * name holds a number ("Cap Booster 800", "200mm AutoCannon I") are not split.
 */
function* guesses(raw: string): Generator<Guess> {
  const line = raw.trim();
  yield [line, null];

  // Inventory, contract and Multibuy copies are separated by tabs: name, quantity, details.
  const cells = raw.split('\t').map((c) => c.trim());
  if (cells.length > 1) {
    const second = parseQty(cells[1]!);
    yield [cells[0]!, second];
    const first = parseQty(cells[0]!);
    if (first) yield [cells[1]!, first];
  }

  const num = String.raw`(\d[\d ,.'’  ]*)`;
  const head = new RegExp(String.raw`^${num}\s*[x×*]?\s+(.+)$`, 'i').exec(line);
  const tail = new RegExp(String.raw`^(.+?)\s+[x×*]?\s*${num}$`, 'i').exec(line);
  const tight = /^(\d+)[x×](.+)$/i.exec(line);
  if (tail) yield [tail[1]!, parseQty(tail[2]!)];
  if (head) yield [head[2]!, parseQty(head[1]!)];
  if (tight) yield [tight[2]!, parseQty(tight[1]!)];
  // Thousands separated by spaces make the split ambiguous, so try the last and first word alone.
  const last = /^(.+)\s(\d+)$/.exec(line);
  if (last) yield [last[1]!, parseQty(last[2]!)];

  // Fitting header "[Ship, name]" and "Module, charge".
  const header = /^\[([^,\]]+),/.exec(line);
  if (header) yield [header[1]!, 1];
  const charge = /^([^,[]+),\s*\S/.exec(line);
  if (charge) yield [charge[1]!, 1];
  // Market quickbar entry.
  const quick = /^-+\s*(.+?)(?:\s*\[.*\])?$/.exec(line);
  if (quick) yield [quick[1]!, null];
}

const SKIP = /^(?:\[empty [^\]]*\]|\++\s.*)$/i;

export function parseItemList(text: string, find: (name: string) => ItemType | null): ParseResult {
  const items = new Map<number, ParsedItem>();
  const unknown: ParseResult['unknown'] = [];
  let duplicates = 0;
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim() || SKIP.test(raw.trim())) return;
    for (const [name, qty] of guesses(raw)) {
      const type = normalizeName(name) ? find(name) : null;
      if (!type) continue;
      const had = items.get(type.id);
      if (had) {
        duplicates++;
        if (qty) had.qty = (had.qty ?? 0) + qty;
      } else items.set(type.id, { type, qty });
      return;
    }
    unknown.push({ line: i + 1, text: raw.trim() });
  });
  return { items: [...items.values()], unknown, duplicates };
}
