import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Analysis, Flag, Freshness, Liquidity, Risk } from '../core/analyze';
import { fmtAge, fmtDateTime, fmtIsk, fmtPrice, fmtQty, fmtShort } from '../core/format';
import { parseNumber } from '../core/parseNumber';
import type { ItemType } from '../core/sde';
import { ceilToTick, floorToTick, isValidPrice } from '../core/ticks';
import { sde, settingsStore, toast } from '../state/app';
import { localStore, useStore } from '../state/store';
import { hintFor, ROI } from './hints';
import { NavIcon, type IconName } from './icons';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Panel({ title, side, children, className, icon }: { title?: ReactNode; side?: ReactNode; children: ReactNode; className?: string; icon?: IconName }) {
  return (
    <section className={cx('panel', className)}>
      {(title || side) && (
        <header className="panel-head">
          <h2>{icon && <NavIcon name={icon} />}{title}</h2>
          {side && <div className="panel-side">{side}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/** Amount in the player's preferred notation, with the exact value on hover. */
export function Isk({ v, signed, className }: { v: number | null | undefined; signed?: boolean; className?: string }) {
  const full = useStore(settingsStore).fullNumbers;
  if (v === null || v === undefined) return <span className={className}>—</span>;
  return (
    <span className={cx('num', signed && (v > 0 ? 'pos' : v < 0 ? 'neg' : ''), className)} title={`${fmtIsk(v)} ISK`}>
      {signed && v > 0 ? '+' : ''}
      {full ? fmtIsk(v) : fmtShort(v)}
    </span>
  );
}

export function Stat({ label, children, note, tone }: { label: ReactNode; children: ReactNode; note?: ReactNode; tone?: 'pos' | 'neg' | 'accent' | undefined }) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd className={cx('num', tone)}>{children}</dd>
      {note && <small>{note}</small>}
    </div>
  );
}

export function Badge({ tone = 'dim', children, title }: { tone?: 'ok' | 'warn' | 'bad' | 'info' | 'dim'; children: ReactNode; title?: string }) {
  return <span className={`badge ${tone}`} title={title}>{children}</span>;
}

const RISK: Record<Risk, [string, 'ok' | 'warn' | 'bad']> = { low: ['Низький', 'ok'], medium: ['Середній', 'warn'], high: ['Високий', 'bad'] };
export const RiskBadge = ({ v, named }: { v: Risk; named?: boolean }) => <Badge tone={RISK[v][1]}>{named ? `Ризик ${RISK[v][0].toLowerCase()}` : RISK[v][0]}</Badge>;

const LIQ: Record<Liquidity, [string, 'ok' | 'info' | 'warn' | 'bad']> = { high: ['Висока', 'ok'], medium: ['Середня', 'info'], low: ['Низька', 'warn'], none: ['Невідома', 'bad'] };
export const LiquidityBadge = ({ v, named }: { v: Liquidity; named?: boolean }) => <Badge tone={LIQ[v][1]}>{named ? `Ліквідність ${LIQ[v][0].toLowerCase()}` : LIQ[v][0]}</Badge>;

const FRESH: Record<Freshness, [string, 'ok' | 'info' | 'warn']> = { fresh: ['Актуальні', 'ok'], aging: ['З кешу', 'info'], stale: ['Застарілі', 'warn'] };
export function FreshBadge({ a, now }: { a: Analysis; now: number }) {
  const [label, tone] = FRESH[a.freshness];
  return <Badge tone={tone} title={`Ордери створено ESI ${fmtDateTime(a.book.lastModified)}, отримано ${fmtDateTime(a.book.fetchedAt)}`}>{label}, {fmtAge(now - a.book.lastModified)}</Badge>;
}

export function ScoreBar({ v }: { v: number }) {
  return (
    <span className="score" title={`Оцінка ${v} зі 100. Це не гарантія прибутку.`}>
      <b className="num">{v}</b>
      <i><i style={{ width: `${v}%` }} /></i>
    </span>
  );
}

export function FlagList({ flags }: { flags: Pick<Flag, 'severity' | 'text'>[] }) {
  if (flags.length === 0) return <p className="dim">Попереджень немає.</p>;
  return (
    <ul className="flags">
      {flags.map((f, i) => (
        <li key={i} className={f.severity}>
          <span aria-label={f.severity === 'danger' ? 'Небезпека' : 'Увага'}>{f.severity === 'danger' ? '■' : '▲'}</span>
          {f.text}
        </li>
      ))}
    </ul>
  );
}

export function ItemIcon({ id, size = 32 }: { id: number; size?: 32 | 64 }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [id]);
  return (
    <span className={`icon s${size}`} aria-hidden="true">
      {!broken && <img src={`https://images.evetech.net/types/${id}/icon?size=${size * 2}`} width={size} height={size} loading="lazy" alt="" onError={() => setBroken(true)} />}
    </span>
  );
}

export function ItemLink({ id, name, size }: { id: number; name: string; size?: 32 | 64 }) {
  return (
    <a className="item-link" href={`#/item/${id}`}>
      <ItemIcon id={id} size={size ?? 32} />
      <span>{name}</span>
    </a>
  );
}

export async function copyText(text: string, what = 'Скопійовано'): Promise<boolean> {
  if (!text) {
    toast('Немає що копіювати', 'error');
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Clipboard API needs a secure context and focus; the old way works in more cases.
    const t = document.createElement('textarea');
    t.value = text;
    t.style.position = 'fixed';
    t.style.opacity = '0';
    document.body.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    if (!ok) {
      toast('Браузер заборонив копіювання', 'error');
      return false;
    }
  }
  toast(what);
  return true;
}

export function CopyButton({ text, children, className, disabled, onCopied }: { text: string | (() => string); children: ReactNode; className?: string; disabled?: boolean; onCopied?: () => void }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={cx('btn', className, done && 'copied')}
      disabled={disabled}
      onClick={async () => {
        const value = typeof text === 'function' ? text() : text;
        if (await copyText(value, value.includes('\n') ? 'Список скопійовано' : `Скопійовано: ${value}`)) {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
          onCopied?.();
        }
      }}
    >
      {children}
    </button>
  );
}

interface NumberInputProps {
  value: number;
  onChange: (v: number) => void;
  label?: string;
  ariaLabel?: string;
  suffix?: string;
  min?: number;
  max?: number;
  whole?: boolean;
  /** Adds checks and arrows for market price increments. */
  price?: boolean;
  className?: string;
  disabled?: boolean;
  /** Short explanation under the field. Without it the common hint for the label is used. */
  hint?: ReactNode;
}

/** ROI with its meaning on hover and long press. */
export const RoiTerm = () => <abbr className="term" title={ROI}>ROI</abbr>;

/** One line under a field that says what to enter, in plain words. */
function Hint({ id, text }: { id: string; text: ReactNode }) {
  return <small className="hint" id={id}>{text}</small>;
}

/** Text field for numbers: understands spaces, commas and "30m", and shows why a value is refused. */
export function NumberInput({ value, onChange, label, ariaLabel, suffix, min = 0, max = 1e15, whole, price, className, disabled, hint }: NumberInputProps) {
  const show = (v: number) => (price ? fmtPrice(v) : fmtIskPlain(v));
  const [text, setText] = useState(() => show(value));
  const [error, setError] = useState<string | null>(null);
  const focused = useRef(false);
  const last = useRef(value);
  const id = useId();
  const help = hint ?? hintFor(label);
  useEffect(() => {
    // A change from outside wins unless the player is typing that very value.
    if (!focused.current || last.current !== value) {
      setText(show(value));
      setError(null);
      last.current = value;
    }
  }, [value]);

  const check = (t: string): [number | null, string | null] => {
    const n = parseNumber(t);
    if (n === null) return [null, 'Введіть число'];
    if (whole && !Number.isInteger(n)) return [null, 'Потрібне ціле число'];
    if (n < min) return [null, `Не менше ${fmtQty(min)}`];
    if (n > max) return [null, `Не більше ${fmtShort(max)}`];
    return [n, null];
  };
  const invalidTick = price && !error && value > 0 && !isValidPrice(value);
  return (
    <div className={cx('field', className, (error || invalidTick) && 'invalid')}>
      {label && <label htmlFor={id}>{label}</label>}
      <span className="input">
        <input
          id={id}
          type="text"
          inputMode={whole ? 'numeric' : 'decimal'}
          autoComplete="off"
          aria-label={label ? undefined : ariaLabel}
          aria-invalid={!!error}
          aria-describedby={help ? `${id}-hint` : undefined}
          disabled={disabled}
          value={text}
          onFocus={(e) => {
            focused.current = true;
            e.currentTarget.select();
          }}
          onChange={(e) => {
            setText(e.target.value);
            const [n, problem] = check(e.target.value);
            setError(problem);
            if (n !== null) {
              last.current = n;
              onChange(n);
            }
          }}
          onBlur={() => {
            focused.current = false;
            setError(null);
            setText(show(value));
          }}
        />
        {suffix && <em>{suffix}</em>}
      </span>
      {error && <small className="err" role="alert">{error}</small>}
      {help && !error && <Hint id={`${id}-hint`} text={help} />}
      {invalidTick && (
        <small className="err">
          Крок ціни:{' '}
          {[floorToTick(value), ceilToTick(value)].map((p) => (
            <button key={p} type="button" className="link" onClick={() => onChange(p)}>{fmtPrice(p)}</button>
          ))}
        </small>
      )}
    </div>
  );
}
const fmtIskPlain = (v: number) => new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 4 }).format(v);

export function Select<T extends string | number>({ label, value, options, onChange, className, hint }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; className?: string; hint?: ReactNode }) {
  const id = useId();
  const help = hint ?? hintFor(label);
  return (
    <div className={cx('field', className)}>
      <label htmlFor={id}>{label}</label>
      <select id={id} aria-describedby={help ? `${id}-hint` : undefined} value={String(value)} onChange={(e) => onChange(options.find(([v]) => String(v) === e.target.value)![0])}>
        {options.map(([v, text]) => <option key={String(v)} value={String(v)}>{text}</option>)}
      </select>
      {help && <Hint id={`${id}-hint`} text={help} />}
    </div>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={String(v)} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  );
}

export function Progress({ done, total, label }: { done: number; total: number; label: string }) {
  return (
    <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={label}>
      <i style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      <span>{label}</span>
    </div>
  );
}

export function Confirm({ title, children, confirm, danger, onConfirm, onClose }: { title: string; children: ReactNode; confirm: string; danger?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Dialog title={title} onClose={onClose} footer={
      <>
        <button type="button" className="btn" onClick={onClose}>Відмінити</button>
        <button type="button" className={cx('btn', danger ? 'danger' : 'primary')} onClick={() => { onConfirm(); onClose(); }}>{confirm}</button>
      </>
    }>
      {children}
    </Dialog>
  );
}

export function Dialog({ title, children, footer, onClose, wide }: { title: string; children: ReactNode; footer?: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog ref={ref} className={cx(wide && 'wide')} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-body">
        <header><h2>{title}</h2><button type="button" className="btn ghost" aria-label="Закрити" onClick={onClose}>✕</button></header>
        <div className="dialog-content">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </dialog>
  );
}

/** Finds an item by a part of its name. */
export function ItemSearch({ onPick, placeholder = 'Знайти предмет' }: { onPick: (t: ItemType) => void; placeholder?: string }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const found = useMemo(() => sde().search(q), [q]);
  const listId = useId();
  const pick = (t: ItemType | undefined) => {
    if (!t) return;
    onPick(t);
    setQ('');
  };
  return (
    <div className="search">
      <input
        type="search"
        role="combobox"
        aria-expanded={found.length > 0}
        aria-controls={listId}
        aria-label={placeholder}
        placeholder={placeholder}
        autoComplete="off"
        value={q}
        onChange={(e) => { setQ(e.target.value); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(found.length - 1, a + 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
          if (e.key === 'Enter') { e.preventDefault(); pick(found[active]); }
          if (e.key === 'Escape') setQ('');
        }}
      />
      {q.trim().length > 1 && (
        <ul id={listId} role="listbox">
          {found.length === 0 && <li className="dim">Такого предмета на ринку немає</li>}
          {found.map((t, i) => (
            <li key={t.id} role="option" aria-selected={i === active} onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(t); }}>
              <ItemIcon id={t.id} /> {t.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function download(name: string, text: string, type: string): void {
  // The mark makes spreadsheets read CSV as UTF-8.
  const url = URL.createObjectURL(new Blob([type === 'text/csv' ? '﻿' + text : text], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  toast(`Збережено ${name}`);
}

export const fileStamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

/**
 * Empty state: why nothing is shown and what to do next. With only children it stays the old quiet line;
 * with a title it becomes a proper empty state with an icon and the main action.
 */
export function Empty({ children, title, icon, action }: { children?: ReactNode; title?: ReactNode; icon?: IconName; action?: ReactNode }) {
  if (!title) return <div className="empty">{icon && <span className="empty-icon"><NavIcon name={icon} /></span>}{children}</div>;
  return (
    <div className="empty rich">
      <span className="empty-icon"><NavIcon name={icon ?? 'info'} /></span>
      <b className="empty-title">{title}</b>
      {children && <div className="empty-text">{children}</div>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

/**
 * Header of a workspace page: what it is for in one line, its main actions on the right. `hero` adds the quiet
 * procedural starfield of the Command Center, for workspace front pages only.
 */
export function PageHeader({ icon, title, lead, actions, meta, hero }: { icon?: IconName; title: ReactNode; lead?: ReactNode; actions?: ReactNode; meta?: ReactNode; hero?: boolean }) {
  return (
    <header className={cx('page-header', hero && 'starfield')}>
      {icon && <span className="ph-icon"><NavIcon name={icon} /></span>}
      <div className="ph-text">
        <h1>{title}</h1>
        {lead && <p>{lead}</p>}
        {meta && <div className="ph-meta">{meta}</div>}
      </div>
      {actions && <div className="ph-actions">{actions}</div>}
    </header>
  );
}

/** A headline number in a card, as on the Command Center. */
export function Metric({ icon, label, note, tone, children }: { icon: IconName; label: ReactNode; note?: ReactNode; tone?: 'pos' | 'neg' | 'accent' | 'amber'; children: ReactNode }) {
  return (
    <section className={cx('card kpi', tone && `kpi-${tone}`)}>
      <span className="kpi-icon"><NavIcon name={icon} /></span>
      <div className="kpi-body">
        <span className="kpi-label">{label}</span>
        <span className="kpi-value">{children}</span>
        {note && <small className="dim">{note}</small>}
      </div>
    </section>
  );
}

/** Links of one level below a page or module, scrolls sideways on a phone. */
export function SubNav({ label, items, current, className }: { label: string; items: readonly (readonly [path: string, label: string])[]; current: string; className?: string }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const at = ref.current?.querySelector<HTMLElement>('[aria-current]');
    if (at) ref.current!.scrollLeft = at.offsetLeft - ref.current!.offsetLeft - 40;
  }, [current]);
  return (
    <nav ref={ref} className={cx('subnav', className)} aria-label={label}>
      {items.map(([path, text]) => <a key={path} href={`#/${path}`} aria-current={path === current ? 'page' : undefined}>{text}</a>)}
    </nav>
  );
}

// ---------- simple and expert mode

type Mode = 'simple' | 'expert';
/** Mode of each page that has one. Simple by default; the calculation is the same in both. */
export const modeStore = localStore<Record<string, Mode>>('nexora.modes', (v) => {
  const out: Record<string, Mode> = {};
  if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, m] of Object.entries(v)) if (m === 'expert' || m === 'simple') out[k] = m;
  return out;
});
export const useExpert = (page: string): boolean => useStore(modeStore)[page] === 'expert';
const setMode = (page: string, m: Mode) => modeStore.set((s) => ({ ...s, [page]: m }));

export function ModeSwitch({ page }: { page: string }) {
  const expert = useExpert(page);
  return <Segmented label="Режим сторінки" value={expert ? 'expert' : 'simple'} options={[['simple', 'Простий'], ['expert', 'Експертний']]} onChange={(m) => setMode(page, m)} />;
}

/** Shown only in expert mode. In simple mode one line says what is hidden and that it still counts. */
export function ExpertOnly({ page, what, changed, summary, children }: { page: string; what: string; changed?: boolean; summary?: ReactNode; children: ReactNode }) {
  const expert = useExpert(page);
  if (expert) return <>{children}</>;
  return (
    <p className="expert-hidden">
      <span>{summary ? <>{summary}. </> : null}{what}: приховано в простому режимі{changed ? <>, <b>змінено вручну</b></> : ''}. Розрахунок {changed ? 'враховує ваші значення' : 'їх враховує'}.</span>
      <button type="button" className="link" onClick={() => setMode(page, 'expert')}>Показати</button>
    </p>
  );
}
