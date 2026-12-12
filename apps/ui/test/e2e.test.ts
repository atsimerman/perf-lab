import { type ChildProcess, execFile, spawn } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { connect, createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { NodeServices } from "@effect/platform-node"
import { describe, expect, layer } from "@effect/vitest"
import type { CollectorResult } from "@perf-lab/core"
import { Store } from "@perf-lab/store"
import { Context, Effect, Layer, Schedule } from "effect"
import { databaseUrl, pgForSchema, tempSchema } from "../../../test/support/pg.ts"

/**
 * The production build (`nuxt build`) against a seeded throwaway schema: runtime wiring, error
 * mapping and SSR. Builds into .nuxt-e2e/.output-e2e, so it can run next to `nuxt dev`.
 */
const appDir = fileURLToPath(new URL("..", import.meta.url))

const build = Effect.tryPromise(() =>
  promisify(execFile)("pnpm", ["run", "build"], {
    cwd: appDir,
    env: { ...process.env, PERF_LAB_UI_BUILD: "e2e" },
  }),
)

const freePort = Effect.promise(
  () =>
    new Promise<number>((resolve) => {
      const probe = createServer()
      probe.listen(0, "127.0.0.1", () => {
        const address = probe.address()
        probe.close(() => resolve(typeof address === "object" && address !== null ? address.port : 0))
      })
    }),
)

/** Starts `.output-e2e/server/index.mjs`, waits until it answers, kills it on release. */
const startServer = (env: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const port = yield* freePort
    yield* Effect.acquireRelease(
      Effect.sync((): ChildProcess =>
        spawn(process.execPath, [join(appDir, ".output-e2e/server/index.mjs")], {
          env: { ...process.env, ...env, PORT: String(port), HOST: "127.0.0.1" },
          stdio: "ignore",
        }),
      ),
      (child) => Effect.sync(() => child.kill("SIGTERM")),
    )
    const url = `http://127.0.0.1:${port}`
    yield* Effect.tryPromise(() => fetch(`${url}/`, { method: "HEAD" })).pipe(
      Effect.retry({ schedule: Schedule.spaced("100 millis"), times: 100 }),
    )
    return url
  })

const agg = (median: number) => ({ median, min: median - 10, max: median + 10, p95: median + 10, n: 3 })

const page = (url: string, rawBytes: number): ReadonlyArray<CollectorResult> => [
  { url, collector: "html", metrics: { rawBytes: agg(rawBytes), ttfbMs: agg(40) }, samples: [], error: null },
  { url, collector: "headers", metrics: { xCache: "HIT", status: agg(200) }, samples: [], error: null },
]

/** prod (#1) then staging (#2) with a 50% bigger page. */
const seed = Effect.gen(function* () {
  const store = yield* Store
  const run = (label: string) =>
    store.createRun({ label, commitSha: "abc1234def", toolVersion: "0.1.0", userAgent: "ua", config: { runs: 3 } })
  const a = yield* run("prod")
  yield* store.saveResults(a, page("https://www.shop.test/de/", 10_000))
  const b = yield* run("staging")
  yield* store.saveResults(b, page("https://staging.shop.test/de/", 15_000))
  return { a, b }
})

/**
 * A TCP proxy to the compose Postgres that refuses connections until `open` runs: lets a test
 * take the database "down" and bring it back.
 */
const databaseProxy = Effect.gen(function* () {
  const target = new URL(databaseUrl)
  const server = createServer((socket) => {
    const upstream = connect(Number(target.port || 5432), target.hostname)
    socket.on("error", () => upstream.destroy())
    upstream.on("error", () => socket.destroy())
    socket.pipe(upstream)
    upstream.pipe(socket)
  })
  yield* Effect.addFinalizer(() => Effect.promise(() => new Promise<void>((resolve) => server.close(() => resolve()))))
  const port = yield* freePort
  const url = new URL(databaseUrl)
  url.hostname = "127.0.0.1"
  url.port = String(port)
  const open = Effect.promise(() => new Promise<void>((resolve) => server.listen(port, "127.0.0.1", () => resolve())))
  return { url: url.toString(), open }
})

class Ui extends Context.Service<
  Ui,
  {
    readonly url: string
    readonly brokenUrl: string
    /** Its database is unreachable until `openDatabase` runs. */
    readonly recoveringUrl: string
    readonly openDatabase: Effect.Effect<void>
    readonly runs: { readonly a: number; readonly b: number }
  }
>()("test/Ui") {}

const UiLive = Layer.effect(
  Ui,
  Effect.gen(function* () {
    const schema = yield* tempSchema
    const runs = yield* seed.pipe(
      Effect.provide(Layer.provideMerge(Store.layer, Layer.mergeAll(pgForSchema(schema), NodeServices.layer))),
    )
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "perf-lab-e2e-"))),
      (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
    )
    const budgetsFile = join(dir, "budgets.json")
    yield* Effect.promise(() =>
      writeFile(budgetsFile, JSON.stringify({ budgets: [{ url: "/de/", "html.rawBytes": { max: 12_000 } }] })),
    )
    yield* build
    const url = yield* startServer({ PERF_LAB_SCHEMA: schema, NUXT_BUDGETS_FILE: budgetsFile })
    // Nothing listens on port 1: every request fails to reach the database.
    const brokenUrl = yield* startServer({ DATABASE_URL: "postgres://nobody:nobody@127.0.0.1:1/nowhere" })
    const proxy = yield* databaseProxy
    const recoveringUrl = yield* startServer({ DATABASE_URL: proxy.url, PERF_LAB_SCHEMA: schema })
    return { url, brokenUrl, recoveringUrl, openDatabase: proxy.open, runs }
  }),
)

const get = (url: string, accept = "application/json") =>
  Effect.promise(async () => {
    const response = await fetch(url, { headers: { accept } })
    return { status: response.status, text: await response.text() }
  })

const getJson = (url: string) =>
  Effect.map(get(url), (r) => ({ status: r.status, json: JSON.parse(r.text) as unknown }))

describe("ui (production build)", () => {
  layer(UiLive, { timeout: "3 minutes", excludeTestServices: true })((it) => {
    it.effect("serves the read API with HTTP statuses from tagged errors", () =>
      Effect.gen(function* () {
        const { url, runs } = yield* Ui
        const list = yield* getJson(`${url}/api/runs`)
        expect(list.status).toBe(200)
        expect(list.json).toMatchObject([
          { id: runs.b, label: "staging", urls: 1, failures: 0 },
          { id: runs.a, label: "prod" },
        ])

        const report = yield* getJson(`${url}/api/compare?a=${runs.a}&b=${runs.b}`)
        expect(report.status).toBe(200)
        expect(report.json).toMatchObject({
          comparison: { regressions: 1 },
          budgetViolations: [{ metric: "html.rawBytes", actual: 15_000 }],
        })

        const trend = yield* getJson(
          `${url}/api/trend?url=${encodeURIComponent("https://staging.shop.test/de/")}&metric=html.rawBytes`,
        )
        expect(trend.json).toMatchObject({ points: [{ runId: runs.b, label: "staging", value: { median: 15_000 } }] })

        expect(yield* getJson(`${url}/api/runs/424242`)).toMatchObject({
          status: 404,
          json: { data: { _tag: "RunNotFound", message: "run #424242 not found" } },
        })
        expect(yield* getJson(`${url}/api/runs/abc`)).toMatchObject({
          status: 400,
          json: { data: { _tag: "InputError" } },
        })
        expect((yield* getJson(`${url}/api/trend?url=x&metric=nodot`)).status).toBe(400)
      }),
    )

    it.effect("answers 503 when the database is unreachable", () =>
      Effect.gen(function* () {
        const { brokenUrl } = yield* Ui
        const response = yield* getJson(`${brokenUrl}/api/runs`)
        // Building the runtime applies migrations first, so the failure surfaces from there.
        expect(response.status).toBe(503)
        expect(response.json).toMatchObject({ data: { _tag: "StoreError" } })
      }),
    )

    it.effect("recovers once the database is reachable again (no restart)", () =>
      Effect.gen(function* () {
        const { recoveringUrl, openDatabase } = yield* Ui
        expect((yield* getJson(`${recoveringUrl}/api/runs`)).status).toBe(503)
        yield* openDatabase
        const response = yield* getJson(`${recoveringUrl}/api/runs`)
        expect(response.status).toBe(200)
        expect(response.json).toHaveLength(2)
      }),
    )

    it.effect("renders the pages on the server", () =>
      Effect.gen(function* () {
        const { url, runs } = yield* Ui
        const html = (path: string) => get(`${url}${path}`, "text/html")

        const home = yield* html("/")
        expect(home.status).toBe(200)
        expect(home.text).toContain(`#${runs.b}`)
        expect(home.text).toContain("staging")

        const detail = yield* html(`/runs/${runs.a}`)
        expect(detail.text).toContain("https://www.shop.test/de/")
        expect(detail.text).toContain("10 kB")

        const compare = yield* html(`/compare?a=${runs.a}&b=${runs.b}`)
        expect(compare.text).toContain("1 regression(s)")
        expect(compare.text).toContain("1 budget violation(s)")

        const trends = yield* html(
          `/trends?url=${encodeURIComponent("https://staging.shop.test/de/")}&metric=html.rawBytes`,
        )
        expect(trends.text).toContain("<path")
        expect(trends.text).toContain("15 kB")

        const missing = yield* html("/runs/424242")
        expect(missing.status).toBe(404)
        expect(missing.text).toContain("run #424242 not found")
      }),
    )
  })
})
