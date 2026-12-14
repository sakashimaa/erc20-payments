# Работа с erc20-payments

## Монорепо

- Репозиторий устроен как Bun workspaces: бэкенд лежит в `apps/api` (пакет `@erc20/api`), общий код в будущем будет в `packages/*`. Все пути ниже, если не указано иное, даны относительно `apps/api`.
- Зависимости ставь одной командой `bun install` из корня. Lock-файл `bun.lock` один и лежит в корне. Новую зависимость приложения добавляй через `bun add` в его папке или через `bun add <pkg> --filter @erc20/api` из корня. Общие инструменты (ESLint, Prettier, TypeScript) объявлены в корневом `package.json`.
- Установка изолированная: пакет видит только зависимости, объявленные в его собственном `package.json`. Если импортируешь транзитивную зависимость, явно добавь её в `package.json`.
- Общие настройки TypeScript лежат в корневом `tsconfig.base.json`, а `tsconfig.json` приложений расширяют его.

## Инструменты

- Используй Bun для запуска TypeScript, установки зависимостей и тестов. Для воспроизводимой установки выполни `bun install --frozen-lockfile` в корне. Bun сам загружает файлы окружения из текущей директории, поэтому `.env` и `.env.test` бэкенда лежат в `apps/api`.
- Из корня запускаются `bun run typecheck` (во всех воркспейсах), `bun run lint`, `bun run format:check` и `bun run test:infra`.
- Скрипты бэкенда запускай из `apps/api` через `bun run <script>` или из корня через `bun run --cwd apps/api <script>`. Для `cli:xpub` из корня используй `bun run --cwd apps/api cli:xpub --json < mnemonic.txt`: `bun --filter` не передаёт stdin, из которого CLI читает мнемонику.
- Для интеграционных тестов подними PostgreSQL через `bun run test:infra` из корня (скрипт передаёт docker compose файл `apps/api/.env`), затем выполни `bun run test:integration` в `apps/api`. Этот скрипт загружает `.env.test`. Файл `tests/setup.ts` удаляет и заново создаёт указанную тестовую БД при каждом запуске.

## Устройство проекта

- В `src/api/index.ts` собираются зависимости. Передавай их в Hono через `createApp(deps)` и фабрики обработчиков, чтобы те же роуты можно было проверять в интеграционных тестах.
- Пути API определены в `src/api/routes`, обработчики в `src/api/controllers`, Zod-схемы в `src/api/validations`. Подключай аутентификацию и валидаторы перед основным обработчиком. Для запросов мерчанта бери идентификатор из `c.var.merchantId` после `requireApiKey`.
- Схема PostgreSQL находится в `src/db/schema.ts`. Существующее подключение использует Drizzle с адаптером postgres-js и преобразованием имён в snake_case. После изменения схемы генерируй миграцию через `bun run db:generate` и проверяй SQL в `drizzle/`.
- Используй `src/lib/hd.ts` для деривации адресов и `src/lib/crypto.ts` для шифрования. При расшифровке xpub передавай тот же контекст, что и при регистрации мерчанта, через `aadFor(merchantId, "xpub")`.
- При создании инвойса резервируй индекс и сохраняй инвойс через один объект транзакции. Суммы токенов передавай в PostgreSQL как десятичные строки в минимальных единицах токена.

## Code style

- Separate logical blocks inside functions with a blank line:
  - after guard clauses / early returns / throws
  - before `return` statements (unless the function is 1-2 lines)
  - between distinct phases (validation -> DB fetch -> mutation -> side effects / audit)
- Always use curly braces `{}` for `if` blocks, especially when the body wraps to the next line.
