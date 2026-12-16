import { useId, useMemo, useState } from 'react';
import { fmtDateTime } from '../core/format';
import { globalSearch, HIT_LABELS, type Hit } from '../core/search';
import { focusGasSite, go, operationStore, refQuery, sde } from '../state/app';
import { industryPrefs, industryStore, loadIndustry, setIndustry } from '../state/industry';
import { useStore } from '../state/store';
import { ItemIcon } from './components';
import { MODULES } from './modules';

const PAGE_HITS = MODULES.flatMap((m) => m.groups.flatMap((g) => g.pages.map((p) => ({ label: p.label, sub: g.label === p.label ? m.label : `${m.label} · ${g.label}`, path: p.page }))));

/** Opens what a hit points to, setting the page's own search or selection first. */
function open(h: Hit): void {
  const ind = industryStore.get();
  if (h.focus && h.kind === 'gas-site') focusGasSite(h.focus);
  else if (h.focus) refQuery.set(h.focus);
  if (h.kind === 'blueprint' && h.typeId && ind) {
    const bp = ind.byProduct.get(h.typeId);
    if (bp) setIndustry({ blueprintId: bp.id });
  }
  if (h.kind === 'pi' && h.typeId) setIndustry({ pi: { ...industryPrefs.get().pi, outputId: h.typeId } });
  if (h.kind === 'item' && h.typeId) return go('item', h.typeId);
  location.hash = `#/${h.path}`;
}

/** Search across items, blueprints, ore, gas, sites, wormholes, planetary commodities and the journal. */
export function GlobalSearch({ placeholder = 'Пошук: сторінка, предмет, сайт, червоточина (Ctrl K)' }: { placeholder?: string }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const ind = useStore(industryStore);
  const ops = useStore(operationStore);
  const listId = useId();
  const found = useMemo(() => globalSearch(q, {
    sde: sde(), operations: ops, date: fmtDateTime, pages: PAGE_HITS,
    industry: ind ? { buildable: (id) => ind.byProduct.has(id), piTier: (id) => ind.pi.tier.get(id) ?? null, names: ind.names } : undefined,
  }), [q, ind, ops]);
  const pick = (h: Hit | undefined) => {
    if (!h) return;
    open(h);
    setQ('');
  };
  return (
    <div className="search global-search">
      <input
        type="search" role="combobox" aria-expanded={found.length > 0} aria-controls={listId} aria-label={placeholder} placeholder={placeholder} autoComplete="off" value={q}
        // Industry names are loaded on first use only, never at startup.
        onFocus={() => { if (!industryStore.get()) void loadIndustry().catch(() => {}); }}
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
          {found.length === 0 && <li className="dim">Нічого не знайдено. Назви предметів англійською або російською, як у клієнті.</li>}
          {found.map((h, i) => (
            <li key={`${h.kind}:${h.label}:${h.path}`} role="option" aria-selected={i === active} onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(h); }}>
              {h.typeId && sde().types.has(h.typeId) ? <ItemIcon id={h.typeId} /> : <span className="hit-dot" aria-hidden />}
              <span className="hit-text">{h.label}<small className="dim"> {h.sub}</small></span>
              <span className="hit-kind">{HIT_LABELS[h.kind]}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
