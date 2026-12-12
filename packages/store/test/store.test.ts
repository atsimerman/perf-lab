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
