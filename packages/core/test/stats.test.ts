import { aggregate, median, mode, percentile, summarize } from "@perf-lab/core"
import { describe, expect, it } from "@effect/vitest"

describe("stats", () => {
  it("median of odd and even counts", () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 3, 2])).toBe(2.5)
    expect(median([7])).toBe(7)
    expect(median([])).toBeNaN()
  })

  it("p95 uses nearest rank", () => {
    const values = Array.from({ length: 20 }, (_, i) => i + 1)
    expect(percentile(values, 95)).toBe(19)
    expect(percentile([10, 20, 30], 95)).toBe(30)
    expect(percentile([5], 95)).toBe(5)
  })

  it("summarize returns median, min, max, p95, n", () => {
    expect(summarize([30, 10, 20])).toEqual({ median: 20, min: 10, max: 30, p95: 30, n: 3 })
  })

  it("mode prefers the most frequent value, first seen on ties", () => {
    expect(mode(["MISS", "HIT", "HIT"])).toBe("HIT")
    expect(mode(["MISS", "HIT"])).toBe("MISS")
    expect(mode([])).toBeUndefined()
  })

  it("aggregate ignores failed samples and keeps non-numeric values as their mode", () => {
    const result = aggregate([
      { run: 1, attempts: 1, cache: "MISS", ok: true, metrics: { bytes: 100, xCache: "MISS", h2: true } },
      { run: 2, attempts: 1, cache: "HIT", ok: true, metrics: { bytes: 120, xCache: "HIT", h2: true } },
      { run: 3, attempts: 3, cache: "", ok: false, metrics: {} },
      { run: 4, attempts: 1, cache: "HIT", ok: true, metrics: { bytes: 110, xCache: "HIT", h2: true } },
    ])
    expect(result).toEqual({
      bytes: { median: 110, min: 100, max: 120, p95: 120, n: 3 },
      xCache: "HIT",
      h2: true,
    })
  })
})
