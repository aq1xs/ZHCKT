# ZHCKT Broadcast Studio

Единое desktop-приложение Tauri: турниры, игроки, результаты, драфты, BlueBottle,
локальный HUD, камеры и никнеймы для OBS. Облачная часть проверяет ключи доступа,
публикует результаты и принимает прогнозы.

- `desktop` — интерфейс и Windows EXE.
- `server` — локальный Fastify/SQLite, закрытые профили и источники OBS.
- `cloud` — отдельный Fastify API для Vercel и PostgreSQL Neon.
- `BlueBottle-Background` — локальный relay, запуск и офлайн-кеш.
- `scripts` — безопасный запуск и остановка локального сервера.

Запуск установленного проекта: `Start-ZHCKT.cmd`.
Публичный API: https://zhckt-api.vercel.app — это API, не пользовательский сайт.

## Сборка из исходников

Требуются Node.js 24, Rust/MSVC и зависимости Windows для Tauri 2.
Установите npm-зависимости отдельно в `server`, `desktop` и `cloud` через `npm ci`.
Восстановите игровые ассеты: `npm run assets:sync --prefix server` (нужен интернет).
Загруженные ассеты, бинарники BlueBottle и его offline-cache не включены в Git.
BlueBottle устанавливается отдельно; см. `BlueBottle-Background/README.md`.
Сборка UI: `npm run build --prefix desktop`; EXE: `npm run tauri --prefix desktop -- build --no-bundle`.

Рабочая БД и закрытые настройки не включены в репозиторий. Для входа нужен ключ,
выданный администратором в разделе **Доступ**. Первый вход требует интернета;
подтверждённая сессия работает до 24 часов офлайн. Подробности — [cloud/ACCESS.md](cloud/ACCESS.md).
Для восстановления существующего проекта
используйте полную резервную копию SQLite, не запускайте повторный импорт истории.

## Проверки и данные

`npm test --prefix server`, `npm test --prefix cloud`.
Интеграционные проверки PostgreSQL: `npm run test:db --prefix cloud` после настройки окружения.
В Windows relay-тестам нужен доступ к локальным портам и запуску дочернего Node-процесса.
Подробности облака, списка публикуемых турниров, API, ключей и копирования данных — в
[cloud/README.md](cloud/README.md). Локальные адреса OBS и настройки — в [server/README.md](server/README.md).

Git хранит только исходники. SQLite, облачные прогнозы, ключи и приватные профили
резервируются отдельно в `server/data/backups`. Храните дополнительную приватную копию
этого каталога вне компьютера. Для исходников рекомендуется приватный GitHub-репозиторий.
