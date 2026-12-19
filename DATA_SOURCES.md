# Джерела даних

Усі ігрові числа беруться з офіційних джерел CCP. Якщо числа немає, застосунок так і пише.

| Джерело | Що дає | Як потрапляє в NEXORA |
|---|---|---|
| ESI `esi.evetech.net`, дата сумісності `2026-11-19` | Ринкові ордери, історія, ціни, дані персонажа з токеном | Із браузера через `src/data/esi.ts`, кеш з віком в IndexedDB |
| EVE SSO `login.eveonline.com` | Вхід, токени, ключі підпису JWT | Із браузера через `src/data/sso.ts` |
| SDE `sde.evetech.net/tranquility/latest` | Назви, об'єми, атрибути dogma, списки типів (руди для кристалів), креслення, склад переробки, планетарні схеми | Скрипти `npm run sde`, `npm run intel`, `npm run industry` збирають JSON у репозиторій. Застосунок до SDE не звертається |
| ESI `/markets/prices`, `/industry/systems` | Скориговані ціни CCP (лише для вартості робіт і податків) та індекси вартості систем | Кеш у IndexedDB з віком, оновлення на сторінках промисловості |
| ESI `/route/{з}/{до}` (POST), `/universe/system_kills` | Маршрут між хабами, кількість знищень за годину | Лише за запитом гравця на сторінці логістики. Безпека систем береться з SDE `mapSolarSystems`, бо `/universe/systems/{id}` прибрали |
| Іконки `images.evetech.net` | Іконки предметів, портрети | З браузера |
| Вікі EVE University | Склад газових сайтів, механіка сайтів розвідки; формули виробництва, досліджень, винаходу, переробки, PI та реакцій (перевірено 15 грудня 2026); відповідність ресурсів PI типам планет | Лише скрипти розробки. Застосунок туди не звертається |

## Місії й агенти (1.1.0)

- `public/missions.json`: EVE University Wiki contributors, CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/), змінено: структуровано й скорочено. Цей файл поширюється на тих самих умовах.
- `public/agents.json`, `public/combat.json`, локалізовані назви місій: EVE Static Data Export, © CCP hf., CCP Developer License.
- Магазин LP: публічний ESI. Повний перелік і покриття: `MISSIONS.md`.

## Що перевірено і де

- Кроки ціни, ліміти, CORS ESI: [API_VERIFICATION.md](API_VERIFICATION.md).
- Формати буфера для клієнта: [CLIENT_COMPATIBILITY.md](CLIENT_COMPATIBILITY.md).
- Ендпоінти SSO взято з `https://login.eveonline.com/.well-known/oauth-authorization-server`, CORS перевірено 15 грудня 2026.
- Дозволи (scopes) для кожного ендпоінта ESI взято з `https://esi.evetech.net/meta/openapi.json`.

## Чого в офіційних даних немає

- Стан Alpha/Omega персонажа. Гравець вибирає сам.
- Ціна Omega в PLEX. Залежить від пакета й акцій, гравець вводить кількість PLEX сам.
- Розподіл руди за регіонами.
- Ймовірність виконання ордера. NEXORA оцінює ліквідність за історією й ніколи не видає це за ймовірність.
