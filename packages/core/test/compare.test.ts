import { type CollectorResult, type RegressionConfig, classify, compareRuns } from "@perf-lab/core"
import { describe, expect, it } from "@effect/vitest"

const agg = (median: number) => ({ median, min: median, max: median, p95: median, n: 3 })
const result = (url: string, collector: string, metrics: CollectorResult["metrics"]): CollectorResult => ({
  url,
  collector,
  metrics,
  samples: [],
  error: null,
})
const regression: RegressionConfig = {
  default: { pct: 5, abs: 0 },
  metrics: { "html.ttfbMs": { pct: 25, abs: 50 } },
}

describe("classify", () => {
  it("needs both the pct and the abs threshold to flag a change", () => {
    expect(classify(100, 106, { pct: 5, abs: 0 }).status).toBe("regression")
    expect(classify(100, 104, { pct: 5, abs: 0 }).status).toBe("unchanged")
    expect(classify(100, 130, { pct: 25, abs: 50 }).status).toBe("unchanged")
    expect(classify(100, 200, { pct: 25, abs: 50 }).status).toBe("regression")
    expect(classify(100, 90, { pct: 5, abs: 0 }).status).toBe("improvement")
  })

  it("flips the direction for higher-is-better metrics", () => {
    expect(classify(90, 80, { pct: 0, abs: 2 }, true).status).toBe("regression")
    expect(classify(80, 90, { pct: 0, abs: 2 }, true).status).toBe("improvement")
    expect(classify(90, 89, { pct: 0, abs: 2 }, true).status).toBe("unchanged")
  })

  it("computes delta and pct, with null pct when A is 0", () => {
    expect(classify(200, 250, { pct: 5, abs: 0 })).toEqual({ delta: 50, deltaPct: 25, status: "regression" })
    expect(classify(0, 10, { pct: 5, abs: 0 })).toEqual({ delta: 10, deltaPct: null, status: "regression" })
    expect(classify(0, 10, { pct: 5, abs: 20 }).status).toBe("unchanged")
    expect(classify(0, 0, { pct: 5, abs: 0 }).status).toBe("unchanged")
  })
})

describe("compareRuns", () => {
  const runA = [
    result("https://www.example.com/", "html", { brotliBytes: agg(40_000), ttfbMs: agg(100) }),
    result("https://www.example.com/", "headers", { xCache: "HIT", status: agg(200) }),
    result("https://www.example.com/old", "html", { brotliBytes: agg(1) }),
  ]
  const runB = [
    result("https://staging.example.com/", "html", { brotliBytes: agg(44_000), ttfbMs: agg(130) }),
    result("https://staging.example.com/", "headers", { xCache: "MISS", status: agg(301) }),
    result("https://staging.example.com/new", "html", { brotliBytes: agg(1) }),
  ]
  const comparison = compareRuns(runA, runB, { regression, neutralMetrics: new Set(["headers.status"]) })

  it("matches URLs by path across hosts", () => {
    expect(comparison.urls.map((u) => u.key)).toEqual(["/"])
    expect(comparison.onlyInA).toEqual(["https://www.example.com/old"])
    expect(comparison.onlyInB).toEqual(["https://staging.example.com/new"])
  })

  it("applies per-metric thresholds and namespaces metrics", () => {
    const byName = Object.fromEntries(comparison.urls[0]?.metrics.map((m) => [m.metric, m]) ?? [])
    expect(byName["html.brotliBytes"]).toMatchObject({
      a: 40_000,
      b: 44_000,
      delta: 4_000,
      deltaPct: 10,
      status: "regression",
    })
    // +30% but only +30 ms: below the 50 ms absolute threshold for ttfb.
    expect(byName["html.ttfbMs"]?.status).toBe("unchanged")
    expect(byName["headers.xCache"]).toMatchObject({ a: "HIT", b: "MISS", status: "changed" })
    expect(byName["headers.status"]).toMatchObject({ status: "changed", deltaPct: null })
    expect(comparison.regressions).toBe(1)
  })

  it("keeps two hosts with the same path apart within one run", () => {
    const both = [
      result("https://a.example.com/", "html", { rawBytes: agg(1) }),
      result("https://b.example.com/", "html", { rawBytes: agg(2) }),
    ]
    const c = compareRuns(both, both, { regression })
    expect(c.urls.map((u) => u.key).toSorted()).toEqual(["https://a.example.com/", "https://b.example.com/"])
  })
})

describe("compareRuns with higher-is-better metrics", () => {
  it("reports a lower Lighthouse score as a regression", () => {
    const a = [result("https://a.test/", "lighthouse", { performanceScore: agg(90), lcpMs: agg(2000) })]
    const b = [result("https://b.test/", "lighthouse", { performanceScore: agg(70), lcpMs: agg(1500) })]
    const { urls, regressions, improvements } = compareRuns(a, b, {
      regression,
      higherIsBetter: new Set(["lighthouse.performanceScore"]),
    })
    const byName = Object.fromEntries(urls[0]?.metrics.map((m) => [m.metric, m.status]) ?? [])
    expect(byName).toEqual({ "lighthouse.lcpMs": "improvement", "lighthouse.performanceScore": "regression" })
    expect({ regressions, improvements }).toEqual({ regressions: 1, improvements: 1 })
  })
})
