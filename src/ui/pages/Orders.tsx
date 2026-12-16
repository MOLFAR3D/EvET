import { useEffect, useMemo, useState } from 'react';
import { fmtPct, fmtPrice, fmtQty } from '../../core/format';
import { BRAND } from '../../core/brand';
import { readQueue } from '../../core/backup';
import { planText } from '../../core/exports';
import { buildQueue, mergeQueue, multibuyText, multisellPricesText, plainNumber, quickbarText, STATUS_LABELS, type OrderStatus, type PlannedOrder } from '../../core/orderGen';
import { basketStore, currentHub, queueStore, settingsStore, toast } from '../../state/app';
import { createStore, useStore } from '../../state/store';
import { Badge, Confirm, CopyButton, cx, Empty, Isk, ItemIcon, NumberInput, Panel, Select, Segmented, PageHeader } from '../components';
import { legacySpec, planSource } from '../ExportDialog';
import { usePageExport } from '../AiExport';

type Tab = 'queue' | 'guided' | 'clipboard' | 'plan';
const view = createStore<{ tab: Tab; index: number }>({ tab: 'queue', index: 0 });
const STATUSES = Object.entries(STATUS_LABELS) as [OrderStatus, string][];
const STATUS_TONE: Record<OrderStatus, 'dim' | 'info' | 'warn' | 'ok' | 'bad'> = { planned: 'dim', placed: 'info', partial: 'warn', done: 'ok', cancelled: 'bad', skipped: 'bad' };

const update = (id: string, p: Partial<PlannedOrder>) => queueStore.set((q) => q.map((o) => (o.id === id ? { ...o, ...p } : o)));
const setStatus = (o: PlannedOrder, status: OrderStatus) =>
  update(o.id, { status, filledQty: status === 'done' ? o.qty : status === 'partial' ? Math.max(1, Math.min(o.filledQty, o.qty - 1)) : status === 'planned' || status === 'placed' ? 0 : o.filledQty });

const action = (o: PlannedOrder) => (o.side === 'buy' ? (o.immediate ? 'Купити одразу' : 'Ордер купівлі') : o.immediate ? 'Продати одразу' : 'Ордер продажу');

function Fields({ o, big }: { o: PlannedOrder; big?: boolean }) {
  const c = big ? 'big-copy' : 'small';
  return (
    <div className={cx('copy-fields', big && 'big')}>
      <CopyButton className={c} text={o.name}>{big && <small>Назва</small>}<span>{big ? o.name : 'Назва'}</span></CopyButton>
      <CopyButton className={c} text={String(o.qty)}>{big && <small>Кількість</small>}<span className="num">{fmtQty(o.qty)}</span></CopyButton>
      <CopyButton className={c} text={plainNumber(o.price)}>{big && <small>Ціна за одиницю</small>}<span className="num">{fmtPrice(o.price)}</span></CopyButton>
    </div>
  );
}

function Queue({ queue }: { queue: PlannedOrder[] }) {
  return (
    <ol className="queue">
      {queue.map((o) => (
        <li key={o.id} className={cx('order', o.side, o.status)}>
          <div className="order-main"><ItemIcon id={o.typeId} /><div><b>{o.name}</b><span className={cx('side', o.side)}>{action(o)}</span></div></div>
          <Fields o={o} />
          <dl className="order-facts">
            <div><dt>Комісія</dt><dd><Isk v={o.immediate ? 0 : o.brokerFee} /></dd></div>
            {o.side === 'buy' ? <div><dt>Капітал</dt><dd><Isk v={o.capital} /></dd></div> : <div><dt>Податок</dt><dd><Isk v={o.salesTax} /></dd></div>}
            {o.side === 'buy' && <div><dt>Ціль продажу</dt><dd>{fmtPrice(o.targetSell)} <CopyButton className="tiny" text={plainNumber(o.targetSell)}>копія</CopyButton></dd></div>}
            <div><dt>Прибуток пари</dt><dd><Isk v={o.potentialProfit} signed /></dd></div>
          </dl>
          <div className="order-status">
            <Select label="Стан" value={o.status} options={STATUSES} onChange={(v) => setStatus(o, v)} />
            {o.status === 'partial' && <NumberInput label="Виконано" whole min={0} max={o.qty} value={o.filledQty} onChange={(filledQty) => update(o.id, { filledQty })} />}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Guided({ queue }: { queue: PlannedOrder[] }) {
  const { index } = useStore(view);
  const i = Math.min(index, queue.length - 1);
  const o = queue[i]!;
  const move = (n: number) => view.set((v) => ({ ...v, index: Math.min(queue.length - 1, Math.max(0, n)) }));
  const handled = queue.filter((x) => x.status !== 'planned').length;
  const mark = (status: OrderStatus) => {
    setStatus(o, status);
    const next = queue.findIndex((x, n) => n > i && x.status === 'planned');
    if (next >= 0) move(next);
    else if (queue.every((x, n) => n === i || x.status !== 'planned')) toast('Усі заплановані ордери опрацьовано');
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, select, textarea, dialog')) return;
      if (e.key === 'ArrowLeft') move(i - 1);
      if (e.key === 'ArrowRight') move(i + 1);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  return (
    <div className={cx('guided', o.side)}>
      <div className="guided-top">
        <span className={cx('side', o.side)}>{action(o)}</span>
        <span className="dim">Ордер {i + 1} з {queue.length}, опрацьовано {handled}</span>
        <Badge tone={STATUS_TONE[o.status]}>{STATUS_LABELS[o.status]}</Badge>
      </div>
      <div className="ticks" aria-hidden="true">{queue.map((x, n) => <i key={x.id} className={cx(x.status !== 'planned' && 'handled', n === i && 'current')} />)}</div>
      <div className="guided-name"><ItemIcon id={o.typeId} size={64} /><h2>{o.name}</h2></div>
      <Fields o={o} big />
      <dl className="stats compact">
        <div className="stat"><dt>Комісія брокера</dt><dd><Isk v={o.immediate ? 0 : o.brokerFee} /></dd></div>
        {o.side === 'buy' ? <div className="stat"><dt>Капітал</dt><dd><Isk v={o.capital} /></dd></div> : <div className="stat"><dt>Податок при продажу</dt><dd><Isk v={o.salesTax} /></dd></div>}
        <div className="stat"><dt>Потенційний прибуток</dt><dd><Isk v={o.potentialProfit} signed /></dd></div>
      </dl>
      <div className="guided-actions">
        <button type="button" className="btn" disabled={i === 0} onClick={() => move(i - 1)}>Попередній ордер</button>
        <button type="button" className="btn primary" onClick={() => mark(o.immediate ? 'done' : 'placed')}>{o.immediate ? 'Позначити виконаним' : 'Позначити виставленим'}</button>
        <button type="button" className="btn" onClick={() => mark('skipped')}>Пропустити</button>
        <button type="button" className="btn" disabled={i === queue.length - 1} onClick={() => move(i + 1)}>Наступний ордер</button>
      </div>
      <p className="dim">Позначка «виставлено» записує лише ваше підтвердження. Гру програма не бачить і нічого в ній не натискає. Між ордерами можна переходити стрілками.</p>
    </div>
  );
}

function ClipboardTab({ queue }: { queue: PlannedOrder[] }) {
  const buys = queue.filter((o) => o.side === 'buy');
  const sells = queue.filter((o) => o.side === 'sell' && !o.immediate);
  const multibuy = multibuyText(buys);
  const prices = multisellPricesText(sells);
  const quickbar = quickbarText([...new Set(queue.map((o) => o.name))], BRAND.name);
  return (
    <div className="clip">
      <section>
        <h3>Ціни для масового продажу</h3>
        <p>Коли предмети вже у вашому ангарі: виділіть їх, відкрийте Sell Items і натисніть «Import prices from clipboard». Кількість і термін ордерів перевірте у вікні гри.</p>
        <pre>{prices || 'У плані немає ордерів продажу.'}</pre>
        <CopyButton className="primary" text={prices} disabled={!prices}>Копіювати ціни продажу</CopyButton>
      </section>
      <section>
        <h3>Купити все одразу: Multibuy</h3>
        <p>Вікно гри «Купить предметы» (Multibuy), кнопка імпорту з буфера. Формат: назва й кількість у рядку.</p>
        <p className="notice danger">Multibuy купує одразу в наявних ордерів продажу за ринковими цінами. Він не створює пасивні ордери купівлі й не знає ваших запланованих цін. Для стратегії «ордер купівлі → ордер продажу» він не підходить.</p>
        <pre>{multibuy || 'Немає купівель.'}</pre>
        <CopyButton text={multibuy} disabled={!multibuy}>Копіювати для Multibuy</CopyButton>
      </section>
      <section>
        <h3>Закладки ринку: Quickbar</h3>
        <p>Quickbar це закладки у вікні ринку: тека «{BRAND.name}» з усіма предметами плану, щоб швидко відкривати їхні ціни. Вставляється лише у вікні ринку: Quickbar → Import Quickbar. У вікно «Купить предметы» (Multibuy) цей список не підходить, гра відповість «Не удалось распознать».</p>
        <pre>{quickbar}</pre>
        <CopyButton text={quickbar}>Копіювати для Quickbar</CopyButton>
      </section>
      <section>
        <h3>Масові пасивні ордери купівлі</h3>
        <p>Клієнт не має імпорту кількох ордерів купівлі з власними цінами: такої функції немає ні в офіційних описах оновлень, ні в текстах інтерфейсу версії 24.02. Виставляйте їх по одному, режим «По одному» для цього і створено.</p>
        <button type="button" className="btn" onClick={() => view.set((v) => ({ ...v, tab: 'guided' }))}>Відкрити режим «По одному»</button>
      </section>
      <p className="dim">Формати взято з офіційних описів оновлень EVE Online. У самому клієнті їх ще не випробувано, тож першого разу перевірте список перед підтвердженням.</p>
    </div>
  );
}

export function Orders() {
  const queue = useStore(queueStore);
  const basket = useStore(basketStore);
  const s = useStore(settingsStore);
  const { tab } = useStore(view);
  const [reset, setReset] = useState(false);
  const fresh = useMemo(() => buildQueue(basket, s), [basket, s]);
  const merged = useMemo(() => mergeQueue(fresh, queue), [fresh, queue]);
  // The reader gives both lists the same field order, saved data may differ in it.
  const changed = JSON.stringify(readQueue(merged)) !== JSON.stringify(readQueue(queue));
  const plan = planText(basket, s, currentHub(), Date.now());
  usePageExport(basket.length ? legacySpec(planSource(basket, merged), { id: 'orders', title: 'Черга ордерів для виставлення' }, 'Перевір цю чергу ордерів NEXORA: ціни, кількості, комісії й порядок виставлення. Скажи, які ордери ризиковані або зайві. Ордери виставляє гравець вручну.') : null);
  const generate = () => {
    queueStore.set(merged);
    view.set({ tab: tab === 'plan' ? 'queue' : tab, index: 0 });
    toast(`Ордерів у черзі: ${merged.length}`);
  };
  const done = queue.filter((o) => o.status === 'done').length;

  return (
    <>
      <PageHeader icon="orders" title="Генератор ордерів" lead="Черга виставлення: копіюйте ціни по одній і виставляйте ордери в грі самі." />
      {!basket.length && !queue.length ? <Panel><Empty icon="orders" title="Плану ще немає" action={<a className="btn primary" href="#/basket">Відкрити кошик</a>}><p>Спершу додайте предмети до кошика. NEXORA складе чергу, а ордери в грі виставляєте ви.</p></Empty></Panel> : (
        <>
          {changed && basket.length > 0 && (
            <div className="notice info bar">
              <span>{queue.length ? 'Кошик або комісії змінилися після створення черги. Позначені вами стани збережуться.' : `У кошику предметів: ${basket.length}. Створіть з них чергу ордерів.`}</span>
              <button type="button" className="btn primary" onClick={generate}>{queue.length ? 'Оновити чергу' : 'Генерувати ордери'}</button>
            </div>
          )}
          {queue.length > 0 && (
            <Panel
              title={`Черга: ${done} з ${queue.length} виконано (${fmtPct((done / queue.length) * 100, 0)})`}
              side={<button type="button" className="link" onClick={() => setReset(true)}>Почати нову чергу</button>}
            >
              <Segmented label="Вигляд" value={tab} onChange={(t) => view.set((v) => ({ ...v, tab: t }))} options={[['queue', 'Черга'], ['guided', 'По одному'], ['clipboard', 'Для клієнта EVE'], ['plan', 'План']]} />
              {tab === 'queue' && <Queue queue={queue} />}
              {tab === 'guided' && <Guided queue={queue} />}
              {tab === 'clipboard' && <ClipboardTab queue={queue} />}
              {tab === 'plan' && (
                <div>
                  <pre className="plan">{plan}</pre>
                  <div className="row wrap"><CopyButton className="primary" text={plan}>Копіювати план</CopyButton></div>
                  <p className="dim">CSV і JSON плану є у вікні експорту.</p>
                </div>
              )}
            </Panel>
          )}
        </>
      )}
      {reset && <Confirm title="Почати нову чергу?" confirm="Почати нову" danger onClose={() => setReset(false)} onConfirm={() => { queueStore.set(fresh); view.set({ tab: 'queue', index: 0 }); }}><p>Усі позначені стани ордерів буде стерто, а черга створиться заново з кошика. Ордери в самій грі не зміняться.</p></Confirm>}
    </>
  );
}
