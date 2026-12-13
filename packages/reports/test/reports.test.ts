import { NodeServices } from "@effect/platform-node"
import { describe, expect, layer } from "@effect/vitest"
import { type CollectorResult, emptyBudgetConfig, parseBudgetConfig } from "@perf-lab/core"
import { catalog, compareReport, getRun, runDetail, trend } from "@perf-lab/reports"
import { Store } from "@perf-lab/store"
import { Effect, Layer, Option } from "effect"
import { TestPg } from "../../../test/support/pg.ts"

const agg = (median: number) => ({ median, min: median, max: median, p95: median, n: 3 })

const html = (url: string, rawBytes: number): CollectorResult => ({
  url,
  collector: "html",
  metrics: { rawBytes: agg(rawBytes), ttfbMs: agg(50) },
  samples: [],
  error: null,
})

const lighthouse = (performanceScore: number, lcpMs: number): CollectorResult => ({
  url: "https://shop.test/lh/",
  collector: "lighthouse",
  metrics: { performanceScore: agg(performanceScore), lcpMs: agg(lcpMs) },
  samples: [],
  error: null,
})

/** Two runs of the same page on different hosts: B is 20% bigger. */
const seed = Effect.gen(function* () {
  const store = yield* Store
  const newRun = (label: string) =>
    store.createRun({ label, commitSha: null, toolVersion: "0.1.0", userAgent: "ua", config: {} })
  const a = yield* newRun("prod")
  yield* store.saveResults(a, [html("https://www.shop.test/de/", 10_000)])
  const b = yield* newRun("staging")
  yield* store.saveResults(b, [html("https://staging.shop.test/de/", 12_000)])
  return { a, b }
})

describe("reports", () => {
  layer(Layer.provideMerge(Store.layer, Layer.mergeAll(TestPg, NodeServices.layer)))((it) => {
    it.effect("fails with RunNotFound for unknown runs", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(getRun(424_242))
        expect(error).toMatchObject({ _tag: "RunNotFound", runId: 424_242, message: "run #424242 not found" })
        expect((yield* Effect.flip(runDetail(424_242)))._tag).toBe("RunNotFound")
      }),
    )

    it.effect("compares runs by id, matching URLs by path, and checks budgets against B", () =>
      Effect.gen(function* () {
        const { a, b } = yield* seed
        const budgets = yield* parseBudgetConfig(
          "inline.json",
          JSON.stringify({ budgets: [{ url: "/de/", "html.rawBytes": { max: 11_000 } }] }),
        )
        const report = yield* compareReport(a, b, { budgets, threshold: Option.none() })
        expect(report.runA.label).toBe("prod")
        expect(report.runB.label).toBe("staging")
        expect(report.comparison.regressions).toBe(1)
        const raw = report.comparison.urls[0]?.metrics.find((m) => m.metric === "html.rawBytes")
        expect(raw).toMatchObject({ a: 10_000, b: 12_000, delta: 2_000, status: "regression" })
        expect(report.budgetViolations).toMatchObject([{ metric: "html.rawBytes", actual: 12_000 }])

        // A threshold above the change turns the regression off.
        const lenient = yield* compareReport(a, b, { budgets: emptyBudgetConfig, threshold: Option.some(50) })
        expect(lenient.comparison.regressions).toBe(0)
        expect(lenient.budgetViolations).toEqual([])

        const detail = yield* runDetail(b)
        expect(detail.results.map((r) => r.url)).toEqual(["https://staging.shop.test/de/"])

        const options = yield* catalog
        expect(options.labels).toEqual(["prod", "staging"])
        expect(options.metrics).toEqual(["html.rawBytes", "html.ttfbMs"])
        expect(options.urls).toHaveLength(2)

        const series = yield* trend({ url: "https://staging.shop.test/de/", metric: "html.rawBytes", limit: 50 })
        expect(series.points.map((p) => [p.runId, p.value.median])).toEqual([[b, 12_000]])
      }),
    )

    it.effect("treats a lower Lighthouse score as a regression, lower LCP as an improvement", () =>
      Effect.gen(function* () {
        const store = yield* Store
        const newRun = (label: string) =>
          store.createRun({ label, commitSha: null, toolVersion: "0.1.0", userAgent: "ua", config: {} })
        const a = yield* newRun("lh-a")
        yield* store.saveResults(a, [lighthouse(90, 3000)])
        const b = yield* newRun("lh-b")
        yield* store.saveResults(b, [lighthouse(80, 2000)])
        const report = yield* compareReport(a, b, { budgets: emptyBudgetConfig, threshold: Option.none() })
        const status = Object.fromEntries(report.comparison.urls[0]?.metrics.map((m) => [m.metric, m.status]) ?? [])
        expect(status).toEqual({ "lighthouse.lcpMs": "improvement", "lighthouse.performanceScore": "regression" })
      }),
    )

    it.effect("rejects metric names without a collector", () =>
      Effect.gen(function* () {
        for (const metric of ["rawBytes", ".rawBytes", "html."]) {
          const error = yield* Effect.flip(trend({ url: "https://x.test/", metric, limit: 10 }))
          expect(error._tag).toBe("InputError")
        }
      }),
    )
  })
})
