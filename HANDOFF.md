# Передача роботи: ROAD TO 1.0

Гілка: `claude/nice-bardeen-ckwe6s`. Директива: «NEXORA - ROAD TO 1.0 MASTER DEVELOPMENT DIRECTIVE» (фази IMMORTALITY → VERITAS → CLARITY → COMPLETION → 1.0).

## Фаза I, IMMORTALITY (0.8.0-beta.1): готово

Що зроблено, див. CHANGELOG.md і DEVELOPMENT_STATUS.md. Коротко: ресурси фіту з SDE dogma, HULL AVAILABLE, Omega й PLEX без подвійного рахунку, торговий бюджет з вільним капіталом, знімок v2 з профілями, 10 інструментів Neural Link (`mcp/pilot.ts`).

Лишилося перевірити гравцеві:
- флот на справжньому персонажі (Gila: CPU тепер з Weapon Upgrades тощо);
- «Ціль Omega» з датою кінця й PLEX;
- знімок v2 у Claude Desktop (новий `nexora-mcp.mjs`, близько 7 МБ).

## Фаза II, VERITAS (0.8.0-beta.2): готово

Рушій `core/ledger.ts` і `core/fees.ts`, сторінка «Фінанси», прив'язка угод у торговому журналі, 3 інструменти Neural Link. Методика: `CALCULATIONS.md`.

Лишилося перевірити гравцеві:
- у торговому журналі прив'язати угоди STATION TRADING #001 («Угоди з гаманця») і звірити цикл на сторінці «Фінанси» з грою;
- пояснити фантомні Large Skill Injector у «Звірці майна»;
- діяльність циклів «Невідомо».

## Фаза III, CLARITY (0.9.0-beta.1): далі

Аудит навігації й пропозиція структури. **Перед великими змінами навігації зупинитися й спитати гравця.**
