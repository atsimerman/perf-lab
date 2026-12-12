import { BudgetConfigError, type CollectorResult, checkBudgets, parseBudgetConfig } from "@perf-lab/core"
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"

const file = JSON.stringify({
  regression: { default: { pct: 3 }, metrics: { "html.ttfbMs": { pct: 40 } } },
  budgets: [
    { url: "/", "html.brotliBytes": { max: 40_000 } },
    { url: "/p/**", "headers.status": { eq: 200 }, "html.domNodes": { min: 10 } },
  ],
})

const agg = (median: number) => ({ median, min: median, max: median, p95: median, n: 3 })
const result = (url: string, collector: string, metrics: CollectorResult["metrics"]): CollectorResult => ({
  url,
  collector,
  metrics,
  samples: [],
  error: null,
})

describe("budgets", () => {
  it.effect("parses budgets and merges regression thresholds over the defaults", () =>
    Effect.gen(function* () {
      const config = yield* parseBudgetConfig("perf-budgets.json", file)
      expect(config.regression.default).toEqual({ pct: 3, abs: 0 })
      expect(config.regression.metrics["html.ttfbMs"]).toEqual({ pct: 40 })
      expect(config.regression.metrics["html.totalMs"]).toEqual({ pct: 25, abs: 50 })
      expect(config.budgets).toEqual([
        { url: "/", limits: { "html.brotliBytes": { max: 40_000 } } },
        { url: "/p/**", limits: { "headers.status": { eq: 200 }, "html.domNodes": { min: 10 } } },
      ])
    }),
  )

  it.effect("rejects invalid JSON, wrong shapes and a non-string url", () =>
    Effect.gen(function* () {
      for (const text of [
        "{",
        '{"budgets":[{"url":"/","html.rawBytes":{"max":"big"}}]}',
        '{"budgets":[{"html.rawBytes":{"max":1}}]}',
      ]) {
        const error = yield* Effect.flip(parseBudgetConfig("b.json", text))
        expect(error).toBeInstanceOf(BudgetConfigError)
        expect(error.path).toBe("b.json")
      }
    }),
  )

  it.effect("checks medians and values against matching budgets", () =>
    Effect.gen(function* () {
      const { budgets } = yield* parseBudgetConfig("perf-budgets.json", file)
      const violations = checkBudgets(
        [
          result("https://staging.example.com/", "html", { brotliBytes: agg(41_000) }),
          result("https://staging.example.com/p/shoe", "headers", { status: agg(404) }),
          result("https://staging.example.com/p/shoe", "html", { domNodes: agg(12), brotliBytes: agg(99_999) }),
        ],
        budgets,
      )
      expect(violations).toEqual([
        {
          url: "https://staging.example.com/",
          pattern: "/",
          metric: "html.brotliBytes",
          actual: 41_000,
          rule: "max",
          expected: 40_000,
        },
        {
          url: "https://staging.example.com/p/shoe",
          pattern: "/p/**",
          metric: "headers.status",
          actual: 404,
          rule: "eq",
          expected: 200,
        },
      ])
    }),
  )
})
