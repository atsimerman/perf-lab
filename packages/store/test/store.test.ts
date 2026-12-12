import type { CollectorResult } from "@perf-lab/core"
import { Store, migrate } from "@perf-lab/store"
import { describe, expect, layer } from "@effect/vitest"
import { NodeServices } from "@effect/platform-node"
import { Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import { TestPg } from "../../../test/support/pg.ts"

const result: CollectorResult = {
  url: "https://shop.test/",
  collector: "html",
  metrics: { rawBytes: { median: 100, min: 90, max: 110, p95: 110, n: 3 }, contentType: "text/html" },
  samples: [
    { run: 1, attempts: 1, cache: "MISS", ok: true, metrics: { rawBytes: 90, contentType: "text/html" } },
    { run: 2, attempts: 2, cache: "HIT", ok: true, metrics: { rawBytes: 100, contentType: "text/html" } },
    { run: 3, attempts: 3, cache: "", ok: false, error: { _tag: "TimeoutError", message: "slow" }, metrics: {} },
  ],
  error: null,
}

const Deps = Layer.mergeAll(TestPg, NodeServices.layer)

describe("store", () => {
  layer(Layer.provideMerge(Store.layer, Deps))((it) => {
    it.effect("applies migrations idempotently", () =>
      Effect.gen(function* () {
        // Store.layer already migrated; running again applies nothing.
        expect(yield* migrate).toEqual([])
        const sql = yield* SqlClient.SqlClient
        const tables = yield* sql<{ table_name: string }>`
          SELECT table_name FROM information_schema.tables
          WHERE table_schema = current_schema() ORDER BY table_name`
        expect(tables.map((t) => t.table_name)).toEqual(["effect_sql_migrations", "results", "runs"])
      }),
    )

    it.effect("round-trips runs and results (jsonb decoded through Schema)", () =>
      Effect.gen(function* () {
        const store = yield* Store
        const runId = yield* store.createRun({
          label: "staging",
          commitSha: "abc123",
          toolVersion: "0.1.0",
          userAgent: "perf-lab/test",
          config: { runs: 3, headers: { authorization: "***" } },
        })
        yield* store.saveResults(runId, [result])
        yield* store.saveResults(runId, [{ ...result, error: "overwritten" }])
        yield* store.finishRun(runId)

        const run = Option.getOrThrow(yield* store.getRun(runId))
        expect(run).toMatchObject({
          id: runId,
          label: "staging",
          commitSha: "abc123",
          config: { runs: 3, headers: { authorization: "***" } },
        })
        expect(run.finishedAt).toBeInstanceOf(Date)
        expect(yield* store.getResults(runId)).toEqual([{ ...result, error: "overwritten" }])

        const [summary] = yield* store.listRuns(10)
        expect(summary).toMatchObject({ id: runId, urls: 1, failures: 1 })
        expect(Option.isNone(yield* store.getRun(999_999))).toBe(true)
      }),
    )

    it.effect("deletes results together with their run", () =>
      Effect.gen(function* () {
        const store = yield* Store
        const sql = yield* SqlClient.SqlClient
        const runId = yield* store.createRun({
          label: "tmp",
          commitSha: null,
          toolVersion: "0.1.0",
          userAgent: "ua",
          config: {},
        })
        yield* store.saveResults(runId, [result])
        yield* sql`DELETE FROM runs WHERE id = ${runId}`
        expect(yield* store.getResults(runId)).toEqual([])
      }),
    )
  })
})

const agg = (median: number) => ({ median, min: median - 1, max: median + 1, p95: median + 1, n: 3 })

const htmlResult = (url: string, ttfbMs: number): CollectorResult => ({
  url,
  collector: "html",
  metrics: { ttfbMs: agg(ttfbMs), contentType: "text/html" },
  samples: [],
  error: null,
})

describe("store catalog and history", () => {
  // Own schema: the counts below must not see rows from the other tests.
  layer(Layer.provideMerge(Store.layer, Deps))((it) => {
    it.effect("lists URLs, labels and numeric metrics, and a metric's history oldest first", () =>
      Effect.gen(function* () {
        const store = yield* Store
        const newRun = (label: string) =>
          store.createRun({ label, commitSha: null, toolVersion: "0.1.0", userAgent: "ua", config: {} })
        const ids: Array<number> = []
        for (const [label, ttfb] of [
          ["staging", 100],
          ["prod", 80],
          ["staging", 120],
        ] as const) {
          const id = yield* newRun(label)
          yield* store.saveResults(id, [
            htmlResult("https://shop.test/", ttfb),
            htmlResult("https://shop.test/de/", ttfb * 2),
            { ...htmlResult("https://shop.test/", 0), collector: "headers", metrics: { xCache: "HIT" } },
          ])
          ids.push(id)
        }
        // A run where the page failed: no aggregate, so no history point.
        const failed = yield* newRun("staging")
        yield* store.saveResults(failed, [{ ...htmlResult("https://shop.test/", 0), metrics: {}, error: "boom" }])

        expect(yield* store.listUrls).toEqual(["https://shop.test/", "https://shop.test/de/"])
        expect(yield* store.listLabels).toEqual(["prod", "staging"])
        expect(yield* store.listNumericMetrics).toEqual(["html.ttfbMs"])

        const history = yield* store.metricHistory({
          url: "https://shop.test/",
          collector: "html",
          metric: "ttfbMs",
          limit: 10,
        })
        expect(history.map((p) => [p.runId, p.label, p.value.median])).toEqual([
          [ids[0], "staging", 100],
          [ids[1], "prod", 80],
          [ids[2], "staging", 120],
        ])
        expect(history[0]?.createdAt).toBeInstanceOf(Date)

        // `limit` keeps the most recent runs, still returned oldest first.
        const recent = yield* store.metricHistory({
          url: "https://shop.test/",
          collector: "html",
          metric: "ttfbMs",
          limit: 2,
        })
        expect(recent.map((p) => p.runId)).toEqual([ids[1], ids[2]])

        // A metric that is not numeric yields no points.
        expect(
          yield* store.metricHistory({
            url: "https://shop.test/",
            collector: "html",
            metric: "contentType",
            limit: 10,
          }),
        ).toEqual([])
      }),
    )
  })
})
