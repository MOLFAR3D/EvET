import { useEffect, useMemo, useState } from 'react';
import { fmtAge, fmtDateTime } from '../../core/format';
import { clientConfig, NEURAL_PROMPTS, NEURAL_TOOLS } from '../../core/neural';
import { capitalBreakdown } from '../../core/capital';
import { ledgerCapital } from '../../core/ledger';
import { ledgerOf } from '../../state/ledger';
import { assertNoSecrets, buildSnapshot, previewSnapshot, PROFILE_CATEGORIES, PROFILE_HINTS, PROFILE_LABELS, SHARE_LABELS, type ShareCategory, type SnapshotInput, type SnapshotProfile } from '../../core/snapshot';
import { budgetStore, clock, journalStore, ledgerNotesStore, operationStore, sde, toast, tradeSettingsStore } from '../../state/app';
import { accountsStore, activeStore, characterStore, costMethodStore, omegaStore } from '../../state/capsuleer';
import { cloneSettings, loadPilotData, pilotDataStore } from '../../state/pilot';
import { hydrateMissions, importsStore, runsStore } from '../../state/missions';
import { localStore, useStore } from '../../state/store';
import { CopyButton, download, Panel, Stat, PageHeader, Metric } from '../components';

interface NeuralPrefs { profile: SnapshotProfile | 'custom'; categories: ShareCategory[]; hidePlaces: boolean; lastExport: number | null; serverPath: string; snapshotPath: string }
const ALL = Object.keys(SHARE_LABELS) as ShareCategory[];
const prefsStore = localStore<NeuralPrefs>('nexora.neural', (v) => {
  const r = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const s = (x: unknown, d: string) => (typeof x === 'string' ? x.slice(0, 300) : d);
  return {
    profile: typeof r.profile === 'string' && (r.profile === 'custom' || Object.hasOwn(PROFILE_LABELS, r.profile)) ? (r.profile as NeuralPrefs['profile']) : 'custom',
    categories: Array.isArray(r.categories) ? r.categories.filter((c): c is ShareCategory => ALL.includes(c as ShareCategory)) : ['profile', 'skills', 'wallet', 'orders', 'operations', 'omega'],
    hidePlaces: r.hidePlaces !== false,
    lastExport: typeof r.lastExport === 'number' ? r.lastExport : null,
    serverPath: s(r.serverPath, 'C:\\Users\\Pilot\\nexora\\nexora-mcp.mjs'),
    snapshotPath: s(r.snapshotPath, 'C:\\Users\\Pilot\\nexora\\nexora-snapshot.json'),
  };
});

export function Neural() {
  const p = useStore(prefsStore);
  const now = useStore(clock);
  const accounts = useStore(accountsStore);
  const [token, setToken] = useState('');
  const set = (x: Partial<NeuralPrefs>) => prefsStore.set((o) => ({ ...o, ...x }));
  const toggle = (c: ShareCategory) => set({ profile: 'custom', categories: p.categories.includes(c) ? p.categories.filter((x) => x !== c) : [...p.categories, c] });
  const pick = (profile: SnapshotProfile) => set({ profile, categories: [...PROFILE_CATEGORIES[profile]] });
  const pilot = useStore(pilotDataStore);
  useEffect(() => { loadPilotData().catch(() => undefined); void hydrateMissions(); }, []);
  const chars = useStore(characterStore);
  const make = (at: number) => buildSnapshot(snapshotInput(), p.categories, p.hidePlaces, at, p.profile);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const preview = useMemo(() => previewSnapshot(make(now)), [p.categories, p.hidePlaces, p.profile, pilot, chars, accounts]);
  const exportSnapshot = () => {
    const snap = make(Date.now());
    const text = JSON.stringify(snap);
    try {
      assertNoSecrets(text);
    } catch (e) {
      return toast(e instanceof Error ? e.message : String(e), 'error');
    }
    download('nexora-snapshot.json', text, 'application/json');
    set({ lastExport: Date.now() });
  };
  const config = clientConfig(p.serverPath, p.snapshotPath);
  const toolCount = NEURAL_TOOLS.reduce((n, g) => n + g.tools.length, 0);
  return (
    <>
      <PageHeader icon="neural" title="Neural Link" lead="Ваш ШІ-помічник (Claude, ChatGPT та інші з MCP) читає дані NEXORA напряму. Сервер працює на вашому комп'ютері й нічого не змінює в грі." />
      <div className="metrics">
        <Metric icon="neural" label="Знімок для ШІ" tone={p.lastExport ? 'accent' : 'amber'} note={p.lastExport ? fmtDateTime(p.lastExport) : 'збережіть знімок нижче'}>{p.lastExport ? fmtAge(Date.now() - p.lastExport) : 'ще немає'}</Metric>
        <Metric icon="bolt" label="Інструментів для ШІ" note="лише читання">{toolCount}</Metric>
        <Metric icon="settings" label="Сервер" note="Node.js 20+, один файл">на вашому ПК</Metric>
      </div>
      <div className="split">
        <Panel title="1. Що дозволено ШІ">
          <div className="row wrap">
            {(Object.keys(PROFILE_LABELS) as SnapshotProfile[]).map((k) => <button key={k} type="button" className={`btn${p.profile === k ? ' primary' : ''}`} title={PROFILE_HINTS[k]} onClick={() => pick(k)}>{PROFILE_LABELS[k]}</button>)}
          </div>
          <small className="dim">{p.profile === 'custom' ? 'Свій набір: позначте розділи нижче.' : PROFILE_HINTS[p.profile]}</small>
          <ul className="checks">
            {ALL.map((c) => <li key={c}><label><input type="checkbox" checked={p.categories.includes(c)} onChange={() => toggle(c)} /> {SHARE_LABELS[c]}</label></li>)}
            <li><label><input type="checkbox" checked={p.hidePlaces} onChange={(e) => set({ hidePlaces: e.target.checked })} /> <b>Приховати місця</b>: станції, системи й структури не потраплять у знімок</label></li>
          </ul>
          <p className="dim">Токени входу EVE ніколи не потрапляють у знімок: NEXORA перевіряє файл перед збереженням. Ринкові дані й довідники сервер бере з ESI та SDE сам.</p>
          <details open>
            <summary>Що буде у знімку</summary>
            <dl className="stats">{preview.map((r) => <Stat key={r.label} label={r.label}>{r.count ?? '—'}</Stat>)}</dl>
            {!pilot && <small className="dim">Довідник навичок і кораблів ще завантажується: без нього у знімку будуть лише id.</small>}
          </details>
          <button type="button" className="btn primary" disabled={!p.categories.length} onClick={exportSnapshot}>Зберегти знімок для Neural Link</button>
          <dl className="stats">
            <Stat label="Останній знімок">{p.lastExport ? fmtAge(now - p.lastExport) : 'ще не зберігали'}</Stat>
            <Stat label="Персонажів">{accounts.length}</Stat>
          </dl>
          {p.lastExport && <small className="dim">{fmtDateTime(p.lastExport)}. Дані в ШІ такі ж старі, як знімок: після синхронізації збережіть його знову, замінивши файл.</small>}
        </Panel>
        <Panel title="Можливості сервера">
          <dl className="stats">
            <Stat label="Інструментів" note="лише читання">{toolCount}</Stat>
            <Stat label="Шаблонів аналізу">{NEURAL_PROMPTS.length}</Stat>
            <Stat label="Ресурсів">11</Stat>
          </dl>
          {NEURAL_TOOLS.map((g) => <p key={g.group}><b>{g.group}</b>: <span className="dim">{g.tools.join(', ')}</span></p>)}
          <p><b>Шаблони</b>: <span className="dim">{NEURAL_PROMPTS.join(', ')}</span></p>
        </Panel>
      </div>
      <details className="fold">
        <summary><b>2. Сервер на комп'ютері</b> <span className="dim">встановити один раз</span></summary>
        <ol>
          <li>Встановіть Node.js 20 або новіший з nodejs.org.</li>
          <li>Завантажте сервер: <a href="./mcp/nexora-mcp.mjs" download="nexora-mcp.mjs">nexora-mcp.mjs</a> (один файл, близько 7 МБ, джерельний код у теці <code>mcp/</code> репозиторію).</li>
          <li>Покладіть сервер і знімок у теку на своєму комп'ютері та впишіть шляхи нижче. Вони лишаються в цьому браузері.</li>
        </ol>
        <div className="form-grid">
          <div className="field"><label>Шлях до nexora-mcp.mjs<input value={p.serverPath} onChange={(e) => set({ serverPath: e.target.value.slice(0, 300) })} /></label></div>
          <div className="field"><label>Шлях до nexora-snapshot.json<input value={p.snapshotPath} onChange={(e) => set({ snapshotPath: e.target.value.slice(0, 300) })} /></label></div>
        </div>
      </details>
      <details className="fold">
        <summary><b>3. Підключення клієнта</b> <span className="dim">Claude Desktop, Claude Code, інші клієнти MCP</span></summary>
        <p className="dim">Інструкції нижче відповідають специфікації MCP 2025-11-25. Сервер перевірено справжнім клієнтом MCP через stdio і HTTP. Підключення до конкретних програм Claude чи ChatGPT з NEXORA не перевірено.</p>
        <h3>Claude Desktop (Windows, macOS)</h3>
        <p className="dim">Settings → Developer → Edit Config відкриває <code>claude_desktop_config.json</code>. Додайте блок і перезапустіть Claude Desktop.</p>
        <pre className="code">{config}</pre>
        <CopyButton text={config}>Скопіювати налаштування</CopyButton>
        <h3>Claude Code</h3>
        <pre className="code">{`claude mcp add nexora -- node "${p.serverPath}" --snapshot "${p.snapshotPath}"`}</pre>
        <h3>Інші клієнти з локальним MCP (stdio)</h3>
        <p className="dim">Команда та сама: <code>node nexora-mcp.mjs --snapshot &lt;файл&gt;</code>. Журнал звернень: додайте <code>--log &lt;файл&gt;</code>, там будуть лише назви інструментів і час, без запитів і відповідей.</p>
        <h3>Клієнти через HTTP на цьому комп'ютері</h3>
        <p className="dim">Для клієнтів, що підключаються до локальної адреси через Streamable HTTP. Сервер слухає лише 127.0.0.1 і вимагає токен.</p>
        <div className="row">
          <button type="button" className="btn" onClick={() => setToken(Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join(''))}>Створити токен</button>
          {token && <CopyButton text={token}>Скопіювати токен</CopyButton>}
        </div>
        {token && <pre className="code">{`NEXORA_MCP_TOKEN=${token} node "${p.serverPath}" --http 8765 --snapshot "${p.snapshotPath}"\n# адреса: http://127.0.0.1:8765/mcp, заголовок Authorization: Bearer <токен>`}</pre>}
        <h3>ChatGPT і вебверсії, телефони</h3>
        <p className="notice warn">ChatGPT та вебверсії ШІ підключають лише віддалені MCP-сервери з публічною адресою HTTPS. Сервер на вашому комп'ютері їм недоступний, а телефони не запускають локальних серверів. Виставити приватні дані персонажа в інтернет можна лише з власним сервером і входом, а це платний хостинг, тому NEXORA цього не робить. Замість цього: Claude Desktop або інший локальний клієнт MCP. Підключення цих продуктів з NEXORA не перевірено.</p>
      </details>
      <details className="fold">
        <summary><b>Відкликати доступ</b></summary>
        <ul>
          <li>Видаліть файл знімка або збережіть новий, знявши всі позначки, крім потрібних: сервер перечитує файл при кожному запиті.</li>
          <li>Приберіть блок <code>nexora</code> з налаштувань клієнта або зупиніть процес сервера.</li>
          <li>Токен режиму HTTP діє, доки сервер запущений з ним. Новий запуск з іншим токеном скасовує старий.</li>
        </ul>
      </details>
    </>
  );
}

/** Everything the snapshot may draw from, read from the same stores the pages show. */
function snapshotInput(): SnapshotInput {
  const settings = tradeSettingsStore.get();
  const accounts = accountsStore.get();
  const characters = characterStore.get();
  const active = accounts.find((a) => a.characterId === activeStore.get()) ?? null;
  const data = active ? characters[active.characterId] : undefined;
  const budget = budgetStore.get();
  const now = clock.get();
  const built = ledgerOf(data);
  const ledger = built ? ledgerCapital(built.ledger, built.inventory, now) : null;
  const pilot = pilotDataStore.get();
  return {
    accounts, characters, settings, costMethod: costMethodStore.get(), operations: operationStore.get(), experiments: journalStore.get(), omega: omegaStore.get(),
    missions: { runs: runsStore.get(), imports: importsStore.get() },
    omegaUntil: cloneSettings.get().omegaUntil, ledgerNotes: ledgerNotesStore.get(),
    capital: { budget, breakdown: data ? capitalBreakdown(budget.balance, data.orders?.value ?? [], budget, settings.budgetReserve, ledger) : null },
    pilot: pilot ? { data: pilot, nameOf: (id) => sde().types.get(id)?.name ?? pilot.skills.get(id)?.name ?? pilot.names.get(id) ?? null, ruOf: (id) => pilot.skills.get(id)?.ru ?? null } : null,
  };
}
