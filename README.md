# erc20-payments

Non-custodial ERC-20 payment gateway. Merchants register an extended public key (`xpub`), and the service derives a unique deposit address per invoice without ever storing private keys.

**Stack:** Bun, Hono, Drizzle ORM, PostgreSQL 17, viem, Zod.

## Requirements

- [Bun](https://bun.sh/)
- Docker (for PostgreSQL and local Anvil node)

## Repository Layout

The repository is a [Bun workspaces](https://bun.sh/docs/install/workspaces) monorepo:

```
apps/api/     backend: HTTP API, blockchain watcher, webhook sender, xpub CLI, DB migrations
apps/web/     React + Vite frontend with TanStack Query and a typed Hono client
packages/     shared code (reserved, not created yet)
docs/         architecture, API and security docs
```

Run `bun install` once from the repository root: it installs dependencies for every workspace into a single root `bun.lock`. To add a dependency to an app, run `bun add <pkg>` inside its directory (or `bun add <pkg> --filter @erc20/api` from the root); shared tooling (ESLint, Prettier, TypeScript) lives in the root `package.json`.

Root scripts (`lint`, `format`, `typecheck`, `test:infra`) run from the root. Backend scripts are defined in `apps/api/package.json`: run them from `apps/api`, or from the root with `bun run --cwd apps/api <script>`.

## Quick Start

1. Install dependencies (from the repository root):

```bash
bun install --frozen-lockfile
```

2. Configure environment variables:

```bash
cp apps/api/.env.example apps/api/.env
```

Generate the required secrets and fill in `apps/api/.env`:

```bash
openssl rand -base64 32 # DATA_ENC_KEY
openssl rand -base64 32 # XPUB_FINGERPRINT_KEY
openssl rand -hex 32    # ADMIN_TOKEN
```

3. Start PostgreSQL (and Anvil) and apply migrations:

```bash
bun run test:infra                 # from the root; reads apps/api/.env
cd apps/api && bun run db:migrate
```

4. Run the API server (from `apps/api`):

```bash
bun run dev:api
```

5. In another terminal, start the web app from the repository root:

```bash
bun run dev:web
```

Open the local URL printed by Vite. The page requests `GET /health` and displays the HTTP status and JSON body. Vite proxies the request to `http://127.0.0.1:3000` by default. Set `API_ORIGIN` when starting Vite if your API listens elsewhere.

Leave `CORS_ALLOWED_ORIGINS` empty in `apps/api/.env` when using the Vite proxy or serving the UI and API on the same origin. If the browser calls a separate API origin directly, list the exact frontend origins separated by commas, for example `CORS_ALLOWED_ORIGINS=https://checkout.example.com,https://dashboard.example.com`. Restart the API after editing the list. With `NODE_ENV=production`, the API sends HSTS for its own host. Serve it over HTTPS in production.

Set `CHECKOUT_PUBLIC_URL` in `apps/api/.env` to the public origin of the web app. It defaults to `http://127.0.0.1:5173` in development and is required in production. The API uses it to build the buyer's `checkoutUrl`.

Build with `bun run --cwd apps/web build`. When serving `apps/web/dist`, proxy `/api/*` and `/health` to the API and serve `index.html` for `/checkout/*` so invoice links work on refresh.

## Testing & Quality Checks

From the repository root:

```bash
bun run test:infra        # start PostgreSQL + Anvil containers
bun run typecheck         # all workspaces
bun run lint
bun run format:check
```

From `apps/api`:

```bash
bun run test:unit         # unit tests (src/)
bun run test:integration  # integration tests (loads .env.test, recreates *_test DB)
```

> **Note:** Integration tests load `apps/api/.env.test` and drop/recreate the configured `*_test` database on each run (see `apps/api/tests/setup.ts`).

## Offline Xpub Export CLI

Derives a BIP-44 external-chain `xpub` (`m/44'/60'/<account>'/0`) and its first address (`index 0`) from a BIP-39 mnemonic. Runs fully offline and never prints secrets. Run from `apps/api`:

```bash
bun run cli:xpub < mnemonic.txt
bun run cli:xpub --account 1 --passphrase < secrets.txt
bun run cli:xpub --json < mnemonic.txt
```

From the repository root, use `--cwd` so the CLI can read the mnemonic from stdin (`bun --filter` does not forward stdin):

```bash
bun run --cwd apps/api cli:xpub --json < mnemonic.txt
```

Build a standalone binary (written to `apps/api/dist/export-xpub`):

```bash
bun run cli:build
```

## Documentation

- [Architecture & Design Decisions](docs/architecture.md)
- [API Reference](docs/api.md)
- [Security & Threat Model](docs/security.md)
