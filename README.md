# perf-lab

Small, extensible tool for comparing page metrics of Nuxt 3 / Vue 3 SSR pages between
environments (prod vs staging) and branches/commits: HTML size (raw, gzip, brotli), TTFB,
DOM size, inline scripts, Fastly cache headers, Nuxt payload size and more.

Collectors measure a page, a runner repeats and aggregates the measurements (median, min,
max, p95), Postgres stores every run, and the CLI lists, shows and compares runs and checks
budgets. A Nuxt 4 UI shows the same runs, comparisons and trends in the browser. Built with
[Effect](https://effect.website) 4.

## Getting started

The devcontainer is the only supported environment. The host needs Docker and an editor
with devcontainer support, nothing else.

1. Open the folder in VS Code and choose **Reopen in Container**. On the first start:
   - `.env.local` is created from `.env.example` (on the host, by `initializeCommand`)
   - the `app` (Node 26) and `db` (Postgres 19) containers start; `app` waits for a healthy `db`
   - `pnpm install`, `pnpm build` and `pnpm perf-lab migrate` run automatically
   - the [portless](https://portless.sh) proxy starts on port 1355 (see [Local URLs](#local-urls-portless))
2. In the container terminal:

```sh
pnpm perf-lab run https://example.com/ --runs 3 --label test
pnpm perf-lab list
pnpm ui:dev      # UI at http://ui.perf-lab.localhost:1355
```

Without VS Code, the devcontainer CLI does the same (`devcontainer up --workspace-folder .`,
then `devcontainer exec --workspace-folder . pnpm perf-lab list`).

## Usage

```sh
# Measure, store and print a summary table (medians). Exit 1 if a budget is broken.
pnpm perf-lab run https://www.example.com/ https://www.example.com/de/damen \
  --runs 5 --label prod --commit "$(git rev-parse HEAD)" --warmup

# URLs from a file (one per line, # comments allowed), auth and cache bypass from .env.local
pnpm perf-lab run --file urls.txt --label staging \
  --header "Authorization: $STAGING_AUTH" --header "Fastly-Debug: 1"

pnpm perf-lab list                    # recent runs
pnpm perf-lab show 12                 # all metrics of run 12 (median, min–max, cache per run)
pnpm perf-lab compare 12 13           # B (13) against A (12), only metrics that moved
pnpm perf-lab compare 12 13 --all     # include identical metrics
pnpm perf-lab compare 12 13 --fail-on-regression --threshold 3   # CI gate: exit 1 on regression
pnpm perf-lab migrate                 # apply DB migrations (run/list/show/compare do this too)
```

Every command accepts `--json` and then prints machine-readable JSON only, errors included
(`{"error":{"_tag":"InputError","message":"run #99 not found"}}`).

`run` options: `--runs 3`, `--concurrency 2` (URLs in parallel; the runs of one URL are always
sequential so the cache state stays meaningful), `--label`, `--commit`, `--header "k: v"`
(repeatable), `--user-agent`, `--warmup` (one unrecorded request per URL first, so HIT/MISS
is comparable between runs), `--timeout "15 seconds"`, `--retries 2`, `--collectors html,nuxt`,
`--budgets file.json`.

Exit codes: **0** ok, **1** budget violated or regression found (with `--fail-on-regression`),
**2** bad input, config or database error (`RunNotFound` included), **130** interrupted.

### UI

```sh
pnpm ui:dev                    # nuxt dev → http://ui.perf-lab.localhost:1355 (through portless)
pnpm ui:build && pnpm ui:start # production build, served the same way
```

- **Runs** (`/`): recent runs with URL and failure counts. Pick A and B to compare.
- **Run** (`/runs/:id`): every metric per URL and collector (median, min–max), the cache
  status per run, raw samples (attempts, errors) and the redacted run config.
- **Compare** (`/compare?a=…&b=…&threshold=…`): the CLI's `compare`, with regressions,
  improvements and budget violations marked. Identical metrics are hidden unless you ask.
- **Trends** (`/trends?url=…&metric=…`): one metric of one URL across runs, one line per
  label (median, min–max shaded), with a crosshair tooltip, arrow-key stepping and a data
  table.

The URL holds all filter state, so views can be shared and bookmarked. Budgets come from the
repo's `perf-budgets.json` (override with `NUXT_BUDGETS_FILE`). The read API behind the pages
is plain JSON: `GET /api/runs`, `/api/runs/:id`, `/api/compare`, `/api/catalog`, `/api/trend`.
Failures answer `{ statusCode, statusMessage: <_tag>, data: { _tag, message } }` with 400
(bad input), 404 (unknown run) or 503 (database unreachable).

### Comparing environments

`compare` matches URLs by **path + query**, not by host, so a staging run lines up with a prod
run. When one run measured the same path on two hosts, those URLs are matched by full URL.

A metric counts as a **regression** when B is worse by more than `pct` percent **and** more
than `abs` in absolute terms (lower is better for all numeric metrics). Status codes and cache
`age` are reported as `changed`, never as a regression. Defaults: 5% for sizes and counts;
`html.ttfbMs` and `html.totalMs` need +25% **and** +50 ms, because timings over the network
are noisy.

### Budgets (`perf-budgets.json`)

`run` and `compare` read `./perf-budgets.json` when it exists (or the file passed with
`--budgets`). See [`perf-budgets.example.json`](perf-budgets.example.json):

```json
{
  "regression": { "default": { "pct": 5, "abs": 0 }, "metrics": { "html.ttfbMs": { "pct": 25, "abs": 50 } } },
  "budgets": [
    { "url": "/", "html.brotliBytes": { "max": 40000 } },
    { "url": "/p/**", "nuxt.nuxtDataBytes": { "max": 150000 }, "headers.status": { "eq": 200 } }
  ]
}
```

`url` is a glob (`*` = one path segment, `**` = anything) matched against the pathname, or
against the full URL when it contains `://`. Limits are `max`, `min` and `eq`, checked against
the median (or the most frequent value for strings and booleans).

## Metrics

Metric keys are namespaced `<collector>.<metric>` in budgets, `compare` and JSON output.

| collector | metrics                                                                                                                                                                                                                                                                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `html`    | `rawBytes` (decompressed), `transferBytes` (on the wire, as served), `gzipBytes` (level 9), `brotliBytes` (quality 11), `ttfbMs`, `totalMs`, `domNodes` (elements), `inlineScriptBytes`, `inlineScriptCount`, `inlineStyleBytes`, `linkTags`, `scriptTags`                                                                                                    |
| `headers` | `status`, `contentType`, `contentEncoding`, `cacheControl`, `age`, `xCache`, `xServedBy`, `vary`, `surrogateKeyPresent`, `surrogateKeyBytes`, `surrogateKeyCount`, `httpVersion` (`2` or `1.1`, from TLS ALPN)                                                                                                                                                |
| `nuxt`    | `nuxtDataBytes`, `nuxtDataBrotliBytes` (`#__NUXT_DATA__`), `payloadEntries` (devalue entries), `payloadDataKeys` (keys under `data` = `useAsyncData`/`useFetch` entries), `payloadJsonExists`, `payloadJsonBytes` (`_payload.json` as referenced by the page, else `<path>/_payload.json`), `nuxtConfigPresent`, `nuxtConfigBytes` (`window.__NUXT__` script) |

Every sample also stores the cache status of its run (`x-cache`, falling back to
`cf-cache-status` / `x-cache-status`), the number of attempts, and the error if it failed.

Measurement notes:

- The page is fetched **once per run** and shared by all collectors, so a run is one request
  (plus the `_payload.json` request of the nuxt collector).
- Requests send `accept-encoding: br, gzip` like a browser. HTTP/2 is used when the server
  offers it. One connection pool per `run` command, so only the first request to an origin
  pays for DNS/TCP/TLS: use `--warmup` when comparing TTFB.
- Redirects are **not** followed: a 301 is measured as a 301 (pass the final URL).
- Retries: network errors, timeouts and 502/503/504, with exponential backoff and jitter. A
  404 or 500 is a valid measurement. A URL that keeps failing is recorded with its error and
  never aborts the run.
- Fastly usually strips `Surrogate-Key` from client responses; `surrogateKeyPresent` is only
  true when your VCL keeps it (e.g. on `Fastly-Debug`).

## How to add a collector

1. Create `packages/collectors/src/<name>.ts`:

```ts
import { CollectorError, type Collector, messageOf } from "@perf-lab/core"
import { Effect } from "effect"

export const security: Collector = {
  name: "security",
  // Numeric metrics without a better/worse direction (reported as "changed" by compare).
  neutralMetrics: [],
  collect: (url, ctx) =>
    Effect.try({
      try: () => ({
        hsts: ctx.page.headers["strict-transport-security"] !== undefined,
        cspBytes: Buffer.byteLength(ctx.page.headers["content-security-policy"] ?? ""),
      }),
      catch: (cause) => new CollectorError({ collector: "security", url, message: messageOf(cause), cause }),
    }),
}
```

2. Add it to `builtinCollectors` in `packages/collectors/src/index.ts`.
3. Add a fixture test in `packages/collectors/test/` (see `headers.test.ts`, or `nuxt.test.ts`
   for a collector that makes extra requests through `ctx.fetch` with a stub `PageFetcher`).

A collector returns flat `number | string | boolean` metrics. Numbers are aggregated across
runs (median/min/max/p95), strings and booleans keep their most frequent value. Use
`ctx.page` (status, headers, decompressed body, timings) instead of fetching the page again.
For extra requests use `ctx.fetch`, which shares the headers, timeouts and retries of the run.
Failures must be a `CollectorError`. They are recorded for that collector only.

## Architecture

```
packages/
  core/        types, tagged errors, PageFetcher service (undici), runner, stats, compare,
               budgets, value formatting (`@perf-lab/core/format`, browser-safe)
  collectors/  html, headers, nuxt + the builtinCollectors registry
  store/       Store service on Postgres (@effect/sql-pg), SQL migrations
  reports/     read models shared by the CLI and the UI: run detail, compare, catalog, trend
  cli/         effect/cli commands, formatting, entry point (NodeRuntime.runMain)
apps/
  ui/          Nuxt 4: pages in app/, read-only API in server/ (Nitro), SVG trend chart
test/          integration test (local HTTP fixture server + temp Postgres schema)
```

The CLI's `show`/`compare` and the UI's routes call the same `@perf-lab/reports` functions,
so both always report the same numbers.

Effect design:

- **Services**: `PageFetcher` (scoped undici `Agent`, closed when the run ends) and `Store`
  (Postgres, migrations applied when the layer is built). Both are `Context.Service` classes
  with static layers. Tests use `PageFetcher.stub` and a temp-schema `PgClient`.
- **Errors**: `Data.TaggedError`s (`FetchError`, `TimeoutError`, `CollectorError`,
  `StoreError`, `BudgetConfigError`, `InputError`, `ChecksFailed`). A failing URL or collector
  is captured with `Effect.result` and stored, never propagated. The teardown of
  `NodeRuntime.runMain` maps the final `Exit` to the exit code.
- **Schema** decodes the budgets file, CLI inputs (`Flag.withSchema`) and DB rows (jsonb).
- **No exceptions, no `any`**: foreign code is wrapped in `Effect.try`/`tryPromise`;
  `typescript/no-explicit-any` (oxlint) and the Effect diagnostic `anyUnknownInErrorContext`
  are errors. The one place that throws is the h3 boundary in the UI, because that is how h3
  reports an HTTP error.
- **UI server** (`apps/ui/server/utils/effect.ts`): one `ManagedRuntime` per Nitro process
  (`Store` + `PgLive` + `NodeServices`), disposed on Nitro's `close` hook. Routes are
  `defineEffectHandler(event => Effect)`; query strings are decoded with Schema, and the
  failure's `_tag` picks the status (`InputError` 400, `RunNotFound` 404, `StoreError`/
  `SqlError`/`ConfigError` 503, anything else 500). A `ManagedRuntime` keeps a failed layer
  build forever, so after one (e.g. Postgres down on the first request) the runtime is
  replaced and the next request tries again.

Database: tables `runs` (label, commit, timestamps, tool version, user agent, redacted config as
`jsonb`) and `results` (one row per run × URL × collector: aggregated `metrics` and raw
`samples` as `jsonb`, `error`). Migrations are plain SQL in
`packages/store/src/migrations/`, applied by the Effect SQL `Migrator`
(table `effect_sql_migrations`). To add one, create `000N_<name>.ts` and register it in
`migrations/index.ts`. `DATABASE_URL` selects the database, and the optional
`PERF_LAB_SCHEMA` sets the `search_path` (the UI e2e test uses it for a throwaway schema).

## Development

```sh
pnpm build        # effect-tsgo tsc -b (TypeScript 7 + Effect diagnostics)
pnpm typecheck    # build + tests + UI (vue-tsc on TS 6, then TS 7 + Effect diagnostics on server/)
pnpm test         # Vitest (+ @effect/vitest); store, integration and UI e2e tests use the compose db
pnpm lint         # oxlint
pnpm fmt          # oxfmt (fmt:check in CI)
```

`pnpm perf-lab …` rebuilds incrementally before running, so it always runs current code.
Vitest resolves workspace packages to their sources (`source` export condition) and needs no
build. Store and integration tests create a throwaway schema (`perf_lab_test_*`, via
`search_path`) and drop it afterwards.

The UI e2e test (`apps/ui/test/e2e.test.ts`) runs `nuxt build` into `.nuxt-e2e`/`.output-e2e`
(so it can run while `pnpm ui:dev` is up, ~10 s), seeds a throwaway schema and starts the
production server three times: healthy, with an unreachable database (503) and with a database
that comes back after the first request (recovery without restart). It checks the API, the
error statuses and the server-rendered pages. `nuxt dev` and Nitro resolve the workspace
packages to their sources too, so package edits reload without `pnpm build`.

### Local URLs (portless)

Dev servers do not get a fixed port. They run behind a [portless](https://portless.sh) proxy
inside the `app` container and are reached by name, so nothing in this project claims port
3000 (or any other app port) on the host, and other projects can keep using it.

```sh
pnpm ui:dev                                    # -> http://ui.perf-lab.localhost:1355
pnpm exec portless <name> <dev command>        # any other dev server -> http://<name>.localhost:1355
pnpm exec portless list                        # active routes
```

- The proxy listens on `1355` inside the container. It is the only forwarded port, and
  `postStartCommand` starts it (idempotent). Each app gets a random internal port
  (4000–4999) through `PORT`/`HOST`; those ports are not forwarded.
- `http://portless.localhost:1355` lists the active routes while no app uses that name.
- `*.localhost` resolves to `127.0.0.1` in browsers and curl without `/etc/hosts` entries, so
  hosts syncing is off (`PORTLESS_SYNC_HOSTS=0`).
- Plain HTTP on purpose (`PORTLESS_HTTPS=0`): the proxy runs as `node`, and the host browser
  would not trust a CA generated inside the container. If port 1355 is taken on the host, the
  editor forwards another local port. The route still matches, only the URL's port changes.
- The proxy settings are compose `environment` values (`PORTLESS_PORT`, `PORTLESS_HTTPS`,
  `PORTLESS_SYNC_HOSTS`), not secrets, so they are not in `.env.local`.

### Editor

The recommended extensions are Oxc (lint + format on save), Vitest and **Vue** (`Vue.volar`).
The editor runs **TypeScript 6.0.3** (`apps/ui/node_modules/typescript`, set as the workspace
TypeScript in `devcontainer.json`) with the `@effect/language-service` plugin, so Effect
diagnostics and quick fixes work in `.ts` files, and the Vue plugin gives full TypeScript
support in `.vue` files. Builds, `pnpm typecheck` and the tests use **TypeScript 7** through
`effect-tsgo tsc`, which runs the Effect-patched compiler without touching `node_modules`.

Why two versions: `vue-tsc` and the Vue extension need TypeScript's classic JS API, which
TypeScript 7 (native) does not ship. TypeScript 7 is a port of 6.0 with the same type
system, so the editor and the build agree. Both read the same `@effect/language-service`
entry (with the same severities) from `tsconfig.base.json`, and from `nuxt.config.ts` for the
UI's server code. If the editor shows no Effect diagnostics, run **TypeScript: Select
TypeScript Version → Use Workspace Version** and restart the TS server.

### Dependencies and versions

All versions are pinned exactly. `pnpm-workspace.yaml` sets `minimumReleaseAge: 10080`, so pnpm
only installs versions that have been published for at least 7 days. `effect/cli`,
`effect/sql` and `@effect/sql-pg` are tagged _unstable_ in Effect 4.2: they may change in
minor releases, so upgrade Effect deliberately (all `effect`/`@effect/*` packages together)
and run the tests. The `unstableApiUsage` diagnostic is switched off in `tsconfig.base.json`
for this reason.

Runtime dependencies and why:

- `effect`, `@effect/platform-node`, `@effect/sql-pg`: runtime, Node integration, Postgres
- `undici`: HTTP/2, wire bytes, ALPN and timings that `fetch` does not expose
- `node-html-parser`: fast HTML parsing for counting and extracting (no jsdom/cheerio)

- `nuxt`, `vue`, `vue-router` (UI only): SSR, routing, typed `useFetch`. No UI framework,
  CSS library or chart library: plain CSS tokens and a small hand-written SVG chart.

Dev-only tools besides the TypeScript/lint/test toolchain:

- `portless`: named `.localhost` URLs for dev servers instead of fixed ports (pre-1.0, pinned
  per project as its docs recommend; no dependencies)
- `typescript@6.0.3` + `vue-tsc` (UI only) for `.vue` type checking and the editor, see
  [Editor](#editor); `@effect/language-service` for Effect diagnostics in that editor

pnpm runs no dependency install scripts unless `pnpm-workspace.yaml` allows them under
`allowBuilds`. The only one Nuxt brings is esbuild's, which just re-checks the platform
binary that its `@esbuild/<platform>` package already provides, so it is denied.

## Network and secrets

- The `app` container needs **outbound** network access to reach the target sites. No
  firewall is configured in this iteration.
- Targets behind a **VPN or an IP allowlist** are only reachable when the host's network
  passes through to Docker (VPN route on the host, allowlisted egress IP). Upsun and Fastly
  allowlists see the host's public IP.
- Secrets (basic auth, cache-bypass tokens) go in `.env.local` (gitignored, loaded into `app`
  via compose `env_file`) and are referenced as `--header "Authorization: $STAGING_AUTH"`.
  They are never baked into the image. Header values are redacted (`***`) before the run
  config is stored. Only `accept*`, `cache-control`, `pragma` and `user-agent` are kept.
- Postgres has no published port. It is reachable only as `db:5432` on the compose network,
  and its data lives on the `pgdata` volume (survives container rebuilds).
- No SSH keys, cloud credentials or home directories are mounted.

## Roadmap

- **Phase 3, Nuxt UI**: done (see [UI](#ui)).
- **Phase 4, Lighthouse/Playwright collector**: see the notes in `.devcontainer/Dockerfile`.
