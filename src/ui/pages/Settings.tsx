import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BACKUP_FORMAT, BACKUP_VERSION, readBackup, readSettingsFile } from '../../core/backup';
import { BRAND, FILE_PREFIX } from '../../core/brand';
import { BUDGET_MODES, capitalBreakdown } from '../../core/capital';
import { ledgerCapital } from '../../core/ledger';
import { useLedger } from '../../state/ledger';
import { fmtAge, fmtQty } from '../../core/format';
import { DEFAULT_SETTINGS, PROFILES, sanitizeSettings, WEIGHT_LABELS, type RiskProfile, type ScoreKey, type Settings as S } from '../../core/settings';
import { PERIODS } from '../../core/stats';
import { cacheCount } from '../../data/db';
import { backupNow, basketStore, clearMarketCache, journalStore, queueStore, resetSettings, restoreBackup, sde, settingsStore, toast, watchStore, budgetStore, clock } from '../../state/app';
import { accountsStore, activeStore, characterStore } from '../../state/capsuleer';
import { applyUpdate, checkForUpdate, install, pwa } from '../../pwa/register';
import { useStore } from '../../state/store';
import { BOOT_MODE_LABELS, type BootMode } from '../../core/boot';
import { bootStore, bootSound, playBoot } from '../boot';
import { Confirm, download, ExpertOnly, fileStamp, Isk, ModeSwitch, NumberInput, Panel, Segmented, Select, Stat, PageHeader } from '../components';

const CHECK_TEXT = {
  latest: 'У вас найновіша версія.',
  found: 'Знайдено нову версію, завантажуємо.',
  error: 'Не вдалося перевірити: немає зв\'язку з сайтом.',
  unsupported: 'Цей браузер не підтримує оновлення у фоні. Перезавантажте сторінку, щоб отримати нову версію.',
} as const;

function CapitalPanel({ s, set }: { s: S; set: (p: Partial<S>) => void }) {
  const b = useStore(budgetStore);
  const now = useStore(clock);
  const accounts = useStore(accountsStore);
  const active = useStore(activeStore);
  const chars = useStore(characterStore);
  const acc = accounts.find((a) => a.characterId === active) ?? null;
  const data = acc ? chars[acc.characterId] : undefined;
  const orders = data?.orders;
  const built = useLedger(data);
  const ledger = built ? ledgerCapital(built.ledger, built.inventory, now) : null;
  const c = capitalBreakdown(b.balance, orders?.value ?? [], b, s.budgetReserve, ledger);
  return (
    <Panel title="Торговий бюджет">
      <Segmented label="Як рахувати бюджет" value={s.budgetMode} options={BUDGET_MODES} onChange={(budgetMode) => set({ budgetMode })} />
      <div className="fields">
        {s.budgetMode === 'walletPercent' && <NumberInput label="Відсоток гаманця" suffix="%" min={1} max={100} value={s.budgetPercent} onChange={(budgetPercent) => set({ budgetPercent })} />}
        {s.budgetMode === 'walletReserve' && <NumberInput label="Резерв" suffix="ISK" value={s.budgetReserve} onChange={(budgetReserve) => set({ budgetReserve })} />}
        <NumberInput label={s.budgetMode === 'manual' ? 'Торговий бюджет' : 'Бюджет, якщо гаманець невідомий'} suffix="ISK" value={s.budget} onChange={(budget) => set({ budget })} />
      </div>
      <dl className="stats">
        <Stat label="Бюджет для торгівлі" tone="accent" note={b.note}><Isk v={b.budget} /></Stat>
        {acc && <Stat label="Вільно для нових угод" note={c.availableNote}><Isk v={c.available} /></Stat>}
        {b.fetchedAt !== null && <Stat label="Баланс гаманця" note={`ESI, отримано ${fmtAge(now - b.fetchedAt)}`}><Isk v={b.balance} /></Stat>}
      </dl>
      {b.source === 'fallback' && <p className="notice warn">{b.note}</p>}
      {b.budget > s.totalCapital && <p className="notice warn">Торговий бюджет більший за загальний капітал, введений у профілі.</p>}
      {acc && b.balance !== null && (
        <details>
          <summary>Розбивка капіталу {acc.name}</summary>
          <dl className="stats">
            <Stat label="Гаманець"><Isk v={c.balance} /></Stat>
            {c.reserve > 0 && <Stat label="Резерв" note="не йде в торгівлю"><Isk v={c.reserve} /></Stat>}
            <Stat label="В ордерах купівлі" note={`ескроу, ${c.buyOrders} ордерів`}><Isk v={c.escrow} /></Stat>
            <Stat label="Ще доплатити за купівлі" note="понад ескроу, якщо всі виконаються"><Isk v={c.buyOutstanding} /></Stat>
            <Stat label="Виставлено на продаж" note={`${c.sellOrders} ордерів, за їхніми цінами до податку`}><Isk v={c.sellListed} /></Stat>
            <Stat label="Товар за собівартістю" note="за обліком угод; з реальним майном не звірено">{c.inventoryAtCost === null ? 'не звірено' : <Isk v={c.inventoryAtCost} />}</Stat>
            <Stat label="Реалізований прибуток, 30 днів" note="з угод, де відома ціна купівлі">{c.realized30 === null ? 'не звірено' : <Isk v={c.realized30} signed />}</Stat>
            <Stat label="Разом" note="гаманець + ескроу + ордери продажу"><Isk v={c.total} /></Stat>
          </dl>
          <p className="dim">{orders ? `Ордери з ESI, отримано ${fmtAge(now - orders.fetchedAt)}. Ордери корпорації не враховано.` : 'Ордери не синхронізовано: потрібен дозвіл «Ринок».'} Майно поза ордерами тут не рахується, його оцінка на сторінці <a href="#/assets">Майно</a>.</p>
        </details>
      )}
    </Panel>
  );
}

function AppPanel() {
  const p = useStore(pwa);
  return (
    <Panel title="Застосунок">
      <p>Версія {BRAND.version}. {p.installed ? 'Відкрито як встановлений застосунок.' : 'Відкрито в браузері.'}</p>
      <p className="dim">{p.offlineReady ? 'Застосунок збережено на пристрої: довідники розвідки, руди й газу, калькулятори та ваші записи відкриваються без мережі. Ціни без мережі беруться з кешу ринку з позначкою віку.' : 'Робота без мережі ще не готова: відкрийте сторінку з мережею й зачекайте кілька секунд.'}</p>
      <div className="toolbar">
        {p.canInstall && !p.installed && <button type="button" className="btn primary" onClick={() => void install()}>Встановити NEXORA</button>}
        {p.updateReady && <button type="button" className="btn primary" onClick={applyUpdate}>Оновити до нової версії</button>}
        {!p.updateReady && <button type="button" className="btn" disabled={p.updating} onClick={() => void checkForUpdate()}>{p.updating ? 'Завантажуємо нову версію…' : 'Перевірити оновлення'}</button>}
      </div>
      {p.lastCheck && !p.updating && !p.updateReady && <p className="dim" role="status">{CHECK_TEXT[p.lastCheck.result]}</p>}
      <p className="dim">Відкрите вікно саме перевіряє оновлення кожні 15 хвилин і щоразу, коли ви до нього повертаєтеся.</p>
      {!p.canInstall && !p.installed && <p className="dim">Якщо кнопки встановлення немає, браузер не пропонує її зараз. У Chrome на Android: меню ⋮ → «Додати на головний екран» або «Установити застосунок». У Chrome і Edge на комп'ютері: значок встановлення в адресному рядку.</p>}
      <p className="dim">Встановлення й оновлення не стирають кошик, журнал, налаштування й кеш: вони лежать у сховищі цього сайту.</p>
    </Panel>
  );
}

/** The trading budget as its own page in Economy (CLARITY). The same settings as before. */
export function Budget() {
  const s = useStore(settingsStore);
  const set = (p: Partial<S>) => settingsStore.set((x) => sanitizeSettings({ ...x, ...p }));
  return (
    <>
      <PageHeader icon="budget" title="Торговий бюджет" lead="Скільки ISK іде на торгівлю й скільки капіталу вільно. Від бюджету залежать рекомендовані кількості." />
      <CapitalPanel s={s} set={set} />
    </>
  );
}

function StartupPanel() {
  const b = useStore(bootStore);
  const set = (p: Partial<typeof b>) => bootStore.set({ ...b, ...p });
  return (
    <Panel title="Запуск застосунку">
      <div className="fields">
        <Select label="Заставка запуску" value={b.mode} options={Object.entries(BOOT_MODE_LABELS) as [BootMode, string][]} onChange={(mode) => set({ mode })}
          hint="CINEMATIC триває близько 3 с, QUICK менше секунди. INSTANT відкриває застосунок одразу. Її завжди можна пропустити дотиком або клавішею Esc. Якщо в системі ввімкнено зменшення руху, показується нерухомий кадр." />
      </div>
      <label className="check"><input type="checkbox" checked={b.sound} onChange={(e) => { set({ sound: e.target.checked }); if (e.target.checked) bootSound('minimal', { volume: b.volume }); }} /> Звук запуску</label>
      <div className="field">
        <label htmlFor="boot-volume">Гучність: {Math.round(b.volume * 100)}%</label>
        <input id="boot-volume" type="range" min={0} max={100} step={5} value={Math.round(b.volume * 100)} disabled={!b.sound}
          onChange={(e) => set({ volume: Number(e.target.value) / 100 })} onPointerUp={() => bootSound('minimal', { volume: bootStore.get().volume })} />
      </div>
      <p className="dim">Синтезований звук, без файлів і мережі, типово вимкнений. Якщо браузер не дозволяє звук до першого дотику, на заставці з'явиться позначка, а дзвін пролунає від дотику. Повторних запитів немає, застосунок працює й без звуку.</p>
      <div className="toolbar">
        <button type="button" className="btn" onClick={() => playBoot({ preview: true })}>Переглянути заставку</button>
        <button type="button" className="btn" onClick={() => bootSound('full', { volume: b.volume })}>Прослухати звук</button>
      </div>
    </Panel>
  );
}

const saveJson = (name: string, v: unknown) => download(`${name}-${fileStamp()}.json`, JSON.stringify(v, null, 2), 'application/json');

function FileButton({ children, onText }: { children: ReactNode; onText: (text: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className="btn" onClick={() => ref.current!.click()}>{children}</button>
      <input ref={ref} type="file" accept="application/json,.json" hidden onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) onText(await f.text());
      }} />
    </>
  );
}

type Ask = { title: string; confirm: string; text: ReactNode; run: () => void | Promise<void> };

export function Settings() {
  const s = useStore(settingsStore);
  const basket = useStore(basketStore);
  const queue = useStore(queueStore);
  const journal = useStore(journalStore);
  const watch = useStore(watchStore);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [cached, setCached] = useState<number | null>(null);
  useEffect(() => void cacheCount().then(setCached, () => setCached(null)), []);
  const set = (p: Partial<S>) => settingsStore.set((x) => sanitizeSettings({ ...x, ...p }));
  const weightSum = Object.values(s.weights).reduce((a, b) => a + b, 0);

  const importSettings = (text: string) => {
    try {
      const next = readSettingsFile(text);
      setAsk({ title: 'Замінити налаштування?', confirm: 'Замінити', text: <p>Буде застосовано профіль «{next.profileName}» з файлу. Кошик, журнал і список спостереження не зміняться.</p>, run: () => settingsStore.set(next) });
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const importBackup = (text: string) => {
    try {
      const b = readBackup(text);
      setAsk({
        title: 'Відновити всі дані з файлу?', confirm: 'Замінити все',
        text: <><p>У файлі: кошик {b.basket.length}, черга {b.queue.length}, експериментів {b.journal.length}, спостереження {b.watchlist.length}.</p><p>Поточні дані буде замінено: кошик {basket.length}, черга {queue.length}, експериментів {journal.length}, спостереження {watch.length}.</p></>,
        run: async () => {
          await restoreBackup(text);
          toast('Дані відновлено');
        },
      });
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <>
      <PageHeader icon="settings" title="Налаштування" lead="Торговий профіль, податки, вигляд і резервна копія. Усе зберігається лише в цьому браузері." actions={<ModeSwitch page="settings" />} />
      <h2 className="part">Торгівля</h2>
      <div className="split">
        <Panel title="Торговий профіль">
          <div className="fields">
            <div className="field"><label htmlFor="profile">Назва профілю</label><span className="input"><input id="profile" maxLength={60} defaultValue={s.profileName} key={s.profileName} onBlur={(e) => set({ profileName: e.target.value })} /></span></div>
            <NumberInput label="Загальний капітал" suffix="ISK" value={s.totalCapital} onChange={(totalCapital) => set({ totalCapital })} />
            <NumberInput label="Слоти ордерів" whole min={1} max={305} value={s.orderSlots} onChange={(orderSlots) => set({ orderSlots })} />
            <NumberInput label="Мінімальний ROI" suffix="%" max={1000} value={s.minRoi} onChange={(minRoi) => set({ minRoi })} />
            <NumberInput label="Бажаний ROI" suffix="%" max={1000} value={s.preferredRoi} onChange={(preferredRoi) => set({ preferredRoi })} />
            <NumberInput label="Максимум на предмет" suffix="% бюджету" min={1} max={100} value={s.maxAllocation} onChange={(maxAllocation) => set({ maxAllocation })} />
            <NumberInput label="Мінімум на предмет" suffix="ISK" value={s.minAllocation} onChange={(minAllocation) => set({ minAllocation })} />
          </div>
          <p className="dim">Слоти: 5 базових, +4 за рівень Trade, +8 за Retail, +16 за Wholesale. Для Trade III це 17.</p>
        </Panel>
        <Panel title="Торговий бюджет"><p>Бюджет і вільний капітал тепер у розділі «Економіка», вкладка «Інструменти».</p><a className="btn" href="#/budget">Відкрити торговий бюджет</a></Panel>
        <Panel title="Податки та комісії">
          <div className="fields">
            <NumberInput label="Податок з продажу" suffix="%" max={50} value={s.fees.salesTax} onChange={(salesTax) => set({ fees: { ...s.fees, salesTax } })} />
            <NumberInput label="Брокер купівлі" suffix="%" max={50} value={s.fees.buyBroker} onChange={(buyBroker) => set({ fees: { ...s.fees, buyBroker } })} />
            <NumberInput label="Брокер продажу" suffix="%" max={50} value={s.fees.sellBroker} onChange={(sellBroker) => set({ fees: { ...s.fees, sellBroker } })} />
            <NumberInput label="Очікувано змін ціни купівлі" whole max={100} value={s.relist.buyTimes} onChange={(buyTimes) => set({ relist: { ...s.relist, buyTimes } })} />
            <NumberInput label="Очікувано змін ціни продажу" whole max={100} value={s.relist.sellTimes} onChange={(sellTimes) => set({ relist: { ...s.relist, sellTimes } })} />
            <NumberInput label="Знижка на зміну ордера" suffix="%" max={100} value={s.relist.discount} onChange={(discount) => set({ relist: { ...s.relist, discount } })} />
          </div>
          <p className="dim">Податок 7,5% без Accounting. Брокер 3% мінус 0,3% за рівень Broker Relations, ще менше зі стосунками. Точні ставки видно в грі, у вікні створення ордера. Формула перевиставлення взята з EVE University Wiki.</p>
          <p className="dim">Нові ставки діють для нових розрахунків. Предмети в кошику зберігають власні ставки, їх можна змінити там.</p>
        </Panel>
      </div>
      <ExpertOnly page="settings" what="Ринок і аналіз, вага чинників оцінки" changed={(['stationId', 'period', 'riskProfile', 'staleMinutes', 'historyPerMinute', 'historyBatch'] as const).some((k) => s[k] !== DEFAULT_SETTINGS[k]) || (Object.keys(s.weights) as ScoreKey[]).some((k) => s.weights[k] !== DEFAULT_SETTINGS.weights[k])}>
      <div className="split">
        <Panel title="Ринок і аналіз">
          <div className="fields">
            <Select label="Торгова станція" value={s.stationId} options={sde().hubs.map((h) => [h.stationId, h.name] as const)} onChange={(stationId) => set({ stationId })} />
            <Select label="Період історії" value={s.period} options={PERIODS.map((p) => [p, `${p} днів`] as const)} onChange={(period) => set({ period })} />
            <Select label="Профіль ризику" value={s.riskProfile} options={(Object.keys(PROFILES) as RiskProfile[]).map((k) => [k, PROFILES[k].label] as const)} onChange={(riskProfile) => set({ riskProfile })} />
            <NumberInput label="Застарілі після" suffix="хв" whole min={5} max={1440} value={s.staleMinutes} onChange={(staleMinutes) => set({ staleMinutes })} />
            <NumberInput label="Запитів історії на хвилину" whole min={5} max={90} value={s.historyPerMinute} onChange={(historyPerMinute) => set({ historyPerMinute })} />
            <NumberInput label="Кандидатів за один пошук" whole min={10} max={1000} value={s.historyBatch} onChange={(historyBatch) => set({ historyBatch })} />
          </div>
          <p className="dim">{PROFILES[s.riskProfile].about}</p>
          <p className="dim">ESI дозволяє 100 запитів історії на хвилину з однієї адреси, і цей ліміт спільний із запущеним клієнтом гри.</p>
        </Panel>
        <Panel title="Вага чинників оцінки">
          <div className="fields">
            {(Object.keys(WEIGHT_LABELS) as ScoreKey[]).map((k) => <NumberInput key={k} label={WEIGHT_LABELS[k]} max={100} value={s.weights[k]} onChange={(v) => set({ weights: { ...s.weights, [k]: v } })} />)}
          </div>
          <p className="dim">Сума ваг {fmtQty(weightSum)}. Вона може бути будь-якою: оцінка зводиться до 100.</p>
        </Panel>
      </div>
      </ExpertOnly>
      <h2 className="part">Вигляд і застосунок</h2>
      <div className="split">
        <Panel title="Вигляд">
          <label className="check"><input type="checkbox" checked={s.fullNumbers} onChange={(e) => set({ fullNumbers: e.target.checked })} /> Повні суми замість скорочених (30 000 000 замість 30 млн)</label>
          <label className="check"><input type="checkbox" checked={s.reduceMotion} onChange={(e) => set({ reduceMotion: e.target.checked })} /> Без анімацій</label>
        </Panel>
        <AppPanel />
        <StartupPanel />
        <ExpertOnly page="settings" what="Кеш ринку" changed={s.cacheDays !== DEFAULT_SETTINGS.cacheDays}>
        <Panel title="Кеш ринку">
          <div className="fields"><NumberInput label="Зберігати ринкові дані" suffix="дн." whole min={1} max={120} value={s.cacheDays} onChange={(cacheDays) => set({ cacheDays })} /></div>
          <p className="dim">{cached === null ? 'Кеш недоступний.' : `Записів у кеші: ${fmtQty(cached)}.`} Вік даних завжди видно поруч із цінами.</p>
          <button type="button" className="btn" onClick={() => setAsk({ title: 'Очистити кеш ринку?', confirm: 'Очистити', text: <p>Збережені ордери й історію цін доведеться завантажити знову. Кошик, журнал і налаштування лишаться.</p>, run: async () => { await clearMarketCache(); setCached(await cacheCount()); toast('Кеш очищено'); } })}>Очистити кеш</button>
        </Panel>
        </ExpertOnly>
      </div>
      <h2 className="part">Дані</h2>
      <Panel title="Резервна копія">
        <p>Усі дані зберігаються лише в цьому браузері. Очищення даних сайту їх знищить, тож час від часу зберігайте копію.</p>
        <div className="row wrap">
          <button type="button" className="btn primary" onClick={() => saveJson(`${FILE_PREFIX}-backup`, backupNow())}>Експорт усіх даних</button>
          <FileButton onText={importBackup}>Відновити з файлу</FileButton>
          <button type="button" className="btn" onClick={() => saveJson(`${FILE_PREFIX}-settings`, { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: new Date().toISOString(), settings: s })}>Експорт налаштувань</button>
          <FileButton onText={importSettings}>Імпорт налаштувань</FileButton>
          <button type="button" className="btn ghost" onClick={() => setAsk({ title: 'Відновити типові налаштування?', confirm: 'Відновити', text: <p>Капітал, комісії, ваги й решта налаштувань повернуться до профілю «ALPHA — NEXORA». Кошик і журнал не зміняться.</p>, run: () => { resetSettings(); toast('Типові налаштування відновлено'); } })}>Відновити типові</button>
        </div>
      </Panel>
      {ask && <Confirm title={ask.title} confirm={ask.confirm} danger onClose={() => setAsk(null)} onConfirm={() => void Promise.resolve(ask.run()).catch((e: Error) => toast(e.message, 'error'))}>{ask.text}</Confirm>}
    </>
  );
}
