# Експорт для ШІ: схема `nexora.analysis` v1

Кожна сторінка з розрахунками дає звіт, який зовнішній ШІ (ChatGPT, Claude, Gemini) читає без доступу до NEXORA. Звіт створюється на пристрої. NEXORA його нікуди не надсилає.

## Де що лежить

| Файл | Роль |
|---|---|
| `src/core/report.ts` | Схема, `buildReport`, серіалізатори Markdown, JSON і CSV, анонімізація, допоміжні `fact`, `isk`, `num`. Чистий модуль: без React, сховища й `Date.now()` |
| `src/ui/AiExport.tsx` | Діалог «Експорт для ШІ», кнопка у верхньому рядку (`PageExport`), реєстрація сторінки (`usePageExport`, `RegisterExport`) |
| `src/ui/reports/*.ts` | Спільні частини звітів: видобуток і газ, промисловість, сторінки пілота |
| `src/ui/ExportDialog.tsx` | `legacySpec`: загортає ринкові звіти 0.2 (ринок, кошик, журнал) у загальну схему, зберігаючи їхній JSON як `payload` |

## Формати

- **Markdown**: головний формат. Заголовок з версією й схемою, контекст персонажа, таблиці фактів «Параметр | Значення | Джерело | Примітка», розділи сторінки, джерела з часом і свіжістю, попередження, чого бракує, припущення, методика, обмеження, завдання для ШІ.
- **JSON**: та сама структура `Report`, поле `payload` несе дані модуля в його власній формі.
- **CSV**: лише таблиці звіту одна за одною з назвою. Доповнення, а не заміна звіту. Комірки, що починаються з `= + - @`, екрануються апострофом.
- **Копіювання**: Markdown у буфер обміну.

## Структура `Report`

```ts
{
  schema: 'nexora.analysis',
  schemaVersion: 1,
  app: { name: 'NEXORA', version: '0.7.0-beta.1' },
  generatedAt: '2026-12-15T14:39:34.258Z',   // ISO, UTC
  timezone: 'Europe/Kyiv',                    // пояс гравця
  anonymized: false,
  module: { id: 'manufacturing', title: 'Виробництво: Rifter' },
  character: { name, id, cloneState: 'alpha' | 'omega' | 'unknown', cloneSource: 'player' | 'unknown', skillsAt } | null,
  location?: Fact[],
  parameters?: Fact[],
  sections: [{ title, text?: string[], facts?: Fact[], tables?: ReportTable[] }],
  sources: [{ name, url?, at?: number | null, freshness?: 'fresh' | 'aging' | 'stale' | 'unknown' }],
  assumptions?: string[], warnings?: string[], missing?: string[], limitations?: string[], methodology?: string[],
  request: string,          // завдання для ШІ, своє для кожного модуля
  payload?: unknown          // дані модуля для програм і Neural Link
}
```

`Fact` = `{ label, value: string | number | boolean | null, unit?, origin, note? }`. `ReportTable` = `{ title, columns, rows, origin?, note? }`.

### Походження значення (`origin`)

| Код | У звіті | Що означає |
|---|---|---|
| `character` | дані персонажа з ESI | синхронізовано з гри |
| `market` | ринок ESI | ордери, історія, індекси, ціни CCP |
| `static` | статичні дані гри (SDE) або довідник | креслення, атрибути, вікі |
| `user` | введено гравцем | поля сторінки й налаштування |
| `default` | типове значення NEXORA | наприклад, межа Alpha замість невведеної навички |
| `estimate` | оцінка | очікування, ймовірності, ліквідаційна вартість |
| `calculated` | розрахунок NEXORA | результат формул |
| `missing` | немає даних | значення невідоме; `fact()` ставить це саме, якщо прийшов `null`, `undefined` або `NaN` |

## Безпека

- `reportMarkdown`, `reportJson` і `reportCsv` перевіряють текст через `assertNoSecrets` (той самий, що для знімка Neural Link): ключі на кшталт `accessToken`, `refreshToken`, `client_secret` і рядки, схожі на JWT, зупиняють експорт помилкою.
- Звіти отримують синхронізовані дані персонажа, а не облікові записи: токени до них не доходять.
- «Приховати ім'я персонажа» замінює ім'я на «Пілот» усюди, разом із вільним текстом і `payload`, і прибирає ID.
- Журнал гаманця експортується без описів записів (там імена інших гравців). Звіт майна попереджає, що містить місця зберігання.

## Як додати експорт новій сторінці

1. Порахуйте результат так, як його показує сторінка, і не рахуйте його вдруге окремо для експорту.
2. Опишіть звіт: `module`, `parameters` з правильним `origin`, `sections`, `sources` з часом даних, `missing` для всього, чого бракує, `methodology`, `limitations`, `request` для цього модуля.
3. Зареєструйте його там, де значення вже є:

```tsx
usePageExport(result ? { file: 'my-module', build: () => myReport(result) } : null);
// або в JSX, якщо значення з'являються після ранніх return:
<RegisterExport spec={{ file: 'my-module', build: () => myReport(result) }} />
```

`build` викликається, коли гравець відкриває діалог, і бере значення останнього рендера. Якщо експортувати нічого, передайте `null`: кнопка у верхньому рядку зникне.

4. Таблиці потрапляють у CSV самі. Якщо сторінка має власний формат CSV, передайте `csv: () => string`.
5. Якщо модуль не стосується персонажа (калькулятор), поставте `noCharacter: true`.

## Сумісність

- `schemaVersion` зростає лише при несумісній зміні полів. Нові необов'язкові поля версію не міняють.
- Ринкові, планові й журнальні звіти 0.2 збережено: їхній JSON лежить у `payload` без змін, тож програми, що читали старий формат, знаходять його там.
